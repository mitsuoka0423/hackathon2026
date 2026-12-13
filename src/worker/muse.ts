// Muse の権限管理。人間のセッションとは完全に別系統:
//  - 認証: Muse 用に発行したトークン（人間の Cookie では入れない）
//  - 権限: 能力ごとに off / ask / allow。人間だけが変更できる（Web API 側）
//  - 危険な操作（削除・メール送信・係数更新）は ON にしても必ず人間の承認を通す
import type { ApprovalDTO, AuditDTO, GrantMode, GrantState, MuseStateDTO, MuseTokenDTO } from "../shared/muse.ts";
import { APPROVAL_TTL_MINUTES, CAPABILITIES, CAPABILITY_BY_ID, TOOL_CAPABILITY, effectiveGrant } from "../shared/muse.ts";
import { ServiceError } from "./services.ts";
import { addMinutes, clip, nowIso, randomToken, safeEqual, sha256Hex, uid } from "./util.ts";

export interface MuseAuth {
	tokenId: string;
	userId: string;
	tokenName: string;
}

const TOKEN_PREFIX = "pgm_";

// ---------------------------------------------------------------------------
// トークン
// ---------------------------------------------------------------------------

export async function issueToken(db: D1Database, userId: string, name: string): Promise<{ token: string; dto: MuseTokenDTO }> {
	const label = name.trim().slice(0, 50) || "Muse";
	const token = TOKEN_PREFIX + randomToken(32);
	const id = uid();
	const now = nowIso();
	const prefix = token.slice(0, 10);
	await db
		.prepare("INSERT INTO muse_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)")
		.bind(id, userId, label, await sha256Hex(token), prefix, now)
		.run();
	return { token, dto: { id, name: label, prefix, createdAt: now, lastUsedAt: null, revokedAt: null } };
}

export async function revokeToken(db: D1Database, userId: string, id: string): Promise<void> {
	const res = await db
		.prepare("UPDATE muse_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL")
		.bind(nowIso(), id, userId)
		.run();
	if ((res.meta.changes ?? 0) === 0) throw new ServiceError("not_found", "トークンが見つかりません");
}

function bearer(request: Request): string | null {
	const h = request.headers.get("authorization");
	if (h) {
		const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
		if (m) return m[1] ?? null;
	}
	return request.headers.get("x-api-key")?.trim() || null;
}

export async function authenticateMuse(env: Env, request: Request): Promise<MuseAuth | null> {
	const token = bearer(request);
	if (!token || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
	const hash = await sha256Hex(token);
	const row = await env.DB
		.prepare("SELECT id, user_id, name, token_hash, last_used_at FROM muse_tokens WHERE token_hash = ? AND revoked_at IS NULL")
		.bind(hash)
		.first<{ id: string; user_id: string; name: string; token_hash: string; last_used_at: string | null }>();
	if (!row || !safeEqual(row.token_hash, hash)) return null;
	// 最終利用日時は毎回書かず、1分以上空いたときだけ更新する
	if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60_000) {
		await env.DB.prepare("UPDATE muse_tokens SET last_used_at = ? WHERE id = ?").bind(nowIso(), row.id).run();
	}
	return { tokenId: row.id, userId: row.user_id, tokenName: row.name };
}

// ---------------------------------------------------------------------------
// 権限
// ---------------------------------------------------------------------------

export async function isPaused(db: D1Database, userId: string): Promise<boolean> {
	const row = await db.prepare("SELECT paused FROM muse_settings WHERE user_id = ?").bind(userId).first<{ paused: number }>();
	return row?.paused === 1;
}

export async function setPaused(db: D1Database, userId: string, paused: boolean): Promise<void> {
	await db
		.prepare(
			"INSERT INTO muse_settings (user_id, paused, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET paused = excluded.paused, updated_at = excluded.updated_at",
		)
		.bind(userId, paused ? 1 : 0, nowIso())
		.run();
}

export async function getGrants(db: D1Database, userId: string): Promise<GrantState[]> {
	const { results } = await db
		.prepare("SELECT capability, mode, expires_at FROM muse_grants WHERE user_id = ?")
		.bind(userId)
		.all<{ capability: string; mode: string; expires_at: string | null }>();
	const rows = new Map(results.map((r) => [r.capability, { mode: r.mode, expiresAt: r.expires_at }]));
	const now = Date.now();
	return CAPABILITIES.map((c) => effectiveGrant(c, rows.get(c.id), now));
}

export async function setGrant(
	db: D1Database,
	userId: string,
	capability: string,
	mode: GrantMode,
	ttlMinutes: number,
): Promise<void> {
	const cap = CAPABILITY_BY_ID[capability];
	if (!cap) throw new ServiceError("invalid", "未知の権限です");
	if (!cap.modes.includes(mode)) throw new ServiceError("invalid", `「${cap.label}」には ${mode} を設定できません`);
	const expiresAt = mode !== "off" && ttlMinutes > 0 ? addMinutes(nowIso(), ttlMinutes) : null;
	await db
		.prepare(
			"INSERT INTO muse_grants (user_id, capability, mode, expires_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, capability) DO UPDATE SET mode = excluded.mode, expires_at = excluded.expires_at, updated_at = excluded.updated_at",
		)
		.bind(userId, capability, mode, expiresAt, nowIso())
		.run();
}

export type Gate = { kind: "run" } | { kind: "ask"; capability: string } | { kind: "denied"; capability: string | null; reason: string };

/** ツールを呼ぼうとしたときの判定。サーバー側で毎回行うので、Muse 側の自己申告には依存しない */
export async function gate(db: D1Database, auth: MuseAuth, tool: string): Promise<Gate> {
	const capId = TOOL_CAPABILITY[tool];
	if (!capId) return { kind: "run" }; // get_my_permissions など、権限に関係しない自己確認用ツール
	if (await isPaused(db, auth.userId)) {
		return { kind: "denied", capability: capId, reason: "ユーザーが Muse の操作を一時停止しています。再開はユーザーが Web アプリの「Muse連携」画面で行います。" };
	}
	const cap = CAPABILITY_BY_ID[capId]!;
	const grant = (await getGrants(db, auth.userId)).find((g) => g.capability === capId)!;
	if (grant.effectiveMode === "off") {
		const expired = grant.mode !== "off";
		return {
			kind: "denied",
			capability: capId,
			reason: expired
				? `「${cap.label}」の許可は期限切れです。必要ならユーザーが Web アプリの「Muse連携」画面で許可し直してください。`
				: `「${cap.label}」は許可されていません。必要ならユーザーが Web アプリの「Muse連携」画面で許可すると使えます。この操作は代わりに実行できないので、ユーザーに伝えてください。`,
		};
	}
	if (grant.effectiveMode === "ask") return { kind: "ask", capability: capId };
	return { kind: "run" };
}

// ---------------------------------------------------------------------------
// 承認待ち
// ---------------------------------------------------------------------------

interface ApprovalRow {
	id: string;
	user_id: string;
	token_id: string;
	capability: string;
	tool: string;
	args: string;
	summary: string;
	status: string;
	result: string | null;
	created_at: string;
	decided_at: string | null;
	expires_at: string;
}

const toApproval = (r: ApprovalRow): ApprovalDTO => ({
	id: r.id,
	capability: r.capability,
	tool: r.tool,
	summary: r.summary,
	status: r.status as ApprovalDTO["status"],
	result: r.result,
	createdAt: r.created_at,
	decidedAt: r.decided_at,
	expiresAt: r.expires_at,
});

export async function createApproval(
	db: D1Database,
	auth: MuseAuth,
	capability: string,
	tool: string,
	args: unknown,
	summary: string,
): Promise<ApprovalDTO> {
	const argsJson = JSON.stringify(args ?? {});
	// Muse が同じ依頼を繰り返しても、承認待ちは1件にまとめる（承認キューを溢れさせない）
	const existing = await db
		.prepare("SELECT * FROM muse_approvals WHERE user_id = ? AND tool = ? AND args = ? AND status = 'pending' AND expires_at > ?")
		.bind(auth.userId, tool, argsJson, nowIso())
		.first<ApprovalRow>();
	if (existing) return toApproval(existing);

	const id = uid();
	const now = nowIso();
	const expiresAt = addMinutes(now, APPROVAL_TTL_MINUTES);
	await db
		.prepare(
			"INSERT INTO muse_approvals (id, user_id, token_id, capability, tool, args, summary, status, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
		)
		.bind(id, auth.userId, auth.tokenId, capability, tool, argsJson, clip(summary, 500), now, expiresAt)
		.run();
	return { id, capability, tool, summary: clip(summary, 500), status: "pending", result: null, createdAt: now, decidedAt: null, expiresAt };
}

async function expireStale(db: D1Database, userId: string): Promise<void> {
	await db
		.prepare("UPDATE muse_approvals SET status = 'expired', decided_at = ? WHERE user_id = ? AND status = 'pending' AND expires_at <= ?")
		.bind(nowIso(), userId, nowIso())
		.run();
}

export async function listApprovals(db: D1Database, userId: string, limit = 20): Promise<ApprovalDTO[]> {
	await expireStale(db, userId);
	const { results } = await db
		.prepare("SELECT * FROM muse_approvals WHERE user_id = ? ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?")
		.bind(userId, limit)
		.all<ApprovalRow>();
	return results.map(toApproval);
}

export async function getApproval(db: D1Database, userId: string, id: string): Promise<ApprovalDTO | null> {
	await expireStale(db, userId);
	const row = await db.prepare("SELECT * FROM muse_approvals WHERE id = ? AND user_id = ?").bind(id, userId).first<ApprovalRow>();
	return row ? toApproval(row) : null;
}

/** 承認画面（直リンク）用。実行される引数（Muse が渡した値）もあわせて返す */
export async function getApprovalDetail(
	db: D1Database,
	userId: string,
	id: string,
): Promise<{ approval: ApprovalDTO; args: Record<string, unknown> } | null> {
	await expireStale(db, userId);
	const row = await db.prepare("SELECT * FROM muse_approvals WHERE id = ? AND user_id = ?").bind(id, userId).first<ApprovalRow>();
	if (!row) return null;
	let args: Record<string, unknown> = {};
	try {
		args = JSON.parse(row.args);
	} catch {
		/* 壊れていても画面は出す */
	}
	return { approval: toApproval(row), args };
}

/**
 * 承認待ちを人間が決める。承認したときだけ、保存しておいた引数で実行する。
 * `run` は tools.ts の実行関数（循環 import を避けるため引数で受け取る）
 */
export async function decideApproval(
	db: D1Database,
	userId: string,
	id: string,
	decision: "approve" | "reject",
	run: (tool: string, args: unknown) => Promise<string>,
): Promise<ApprovalDTO> {
	await expireStale(db, userId);
	const row = await db.prepare("SELECT * FROM muse_approvals WHERE id = ? AND user_id = ?").bind(id, userId).first<ApprovalRow>();
	if (!row) throw new ServiceError("not_found", "承認依頼が見つかりません");
	if (row.status !== "pending") throw new ServiceError("conflict", "この承認依頼はすでに処理済み、または期限切れです");

	const now = nowIso();
	// pending → 決定済み を1回だけ通す（二重承認・二重実行の防止）
	const claimed = await db
		.prepare("UPDATE muse_approvals SET status = ?, decided_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'")
		.bind(decision === "approve" ? "approved" : "rejected", now, id, userId)
		.run();
	if ((claimed.meta.changes ?? 0) === 0) throw new ServiceError("conflict", "この承認依頼はすでに処理済みです");

	let result: string | null = null;
	if (decision === "approve") {
		try {
			result = await run(row.tool, JSON.parse(row.args));
		} catch (err) {
			result = `実行に失敗しました: ${err instanceof Error ? err.message : String(err)}`;
		}
		await db.prepare("UPDATE muse_approvals SET result = ? WHERE id = ?").bind(clip(result, 500), id).run();
	}
	const updated = await db.prepare("SELECT * FROM muse_approvals WHERE id = ?").bind(id).first<ApprovalRow>();
	return toApproval(updated!);
}

// ---------------------------------------------------------------------------
// 監査ログ
// ---------------------------------------------------------------------------

export async function audit(
	db: D1Database,
	auth: MuseAuth,
	tool: string,
	capability: string | null,
	outcome: AuditDTO["outcome"],
	detail: string,
): Promise<void> {
	await db
		.prepare("INSERT INTO muse_audit (id, user_id, token_id, tool, capability, outcome, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
		.bind(uid(), auth.userId, auth.tokenId, tool, capability, outcome, clip(detail, 300), nowIso())
		.run();
}

export async function listAudit(db: D1Database, userId: string, limit = 30): Promise<AuditDTO[]> {
	const { results } = await db
		.prepare("SELECT id, tool, capability, outcome, detail, created_at FROM muse_audit WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
		.bind(userId, limit)
		.all<{ id: string; tool: string; capability: string | null; outcome: string; detail: string; created_at: string }>();
	return results.map((r) => ({
		id: r.id,
		tool: r.tool,
		capability: r.capability,
		outcome: r.outcome as AuditDTO["outcome"],
		detail: r.detail,
		createdAt: r.created_at,
	}));
}

export async function listTokens(db: D1Database, userId: string): Promise<MuseTokenDTO[]> {
	const { results } = await db
		.prepare("SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM muse_tokens WHERE user_id = ? ORDER BY created_at DESC")
		.bind(userId)
		.all<{ id: string; name: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>();
	return results.map((r) => ({
		id: r.id,
		name: r.name,
		prefix: r.prefix,
		createdAt: r.created_at,
		lastUsedAt: r.last_used_at,
		revokedAt: r.revoked_at,
	}));
}

export async function museState(db: D1Database, userId: string, origin: string): Promise<MuseStateDTO> {
	const [paused, tokens, grants, approvals, auditLog] = await Promise.all([
		isPaused(db, userId),
		listTokens(db, userId),
		getGrants(db, userId),
		listApprovals(db, userId),
		listAudit(db, userId),
	]);
	return { paused, tokens, grants, approvals, audit: auditLog, mcpUrl: `${origin}/mcp` };
}
