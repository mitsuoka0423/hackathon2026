// 人間（ブラウザ）向けの Web API。認証は Cookie セッション。Muse のトークンでは一切呼べない。
import { Hono } from "hono";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { BASE_COEF, calcRate, isProjectType, judge } from "../shared/domain.ts";
import { regenerateNegotiation } from "./ai.ts";
import { decideApproval, getApprovalDetail, issueToken, museState, revokeToken, setGrant, setPaused } from "./muse.ts";
import { PERSONA_IDS, resetDemo, seedIfEmpty } from "./seed.ts";
import type { Ctx } from "./services.ts";
import {
	ServiceError,
	addFreeWork,
	addMemo,
	buildDashboard,
	createProject,
	deleteProject,
	extendUrl,
	getProject,
	getUser,
	listFreeWork,
	listProjects,
	logEvent,
	restoreProject,
	sendConfirmationMail,
	sendFollowup,
	simulateElapsed,
	submitFeedback,
	submitPublicForm,
	viewPublicForm,
} from "./services.ts";
import { executeTool } from "./tools.ts";
import { addDays, nowIso, randomToken, sha256Hex } from "./util.ts";

type AppEnv = { Bindings: Env; Variables: { userId: string } };

const SESSION_COOKIE = "pg_session";
const SESSION_DAYS = 14;

export const api = new Hono<AppEnv>();

const originOf = (url: string): string => new URL(url).origin;
const isHttps = (url: string): boolean => new URL(url).protocol === "https:";

api.onError((err, c) => {
	if (err instanceof ServiceError) {
		const status = { not_found: 404, invalid: 400, conflict: 409, forbidden: 403 }[err.code] as 404 | 400 | 409 | 403;
		return c.json({ error: err.message }, status);
	}
	if (err instanceof z.ZodError) {
		return c.json({ error: err.issues.map((i) => i.message).join(" / ") }, 400);
	}
	console.error("unhandled", err);
	return c.json({ error: "サーバーでエラーが発生しました。時間をおいて再度お試しください。" }, 500);
});

// CSRF 対策: 状態を変える Cookie 認証リクエストは、同一オリジンの fetch（独自ヘッダー付き）だけを通す
api.use("*", async (c, next) => {
	const method = c.req.method;
	if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS" && !c.req.path.startsWith("/api/public/")) {
		const origin = c.req.header("origin");
		if (origin && origin !== originOf(c.req.url)) return c.json({ error: "不正なリクエストです" }, 403);
		if (c.req.header("x-pg-csrf") !== "1") return c.json({ error: "不正なリクエストです" }, 403);
	}
	await next();
});

api.get("/health", (c) => c.json({ ok: true }));

// ---------------------------------------------------------------------------
// 認証（デモ用ペルソナ選択ログイン）
// ---------------------------------------------------------------------------

api.get("/auth/personas", async (c) => {
	await seedIfEmpty(c.env.DB);
	const { results } = await c.env.DB.prepare("SELECT id, name, avatar, job FROM users ORDER BY created_at, rowid").all();
	return c.json({ personas: results });
});

api.post("/auth/login", async (c) => {
	const body = z.object({ userId: z.string().min(1).max(50) }).parse(await c.req.json());
	await seedIfEmpty(c.env.DB);
	const user = await c.env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(body.userId).first<{ id: string }>();
	if (!user) throw new ServiceError("not_found", "ユーザーが見つかりません");
	const token = randomToken(32);
	const now = nowIso();
	await c.env.DB
		.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
		.bind(await sha256Hex(token), user.id, now, addDays(now, SESSION_DAYS))
		.run();
	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: isHttps(c.req.url),
		sameSite: "Lax",
		path: "/",
		maxAge: SESSION_DAYS * 24 * 60 * 60,
	});
	return c.json({ ok: true });
});

api.post("/auth/logout", async (c) => {
	const token = getCookie(c, SESSION_COOKIE);
	if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(await sha256Hex(token)).run();
	deleteCookie(c, SESSION_COOKIE, { path: "/" });
	return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// クライアント向け（認証なし・トークン付きURL）
// ---------------------------------------------------------------------------

const browserLabel = (ua: string): string => {
	if (/Edg\//.test(ua)) return "Edge";
	if (/Chrome\//.test(ua)) return "Chrome";
	if (/Firefox\//.test(ua)) return "Firefox";
	if (/Safari\//.test(ua)) return "Safari";
	return "ブラウザ不明";
};

api.get("/public/c/:token", async (c) => {
	const state = await viewPublicForm(c.env.DB, c.req.param("token"));
	c.header("x-robots-tag", "noindex, nofollow");
	c.header("cache-control", "no-store");
	return c.json(state);
});

api.post("/public/c/:token", async (c) => {
	const ip = c.req.header("cf-connecting-ip") ?? "unknown";
	const userAgent = browserLabel(c.req.header("user-agent") ?? "");
	await submitPublicForm(c.env.DB, c.req.param("token"), await c.req.json(), { ip, userAgent });
	c.header("cache-control", "no-store");
	return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// ここから先は人間のログインが必要
// ---------------------------------------------------------------------------

api.use("*", async (c, next) => {
	const path = c.req.path;
	if (path === "/api/health" || path.startsWith("/api/auth/") || path.startsWith("/api/public/")) return next();
	const token = getCookie(c, SESSION_COOKIE);
	if (!token) return c.json({ error: "ログインしてください" }, 401);
	const row = await c.env.DB
		.prepare("SELECT user_id, expires_at FROM sessions WHERE id = ?")
		.bind(await sha256Hex(token))
		.first<{ user_id: string; expires_at: string }>();
	if (!row || Date.parse(row.expires_at) <= Date.now()) return c.json({ error: "ログインの有効期限が切れました" }, 401);
	c.set("userId", row.user_id);
	c.header("cache-control", "no-store");
	return next();
});

const ctxOf = (c: Context<AppEnv>): Ctx => ({
	env: c.env,
	userId: c.var.userId,
	actor: "human",
	origin: originOf(c.req.url),
});

api.get("/me/state", async (c) => {
	const ctx = ctxOf(c);
	const [user, projects, deleted, free, muse] = await Promise.all([
		getUser(c.env.DB, ctx.userId),
		listProjects(ctx),
		listProjects(ctx, { deleted: true }),
		listFreeWork(c.env.DB, ctx.userId),
		c.env.DB
			.prepare("SELECT COUNT(*) AS n FROM muse_approvals WHERE user_id = ? AND status = 'pending' AND expires_at > ?")
			.bind(ctx.userId, nowIso())
			.first<{ n: number }>(),
	]);
	return c.json({
		user,
		projects,
		deletedProjects: deleted,
		free,
		dashboard: buildDashboard(user, projects, free),
		pendingApprovals: muse?.n ?? 0,
	});
});

api.post("/projects", async (c) => c.json({ project: await createProject(ctxOf(c), await c.req.json()) }, 201));
api.get("/projects/:id", async (c) => c.json({ project: await getProject(ctxOf(c), c.req.param("id")) }));
api.post("/projects/:id/send", async (c) => c.json({ project: await sendConfirmationMail(ctxOf(c), c.req.param("id")) }));
api.post("/projects/:id/memo", async (c) => {
	const body = z.object({ text: z.string() }).parse(await c.req.json());
	return c.json({ project: await addMemo(ctxOf(c), c.req.param("id"), body.text) });
});
api.post("/projects/:id/simulate-days", async (c) => c.json({ project: await simulateElapsed(ctxOf(c), c.req.param("id")) }));
api.post("/projects/:id/followup", async (c) => c.json({ project: await sendFollowup(ctxOf(c), c.req.param("id")) }));
api.post("/projects/:id/extend", async (c) => c.json({ project: await extendUrl(ctxOf(c), c.req.param("id")) }));
api.delete("/projects/:id", async (c) => c.json(await deleteProject(ctxOf(c), c.req.param("id"))));
api.post("/projects/:id/restore", async (c) => c.json({ project: await restoreProject(ctxOf(c), c.req.param("id")) }));
api.post("/projects/:id/feedback", async (c) => {
	const body = z.object({ feedback: z.enum(["ease", "planned", "over"]) }).parse(await c.req.json());
	const r = await submitFeedback(ctxOf(c), c.req.param("id"), body.feedback);
	return c.json({ project: r.project, coef: r.coef });
});

api.post("/free", async (c) => {
	const body = z.object({ name: z.string(), hours: z.number() }).parse(await c.req.json());
	return c.json({ free: await addFreeWork(ctxOf(c), body.name, body.hours) });
});

const CLIENT_EVENTS = ["confirm_url_copied", "negotiation_copy_clicked", "hourly_rate_alert_shown"] as const;
api.post("/events", async (c) => {
	const body = z
		.object({
			name: z.enum(CLIENT_EVENTS),
			projectId: z.string().max(60).optional(),
			props: z.record(z.string(), z.union([z.string().max(100), z.number(), z.boolean()])).optional(),
		})
		.parse(await c.req.json());
	await logEvent(c.env.DB, { userId: c.var.userId, projectId: body.projectId ?? null, name: body.name, props: body.props });
	return c.json({ ok: true });
});

/** 交渉文面を AI で書き直す（失敗時は text: null → 画面はテンプレート文面のまま） */
api.post("/negotiation", async (c) => {
	const body = z
		.object({
			company: z.string().max(100),
			type: z.string(),
			price: z.number().min(0),
			hours: z.number().min(0.5),
			revisions: z.number().int().min(0).max(20),
			materialUndecided: z.boolean(),
		})
		.parse(await c.req.json());
	const user = await getUser(c.env.DB, c.var.userId);
	const type = isProjectType(body.type) ? body.type : user.defaultType;
	const coef = user.coefs[type] ?? BASE_COEF[type];
	const input = { price: body.price, hours: body.hours, revisions: body.revisions, materialUndecided: body.materialUndecided, coef };
	const calc = calcRate(input);
	const v = judge(input, user.targetHourly, { company: body.company, userName: user.name, type }, calc);
	if (v.level === "ok") return c.json({ text: null });
	const text = await regenerateNegotiation(c.env, {
		company: body.company,
		userName: user.name,
		type,
		level: v.level,
		price: body.price,
		requiredPrice: v.requiredPrice,
		revisions: body.revisions,
		materialUndecided: body.materialUndecided,
		targetHourly: user.targetHourly,
		actualHourly: calc.rate,
	});
	return c.json({ text });
});

// ---------------------------------------------------------------------------
// デモデータの初期化（人間だけが操作できる。Muse のツールには出さない）
// ---------------------------------------------------------------------------

/** 調整.html の初期データに戻す。scope=me はログイン中のペルソナだけ、all は4人すべて */
api.post("/demo/reset", async (c) => {
	if (c.env.DEMO_MODE !== "true") throw new ServiceError("forbidden", "デモデータの初期化は無効です");
	const body = z
		.object({ scope: z.enum(["me", "all"]).default("me"), includeMuse: z.boolean().default(false) })
		.parse(await c.req.json());
	const userIds = body.scope === "all" ? PERSONA_IDS : [c.var.userId];
	await resetDemo(c.env.DB, { userIds, includeMuse: body.includeMuse });
	return c.json({ ok: true, scope: body.scope, includeMuse: body.includeMuse, userIds });
});

// ---------------------------------------------------------------------------
// Muse 連携の管理（人間だけが操作できる）
// ---------------------------------------------------------------------------

api.get("/muse", async (c) => c.json(await museState(c.env.DB, c.var.userId, originOf(c.req.url))));

api.post("/muse/tokens", async (c) => {
	const body = z.object({ name: z.string().max(50).default("Muse") }).parse(await c.req.json());
	const { token, dto } = await issueToken(c.env.DB, c.var.userId, body.name);
	// トークン本体は発行時の一度しか返さない（DB にはハッシュだけ）
	return c.json({ token, tokenInfo: dto }, 201);
});

api.delete("/muse/tokens/:id", async (c) => {
	await revokeToken(c.env.DB, c.var.userId, c.req.param("id"));
	return c.json({ ok: true });
});

api.put("/muse/grants/:capability", async (c) => {
	const body = z.object({ mode: z.enum(["off", "ask", "allow"]), ttlMinutes: z.number().int().min(0).max(60 * 24 * 30).default(0) }).parse(await c.req.json());
	await setGrant(c.env.DB, c.var.userId, c.req.param("capability"), body.mode, body.ttlMinutes);
	return c.json(await museState(c.env.DB, c.var.userId, originOf(c.req.url)));
});

api.put("/muse/pause", async (c) => {
	const body = z.object({ paused: z.boolean() }).parse(await c.req.json());
	await setPaused(c.env.DB, c.var.userId, body.paused);
	return c.json(await museState(c.env.DB, c.var.userId, originOf(c.req.url)));
});

/** 承認画面への直リンク（/approvals/:id）が読む。自分の承認依頼だけ返す */
api.get("/muse/approvals/:id", async (c) => {
	const detail = await getApprovalDetail(c.env.DB, c.var.userId, c.req.param("id"));
	if (!detail) throw new ServiceError("not_found", "承認依頼が見つかりません");
	return c.json(detail);
});

const decide = (decision: "approve" | "reject") => async (c: Context<AppEnv>) => {
	const ctx: Ctx = { env: c.env, userId: c.var.userId, actor: "muse", origin: originOf(c.req.url) };
	const approval = await decideApproval(c.env.DB, c.var.userId, c.req.param("id") ?? "", decision, async (tool, args) => (await executeTool(ctx, tool, args)).text);
	return c.json({ approval });
};
api.post("/muse/approvals/:id/approve", decide("approve"));
api.post("/muse/approvals/:id/reject", decide("reject"));

api.notFound((c) => c.json({ error: "見つかりません" }, 404));

