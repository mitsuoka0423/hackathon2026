// Muse（スマホ側の AI エージェント）に与える権限の定義。
// 人間の権限（ブラウザのセッション）とは完全に別系統で、人間がいつでも変更できる。

/** off=使えない / ask=人間が承認したときだけ実行 / allow=そのまま実行 */
export type GrantMode = "off" | "ask" | "allow";

/** read=読むだけ / write=記録を増やす（元に戻せる） / danger=外部に影響する・元に戻しにくい */
export type CapabilityRisk = "read" | "write" | "danger";

export interface CapabilityDef {
	id: string;
	label: string;
	description: string;
	risk: CapabilityRisk;
	/** この能力で設定できるモード。danger は allow を持たず、ON にしても必ず承認を通す */
	modes: GrantMode[];
	defaultMode: GrantMode;
	tools: string[];
}

export const CAPABILITIES = [
	{
		id: "read.projects",
		label: "案件・合意ログを読む",
		description: "案件一覧と、各案件の診断結果・合意ログ・クライアント回答を読み取ります。",
		risk: "read",
		modes: ["off", "allow"],
		defaultMode: "allow",
		tools: ["list_projects", "get_project"],
	},
	{
		id: "read.dashboard",
		label: "ダッシュボード・時給・係数を読む",
		description: "実質時給・進行中の件数・回答率・補正係数・無料対応の合計を読み取ります。貯金や支出は渡しません。",
		risk: "read",
		modes: ["off", "allow"],
		defaultMode: "allow",
		tools: ["get_dashboard", "list_free_work"],
	},
	{
		id: "simulate",
		label: "時給をシミュレーションする",
		description: "見積金額・工数・修正回数から実質時給と受注判断を計算します。何も保存しません。",
		risk: "read",
		modes: ["off", "allow"],
		defaultMode: "allow",
		tools: ["simulate_hourly_rate"],
	},
	{
		id: "create.project",
		label: "打診を診断して案件を作る",
		description: "打診テキストをAIで診断し、案件と条件確認URL・依頼文面を作成します。クライアントには何も送られません。",
		risk: "write",
		modes: ["off", "ask", "allow"],
		defaultMode: "allow",
		tools: ["create_project"],
	},
	{
		id: "write.memo",
		label: "合意ログにメモを追記する",
		description: "口頭・電話・DMで決まったことを合意ログに追記します（Muse が書いたと表示され、後から書き換えられません）。",
		risk: "write",
		modes: ["off", "ask", "allow"],
		defaultMode: "allow",
		tools: ["add_agreement_memo"],
	},
	{
		id: "write.free",
		label: "無料・テスト対応を記録する",
		description: "無料・テスト対応にかかった時間を記録します。",
		risk: "write",
		modes: ["off", "ask", "allow"],
		defaultMode: "allow",
		tools: ["add_free_work"],
	},
	{
		id: "send.mail",
		label: "確認メールをクライアントに送る",
		description: "条件確認URL付きのメールをクライアントへ送信します。相手に届くため、ONにしても毎回あなたの承認が必要です。",
		risk: "danger",
		modes: ["off", "ask"],
		defaultMode: "off",
		tools: ["send_confirmation_mail"],
	},
	{
		id: "update.coef",
		label: "実績評価を送り、補正係数を更新する",
		description: "完了後の「余裕／予定通り／赤字・超過」を記録し、次回以降の見積もり係数を変えます。ONにしても毎回あなたの承認が必要です。",
		risk: "danger",
		modes: ["off", "ask"],
		defaultMode: "off",
		tools: ["submit_feedback"],
	},
	{
		id: "delete.project",
		label: "案件を削除する",
		description: "案件をごみ箱へ移します（あなたはあとで元に戻せます）。ONにしても毎回あなたの承認が必要です。",
		risk: "danger",
		modes: ["off", "ask"],
		defaultMode: "off",
		tools: ["delete_project"],
	},
] as const satisfies readonly CapabilityDef[];

export type CapabilityId = (typeof CAPABILITIES)[number]["id"];

export const CAPABILITY_BY_ID: Record<string, CapabilityDef> = Object.fromEntries(
	CAPABILITIES.map((c) => [c.id, c as CapabilityDef]),
);

/** ツール名 → 必要な能力。ここに無いツール（get_my_permissions など）は権限チェック不要 */
export const TOOL_CAPABILITY: Record<string, CapabilityId> = Object.fromEntries(
	CAPABILITIES.flatMap((c) => c.tools.map((t) => [t, c.id] as const)),
);

export const GRANT_TTL_OPTIONS = [
	{ value: 0, label: "期限なし" },
	{ value: 60, label: "1時間" },
	{ value: 60 * 24, label: "24時間" },
	{ value: 60 * 24 * 7, label: "7日間" },
] as const;

export const APPROVAL_TTL_MINUTES = 60 * 24;

export interface GrantState {
	capability: string;
	/** 設定されているモード */
	mode: GrantMode;
	/** 期限切れを考慮した、いま実際に効いているモード */
	effectiveMode: GrantMode;
	expiresAt: string | null;
}

/** 設定値と期限から、いま効いているモードを決める。期限が切れたら off に戻る */
export function effectiveGrant(
	cap: CapabilityDef,
	row: { mode: string; expiresAt: string | null } | undefined,
	nowMs: number,
): GrantState {
	const raw = (row?.mode ?? cap.defaultMode) as GrantMode;
	// 設定画面で許されていないモードが DB に紛れ込んでも、危険な方向には倒さない
	const mode: GrantMode = cap.modes.includes(raw) ? raw : cap.defaultMode;
	const expiresAt = row?.expiresAt ?? null;
	const expired = expiresAt !== null && Date.parse(expiresAt) <= nowMs;
	return { capability: cap.id, mode, effectiveMode: expired ? "off" : mode, expiresAt };
}

export interface ApprovalDTO {
	id: string;
	capability: string;
	tool: string;
	summary: string;
	status: "pending" | "approved" | "rejected" | "expired";
	result: string | null;
	createdAt: string;
	decidedAt: string | null;
	expiresAt: string;
}

export interface AuditDTO {
	id: string;
	tool: string;
	capability: string | null;
	outcome: "allowed" | "denied" | "pending" | "error";
	detail: string;
	createdAt: string;
}

export interface MuseTokenDTO {
	id: string;
	name: string;
	prefix: string;
	createdAt: string;
	lastUsedAt: string | null;
	revokedAt: string | null;
}

export interface MuseStateDTO {
	paused: boolean;
	tokens: MuseTokenDTO[];
	grants: GrantState[];
	approvals: ApprovalDTO[];
	audit: AuditDTO[];
	mcpUrl: string;
}
