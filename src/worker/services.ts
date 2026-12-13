// 案件に対する操作の本体。Web API（人間）と MCP（Muse）の両方がここを呼ぶ。
// 「誰が呼んだか」は actor で区別して、合意ログ・イベントにそのまま残す。
import { z } from "zod";
import type {
	Actor,
	ClientAnswers,
	DashboardDTO,
	Diagnosis,
	FreeWorkDTO,
	Feedback,
	LogEntry,
	ProjectDTO,
	ProjectType,
	SampleInquiry,
	UserDTO,
} from "../shared/domain.ts";
import {
	BASE_COEF,
	FEEDBACK_DELTA,
	FEEDBACK_LABEL,
	FORM_OPTIONS,
	FORM_TTL_DAYS,
	INQUIRY_MAX_CHARS,
	PROJECT_TYPES,
	answersSummary,
	answersToAssumptions,
	calcRate,
	clampCoef,
	followupMessage,
	judge,
	requestMessage,
	templateDiagnosis,
} from "../shared/domain.ts";
import { diagnoseInquiry } from "./ai.ts";
import { addDays, nowIso, parseJson, uid } from "./util.ts";

export class ServiceError extends Error {
	constructor(
		public code: "not_found" | "invalid" | "conflict" | "forbidden",
		message: string,
	) {
		super(message);
	}
}

export interface Ctx {
	env: Env;
	userId: string;
	actor: Actor;
	/** 例: https://promise-guard.example.workers.dev（条件確認URLの組み立てに使う） */
	origin: string;
}

// ---------------------------------------------------------------------------
// 入力スキーマ（Web API と MCP で共有）
// ---------------------------------------------------------------------------

const emailish = z
	.string()
	.max(200)
	.refine((v) => v === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "メールアドレスの形式が正しくありません");

export const createProjectSchema = z.object({
	inquiryText: z.string().trim().min(1, "打診テキストを入力してください").max(INQUIRY_MAX_CHARS, `打診テキストは${INQUIRY_MAX_CHARS}文字以内にしてください`),
	company: z.string().trim().min(1, "会社名を入力してください").max(100),
	clientEmail: emailish.default(""),
	type: z.enum(PROJECT_TYPES),
	price: z.number().int().min(0).max(100_000_000),
	baseHours: z.number().min(0.5, "工数は0.5時間以上にしてください").max(1000),
	deliverable: z.string().trim().max(200).optional(),
	title: z.string().trim().max(100).optional(),
	chars: z.number().int().min(0).max(10_000_000).nullable().optional(),
	charRate: z.number().min(0).max(1000).nullable().optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const answersSchema = z.object({
	deliverable: z.string().trim().min(1, "納品物・スコープを入力してください").max(500),
	revisions: z.enum(FORM_OPTIONS.revisions),
	material: z.enum(FORM_OPTIONS.material),
	acceptance: z.enum(FORM_OPTIONS.acceptance),
	payment: z.enum(FORM_OPTIONS.payment),
	dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "希望納期を入力してください"),
});

// ---------------------------------------------------------------------------
// 行 → DTO
// ---------------------------------------------------------------------------

interface UserRow {
	id: string;
	name: string;
	avatar: string;
	job: string;
	target_hourly: number;
	savings: number;
	monthly_cost: number;
	monthly_income: number;
	default_type: string;
	has_history: number;
	rate_history: string;
	sample_inquiry: string;
}

interface ProjectRow {
	id: string;
	user_id: string;
	title: string;
	type: string;
	company: string;
	client_email: string;
	inquiry_text: string;
	deliverable: string;
	price: number;
	base_hours: number;
	chars: number | null;
	char_rate: number | null;
	status: string;
	token: string;
	token_expires_at: string;
	diagnosis: string;
	message: string;
	sent_at: string | null;
	answered_at: string | null;
	answers: string | null;
	answer_meta: string | null;
	due_date: string | null;
	feedback: string | null;
	created_by: string;
	created_at: string;
	deleted_at: string | null;
}

interface LogRow {
	id: string;
	project_id: string;
	kind: string;
	body: string;
	actor: string;
	created_at: string;
}

export async function getUserRow(db: D1Database, userId: string): Promise<UserRow> {
	const row = await db.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first<UserRow>();
	if (!row) throw new ServiceError("not_found", "ユーザーが見つかりません");
	return row;
}

export async function getCoefs(db: D1Database, userId: string): Promise<{ coefs: Record<string, number>; learned: Record<string, boolean> }> {
	const { results } = await db.prepare("SELECT type, coef FROM user_coefs WHERE user_id = ?").bind(userId).all<{ type: string; coef: number }>();
	const coefs: Record<string, number> = { ...BASE_COEF };
	const learned: Record<string, boolean> = {};
	for (const r of results) {
		coefs[r.type] = r.coef;
		learned[r.type] = true;
	}
	return { coefs, learned };
}

export async function getUser(db: D1Database, userId: string): Promise<UserDTO> {
	const [row, c] = await Promise.all([getUserRow(db, userId), getCoefs(db, userId)]);
	return {
		id: row.id,
		name: row.name,
		avatar: row.avatar,
		job: row.job,
		targetHourly: row.target_hourly,
		savings: row.savings,
		monthlyCost: row.monthly_cost,
		monthlyIncome: row.monthly_income,
		defaultType: row.default_type as ProjectType,
		hasHistory: row.has_history === 1,
		rateHistory: parseJson<number[]>(row.rate_history, []),
		sample: parseJson<SampleInquiry>(row.sample_inquiry, {} as SampleInquiry),
		coefs: c.coefs,
		coefLearned: c.learned,
	};
}

function toProject(row: ProjectRow, logs: LogRow[], origin: string, userName: string): ProjectDTO {
	const url = `${origin}/c/${row.token}`;
	const diagnosis = parseJson<Diagnosis>(row.diagnosis, { risks: [], requirements: [], source: "template" });
	return {
		id: row.id,
		title: row.title,
		type: row.type as ProjectType,
		company: row.company,
		clientEmail: row.client_email,
		inquiryText: row.inquiry_text,
		deliverable: row.deliverable,
		price: row.price,
		baseHours: row.base_hours,
		chars: row.chars,
		charRate: row.char_rate,
		status: row.status as ProjectDTO["status"],
		sentAt: row.sent_at,
		answeredAt: row.answered_at,
		answers: parseJson<ClientAnswers | null>(row.answers, null),
		answerMeta: parseJson<{ ip: string; userAgent: string } | null>(row.answer_meta, null),
		dueDate: row.due_date,
		feedback: row.feedback as Feedback | null,
		createdBy: row.created_by as Actor,
		createdAt: row.created_at,
		tokenExpiresAt: row.token_expires_at,
		url,
		diagnosis,
		message: requestMessage(row.company, url, userName),
		deleted: row.deleted_at !== null,
		logs: logs
			.filter((l) => l.project_id === row.id)
			.map((l) => ({ id: l.id, kind: l.kind as LogEntry["kind"], body: l.body, actor: l.actor as Actor, createdAt: l.created_at })),
	};
}

export async function listProjects(ctx: Ctx, opts: { deleted?: boolean } = {}): Promise<ProjectDTO[]> {
	const db = ctx.env.DB;
	const [user, projects, logs] = await Promise.all([
		getUserRow(db, ctx.userId),
		db
			.prepare(`SELECT * FROM projects WHERE user_id = ? AND deleted_at IS ${opts.deleted ? "NOT" : ""} NULL ORDER BY created_at DESC`)
			.bind(ctx.userId)
			.all<ProjectRow>(),
		db
			.prepare(
				`SELECT l.* FROM project_logs l JOIN projects p ON p.id = l.project_id WHERE p.user_id = ? ORDER BY l.created_at ASC, l.rowid ASC`,
			)
			.bind(ctx.userId)
			.all<LogRow>(),
	]);
	return projects.results.map((r) => toProject(r, logs.results, ctx.origin, user.name));
}

async function loadProject(ctx: Ctx, id: string, opts: { allowDeleted?: boolean } = {}): Promise<ProjectDTO> {
	const db = ctx.env.DB;
	const row = await db.prepare("SELECT * FROM projects WHERE id = ? AND user_id = ?").bind(id, ctx.userId).first<ProjectRow>();
	if (!row || (row.deleted_at && !opts.allowDeleted)) throw new ServiceError("not_found", "案件が見つかりません");
	const [user, logs] = await Promise.all([
		getUserRow(db, ctx.userId),
		db.prepare("SELECT * FROM project_logs WHERE project_id = ? ORDER BY created_at ASC, rowid ASC").bind(id).all<LogRow>(),
	]);
	return toProject(row, logs.results, ctx.origin, user.name);
}

export const getProject = (ctx: Ctx, id: string): Promise<ProjectDTO> => loadProject(ctx, id);

// ---------------------------------------------------------------------------
// イベント・ログ
// ---------------------------------------------------------------------------

export async function logEvent(
	db: D1Database,
	e: { userId: string | null; projectId?: string | null; name: string; props?: Record<string, unknown>; actor?: Actor },
): Promise<void> {
	await db
		.prepare("INSERT INTO events (id, user_id, project_id, name, props, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
		.bind(uid(), e.userId, e.projectId ?? null, e.name, JSON.stringify(e.props ?? {}), e.actor ?? "human", nowIso())
		.run();
}

function logStmt(db: D1Database, projectId: string, kind: LogEntry["kind"], body: string, actor: Actor): D1PreparedStatement {
	return db
		.prepare("INSERT INTO project_logs (id, project_id, kind, body, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)")
		.bind(uid(), projectId, kind, body, actor, nowIso());
}

// ---------------------------------------------------------------------------
// 案件の操作
// ---------------------------------------------------------------------------

export async function createProject(ctx: Ctx, raw: unknown): Promise<ProjectDTO> {
	const parsed = createProjectSchema.safeParse(raw);
	if (!parsed.success) throw new ServiceError("invalid", parsed.error.issues.map((i) => i.message).join(" / "));
	const input = parsed.data;
	const db = ctx.env.DB;

	const diagnosis = await diagnoseInquiry(ctx.env, {
		text: input.inquiryText,
		type: input.type,
		price: input.price,
		hours: input.baseHours,
	});
	// AI が使えず、入力例（調整.html の打診文）そのままのときは、調整.html に書かれた確認事項を使う
	if (diagnosis.source === "template") {
		const sample = (await getUser(db, ctx.userId)).sample;
		if (sample?.requirements?.length && sample.text.trim() === input.inquiryText.trim()) {
			diagnosis.requirements = sample.requirements;
		}
	}

	const id = uid();
	const token = uid(); // 推測不可能な UUID v4
	const now = nowIso();
	await db.batch([
		db
			.prepare(
				`INSERT INTO projects (id, user_id, title, type, company, client_email, inquiry_text, deliverable, price, base_hours, chars, char_rate, status, token, token_expires_at, diagnosis, created_by, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				ctx.userId,
				input.title || `${input.type}案件`,
				input.type,
				input.company,
				input.clientEmail,
				input.inquiryText,
				input.deliverable ?? "",
				input.price,
				input.baseHours,
				input.chars ?? null,
				input.charRate ?? null,
				token,
				addDays(now, FORM_TTL_DAYS),
				JSON.stringify(diagnosis),
				ctx.actor,
				now,
			),
		logStmt(db, id, "created", `案件作成　${input.company}${input.clientEmail ? ` <${input.clientEmail}>` : ""}`, ctx.actor),
	]);
	await logEvent(db, {
		userId: ctx.userId,
		projectId: id,
		name: "project_created",
		props: { type: input.type, price: input.price, diagnosis: diagnosis.source },
		actor: ctx.actor,
	});
	return loadProject(ctx, id);
}

/** 確認メールの送信。ハッカソン版は実送信せず、送信したことを合意ログに残す（調整.html のデモと同じ） */
export async function sendConfirmationMail(ctx: Ctx, id: string): Promise<ProjectDTO> {
	const p = await loadProject(ctx, id);
	if (p.status === "answered") throw new ServiceError("conflict", "すでにクライアントが回答済みです");
	if (!p.clientEmail) throw new ServiceError("invalid", "クライアントのメールアドレスが未入力です");
	const db = ctx.env.DB;
	const now = nowIso();
	await db.batch([
		db.prepare("UPDATE projects SET status = 'sent', sent_at = COALESCE(sent_at, ?), token_expires_at = ? WHERE id = ?").bind(now, addDays(now, FORM_TTL_DAYS), id),
		logStmt(db, id, "mail_sent", `確認メール送信　→ ${p.clientEmail}`, ctx.actor),
	]);
	return loadProject(ctx, id);
}

export async function addMemo(ctx: Ctx, id: string, text: string): Promise<ProjectDTO> {
	const body = text.trim();
	if (!body) throw new ServiceError("invalid", "メモを入力してください");
	if (body.length > 500) throw new ServiceError("invalid", "メモは500文字以内にしてください");
	await loadProject(ctx, id);
	await ctx.env.DB.batch([logStmt(ctx.env.DB, id, "oral_memo", `口頭・DMメモ　${body}`, ctx.actor)]);
	return loadProject(ctx, id);
}

/** デモ用: 送信から3日経過した状態にする（返信が止まったときのフォローを試せる） */
export async function simulateElapsed(ctx: Ctx, id: string): Promise<ProjectDTO> {
	const p = await loadProject(ctx, id);
	if (p.status === "draft") throw new ServiceError("conflict", "先にメールを送信してください");
	if (p.status === "answered") throw new ServiceError("conflict", "すでに回答済みです");
	const db = ctx.env.DB;
	await db.batch([
		db
			.prepare("UPDATE projects SET sent_at = ?, token_expires_at = ? WHERE id = ?")
			.bind(addDays(p.sentAt ?? nowIso(), -3), addDays(p.tokenExpiresAt, -3), id),
		logStmt(db, id, "elapsed", "送信から3日経過　返信なし", ctx.actor),
	]);
	return loadProject(ctx, id);
}

export async function sendFollowup(ctx: Ctx, id: string): Promise<ProjectDTO> {
	const p = await loadProject(ctx, id);
	if (p.status !== "sent") throw new ServiceError("conflict", "回答待ちの案件ではありません");
	await ctx.env.DB.batch([logStmt(ctx.env.DB, id, "followup_sent", `フォローメール再送　→ ${p.clientEmail}`, ctx.actor)]);
	return loadProject(ctx, id);
}

export function followupText(p: ProjectDTO, userName: string): string {
	return followupMessage(p.company, p.url, userName);
}

/** 条件確認URLの有効期限を延長する（PRD 要件②: ユーザーによる延長可） */
export async function extendUrl(ctx: Ctx, id: string): Promise<ProjectDTO> {
	const p = await loadProject(ctx, id);
	if (p.status === "answered") throw new ServiceError("conflict", "回答済みのURLは延長できません");
	const base = Date.parse(p.tokenExpiresAt) > Date.now() ? p.tokenExpiresAt : nowIso();
	await ctx.env.DB.prepare("UPDATE projects SET token_expires_at = ? WHERE id = ?").bind(addDays(base, FORM_TTL_DAYS), id).run();
	return loadProject(ctx, id);
}

/** 削除は論理削除。人間はごみ箱から元に戻せる */
export async function deleteProject(ctx: Ctx, id: string): Promise<{ id: string; title: string }> {
	const p = await loadProject(ctx, id);
	const db = ctx.env.DB;
	await db.batch([
		db.prepare("UPDATE projects SET deleted_at = ? WHERE id = ?").bind(nowIso(), id),
		logStmt(db, id, "deleted", "案件をごみ箱へ移動", ctx.actor),
	]);
	await logEvent(db, { userId: ctx.userId, projectId: id, name: "project_deleted", actor: ctx.actor });
	return { id, title: p.title };
}

export async function restoreProject(ctx: Ctx, id: string): Promise<ProjectDTO> {
	await loadProject(ctx, id, { allowDeleted: true });
	const db = ctx.env.DB;
	await db.batch([db.prepare("UPDATE projects SET deleted_at = NULL WHERE id = ?").bind(id), logStmt(db, id, "restored", "案件をごみ箱から復元", ctx.actor)]);
	return loadProject(ctx, id);
}

/** 完了後の1タップ実績評価 → 個人別補正係数を更新（下限1.0〜上限3.0） */
export async function submitFeedback(ctx: Ctx, id: string, feedback: Feedback): Promise<{ project: ProjectDTO; coef: number }> {
	if (!(feedback in FEEDBACK_DELTA)) throw new ServiceError("invalid", "評価は ease / planned / over のいずれかです");
	const p = await loadProject(ctx, id);
	if (p.feedback) throw new ServiceError("conflict", "この案件はすでに評価済みです");
	if (p.status === "draft") throw new ServiceError("conflict", "クライアントへ送信前の案件は評価できません");
	const db = ctx.env.DB;
	const { coefs } = await getCoefs(db, ctx.userId);
	const before = coefs[p.type] ?? BASE_COEF[p.type];
	const after = clampCoef(before + FEEDBACK_DELTA[feedback]);
	const now = nowIso();
	await db.batch([
		db
			.prepare(
				"INSERT INTO user_coefs (user_id, type, coef, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, type) DO UPDATE SET coef = excluded.coef, updated_at = excluded.updated_at",
			)
			.bind(ctx.userId, p.type, after, now),
		db.prepare("UPDATE projects SET feedback = ? WHERE id = ?").bind(feedback, id),
		logStmt(db, id, "feedback", `実績評価「${FEEDBACK_LABEL[feedback]}」　補正係数 ${before.toFixed(2)} → ${after.toFixed(2)}`, ctx.actor),
	]);
	await logEvent(db, { userId: ctx.userId, projectId: id, name: "project_feedback_submitted", props: { feedback, before, after }, actor: ctx.actor });
	return { project: await loadProject(ctx, id), coef: after };
}

// ---------------------------------------------------------------------------
// 無料・テスト対応
// ---------------------------------------------------------------------------

export async function listFreeWork(db: D1Database, userId: string): Promise<FreeWorkDTO[]> {
	const { results } = await db
		.prepare("SELECT id, name, hours, actor, created_at FROM free_work WHERE user_id = ? ORDER BY created_at ASC, rowid ASC")
		.bind(userId)
		.all<{ id: string; name: string; hours: number; actor: string; created_at: string }>();
	return results.map((r) => ({ id: r.id, name: r.name, hours: r.hours, actor: r.actor as Actor, createdAt: r.created_at }));
}

export async function addFreeWork(ctx: Ctx, name: string, hours: number): Promise<FreeWorkDTO[]> {
	const n = name.trim();
	if (!n || n.length > 100) throw new ServiceError("invalid", "内容は1〜100文字で入力してください");
	if (!Number.isFinite(hours) || hours <= 0 || hours > 1000) throw new ServiceError("invalid", "時間は0より大きい数で入力してください");
	await ctx.env.DB
		.prepare("INSERT INTO free_work (id, user_id, name, hours, actor, created_at) VALUES (?, ?, ?, ?, ?, ?)")
		.bind(uid(), ctx.userId, n, hours, ctx.actor, nowIso())
		.run();
	return listFreeWork(ctx.env.DB, ctx.userId);
}

// ---------------------------------------------------------------------------
// クライアント回答（認証なし・トークン付きURL）
// ---------------------------------------------------------------------------

export type PublicFormState =
	| { state: "open"; company: string; userName: string; expiresAt: string; deliverable: string }
	| { state: "answered"; company: string; userName: string }
	| { state: "expired"; company: string; userName: string };

interface PublicRow {
	id: string;
	user_id: string;
	company: string;
	deliverable: string;
	status: string;
	token_expires_at: string;
	deleted_at: string | null;
	name: string;
}

async function loadByToken(db: D1Database, token: string): Promise<PublicRow | null> {
	// UUID 形式以外は DB を引かずに弾く
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) return null;
	return db
		.prepare(
			"SELECT p.id, p.user_id, p.company, p.deliverable, p.status, p.token_expires_at, p.deleted_at, u.name FROM projects p JOIN users u ON u.id = p.user_id WHERE p.token = ?",
		)
		.bind(token)
		.first<PublicRow>();
}

function publicState(row: PublicRow): PublicFormState {
	const userName = row.name.split(" ")[0] ?? row.name;
	if (row.status === "answered") return { state: "answered", company: row.company, userName };
	if (Date.parse(row.token_expires_at) <= Date.now()) return { state: "expired", company: row.company, userName };
	return { state: "open", company: row.company, userName, expiresAt: row.token_expires_at, deliverable: row.deliverable };
}

export async function viewPublicForm(db: D1Database, token: string): Promise<PublicFormState> {
	const row = await loadByToken(db, token);
	if (!row || row.deleted_at) throw new ServiceError("not_found", "URLが見つかりません");
	await logEvent(db, { userId: row.user_id, projectId: row.id, name: "client_form_viewed", actor: "human" });
	return publicState(row);
}

export async function submitPublicForm(
	db: D1Database,
	token: string,
	raw: unknown,
	meta: { ip: string; userAgent: string },
): Promise<void> {
	const row = await loadByToken(db, token);
	if (!row || row.deleted_at) throw new ServiceError("not_found", "URLが見つかりません");
	const state = publicState(row);
	if (state.state === "answered") throw new ServiceError("conflict", "すでに回答済みです（再編集はできません）");
	if (state.state === "expired") throw new ServiceError("conflict", "URLの有効期限が切れています。ご依頼元へお問い合わせください");
	const parsed = answersSchema.safeParse(raw);
	if (!parsed.success) throw new ServiceError("invalid", parsed.error.issues.map((i) => i.message).join(" / "));
	const answers = parsed.data;
	const now = nowIso();
	// 同時送信でも1回しか通らないよう、status 条件つきで更新する
	const res = await db
		.prepare("UPDATE projects SET status = 'answered', answered_at = ?, answers = ?, answer_meta = ?, due_date = ? WHERE id = ? AND status != 'answered'")
		.bind(now, JSON.stringify(answers), JSON.stringify({ ip: meta.ip, userAgent: meta.userAgent }), answers.dueDate, row.id)
		.run();
	if ((res.meta.changes ?? 0) === 0) throw new ServiceError("conflict", "すでに回答済みです（再編集はできません）");
	await db.batch([
		logStmt(db, row.id, "client_answered", `クライアント回答（${meta.userAgent} / IP ${meta.ip}）\n${answersSummary(answers)}`, "human"),
	]);
	await logEvent(db, { userId: row.user_id, projectId: row.id, name: "client_form_submitted" });
}

// ---------------------------------------------------------------------------
// 集計
// ---------------------------------------------------------------------------

export function projectRate(p: ProjectDTO, coef: number): number | null {
	if (!p.answers) return null;
	const a = answersToAssumptions(p.answers);
	return calcRate({ price: p.price, hours: p.baseHours, revisions: a.revisions, materialUndecided: a.materialUndecided, coef }).rate;
}

export function buildDashboard(user: UserDTO, projects: ProjectDTO[], free: FreeWorkDTO[]): DashboardDTO {
	const today = nowIso().slice(0, 10);
	const active = projects.filter((p) => !p.deleted && !(p.feedback));
	const sent = projects.filter((p) => !p.deleted && p.status !== "draft");
	const answered = sent.filter((p) => p.status === "answered");
	const rated = answered
		.map((p) => ({ p, rate: projectRate(p, user.coefs[p.type] ?? BASE_COEF[p.type]) }))
		.filter((x): x is { p: ProjectDTO; rate: number } => x.rate !== null)
		.sort((a, b) => (b.p.answeredAt ?? "").localeCompare(a.p.answeredAt ?? ""));
	const freeHours = free.reduce((s, f) => s + f.hours, 0);
	return {
		latestRate: user.hasHistory ? (user.rateHistory.at(-1) ?? rated[0]?.rate ?? null) : (rated[0]?.rate ?? null),
		activeCount: active.length,
		answerRate: sent.length ? Math.round((answered.length / sent.length) * 100) : null,
		coef: user.coefs[user.defaultType] ?? BASE_COEF[user.defaultType],
		coefLearned: Boolean(user.coefLearned[user.defaultType]),
		freeHours,
		freeValue: freeHours * user.targetHourly,
		pendingFeedback: answered
			.filter((p) => !p.feedback && p.dueDate && p.dueDate <= today)
			.map((p) => ({ id: p.id, title: p.title, company: p.company })),
		belowTarget: rated
			.filter((x) => !x.p.feedback && x.rate < user.targetHourly)
			.map((x) => ({ id: x.p.id, title: x.p.title, company: x.p.company, rate: x.rate })),
		rateHistory: user.rateHistory,
	};
}

/** Muse 用の時給シミュレーション（何も保存しない純粋計算） */
export function simulate(args: {
	price: number;
	hours: number;
	revisions: number;
	materialUndecided: boolean;
	coef: number;
	targetHourly: number;
	company: string;
	userName: string;
	type: string;
}) {
	const input = { price: args.price, hours: args.hours, revisions: args.revisions, materialUndecided: args.materialUndecided, coef: args.coef };
	const calc = calcRate(input);
	const verdict = judge(input, args.targetHourly, { company: args.company, userName: args.userName, type: args.type }, calc);
	return { calc, verdict };
}

export { templateDiagnosis };
