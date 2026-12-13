// デモ用の初期データ。調整.html に書かれていたペルソナ・入力例・案件・無料対応をそのまま登録する。
// 認証基盤は簡易なので、ログイン画面でこの中から選ぶ。
// 初期データはここだけに定義し、初回登録も「初期状態に戻す」も同じ resetDemo() を通る。
import type { ClientAnswers, ProjectType, SampleInquiry } from "../shared/domain.ts";
import { FORM_TTL_DAYS, answersSummary, templateDiagnosis } from "../shared/domain.ts";
import { addDays, addMinutes, nowIso, uid } from "./util.ts";

interface PersonaSeed {
	id: string;
	name: string;
	avatar: string;
	job: string;
	targetHourly: number;
	savings: number;
	monthlyCost: number;
	monthlyIncome: number;
	defaultType: ProjectType;
	hasHistory: boolean;
	rateHistory: number[];
	sample: SampleInquiry;
	free: Array<{ name: string; hours: number }>;
}

export const PERSONAS: PersonaSeed[] = [
	{
		id: "hinata",
		name: "佐藤 ひなた",
		avatar: "ひ",
		job: "Webライター志望／貯金40万円",
		targetHourly: 1200,
		savings: 400000,
		monthlyCost: 120000,
		monthlyIncome: 8000,
		defaultType: "ライティング",
		hasHistory: false,
		rateHistory: [],
		sample: {
			text: "記事を継続でお願いしたいです。まずは5本、1本3,000字で。文字単価は0.5円で、リサーチは各自でお願いします。まずは実績作りと思って気軽にどうぞ！",
			company: "株式会社ブログワークス",
			email: "editor@blogworks-example.jp",
			type: "ライティング",
			price: 7500,
			hours: 10,
			chars: 15000,
			charRate: 0.5,
			deliverable: "記事5本（各3,000字）",
			requirements: [
				{ phrase: "「まずは実績作りと思って」", detail: "継続の条件、単価改定のタイミング、実績としての掲載可否" },
				{ phrase: "「リサーチは各自で」", detail: "想定リサーチ時間、参考資料・取材の有無、文字数に含む範囲" },
				{ phrase: "「気軽にどうぞ」", detail: "修正（リライト）回数の上限、納期、検収の基準" },
			],
		},
		free: [{ name: "テスト記事（3本）", hours: 12 }],
	},
	{
		id: "ren",
		name: "高橋 蓮",
		avatar: "蓮",
		job: "Webデザイナー兼コーダー／貯金25万円",
		targetHourly: 1500,
		savings: 250000,
		monthlyCost: 100000,
		monthlyIncome: 0,
		defaultType: "Web制作",
		hasHistory: false,
		rateHistory: [],
		sample: {
			text: "お店のサイトをリニューアルしたいです。5ページくらいで、予約機能もできたら。予算は8万円くらいで、いい感じのデザインでお願いします。",
			company: "居酒屋たなか",
			email: "tanaka@izakaya-example.jp",
			type: "Web制作",
			price: 80000,
			hours: 30,
			deliverable: "サイト5ページ（予約機能を含む）",
			requirements: [
				{ phrase: "「いい感じのデザインで」", detail: "参考サイト3つ、好きな色・雰囲気、ロゴや写真素材の有無" },
				{ phrase: "「予約機能もできたら」", detail: "外部の予約サービスを使うか自作か、費用負担、運用担当者" },
				{ phrase: "「5ページくらい」", detail: "ページ構成、各ページの原稿・写真を誰がいつ用意するか" },
				{ phrase: "「予算8万円くらい」", detail: "税込か税別か、上限額か目安か、保守・更新費は別か" },
			],
		},
		free: [{ name: "知人の飲食店サイト（無料）", hours: 40 }],
	},
	{
		id: "misaki",
		name: "中村 美咲",
		avatar: "美",
		job: "動画編集・SNS運用／実家暮らし",
		targetHourly: 1200,
		savings: 200000,
		monthlyCost: 30000,
		monthlyIncome: 0,
		defaultType: "動画編集",
		hasHistory: false,
		rateHistory: [],
		sample: {
			text: "テスト編集がすごく良かったです！ぜひお願いしたいです。まずは無料でもう1本だけ試してもらえませんか？その後は継続でお願いしたいです。",
			company: "株式会社ハッピーフード",
			email: "sns@happyfood-example.jp",
			type: "動画編集",
			price: 0,
			hours: 6,
			deliverable: "縦型ショート動画1本（60秒）",
			requirements: [
				{ phrase: "「まずは無料でもう1本」", detail: "無料の範囲（本数・尺・修正回数）、有償化の条件を文面で残す" },
				{ phrase: "「その後は継続で」", detail: "月の本数、単価、契約期間、最初の発注時期" },
				{ phrase: "「すごく良かった」", detail: "具体的に良かった点、参考動画、NG表現" },
			],
		},
		free: [
			{ name: "テスト編集（1本目）", hours: 5 },
			{ name: "修正対応（3回）", hours: 4 },
		],
	},
	{
		id: "yamada",
		name: "山田 太郎",
		avatar: "山",
		job: "デザイン・Web制作／経営者（登記済み）",
		targetHourly: 2000,
		savings: 1500000,
		monthlyCost: 250000,
		monthlyIncome: 500000,
		defaultType: "Web制作",
		hasHistory: true,
		// 調整.html の「月別 実質時給の推移」（棒の高さ 30/38/25/52/60/78 に対応。最新が ¥1,820）
		rateHistory: [700, 890, 580, 1210, 1400, 1820],
		sample: {
			text: "LPを1枚お願いしたいです。予算は10万円くらいで、できれば来週中に。細かい内容は進めながら決めましょう！",
			company: "株式会社ミライ",
			email: "tanaka@mirai-example.jp",
			type: "Web制作",
			price: 100000,
			hours: 25,
			deliverable: "LP 1ページ（デザイン＋コーディング）",
			requirements: [
				{ phrase: "「進めながら決めましょう」", detail: "納品物・ページ数・修正回数を先に確定する" },
				{ phrase: "「10万円くらい」", detail: "上限額か目安か、税込か税別か" },
				{ phrase: "「来週中に」", detail: "素材の支給日、検収日、公開日" },
			],
		},
		free: [],
	},
];

export const PERSONA_IDS = PERSONAS.map((p) => p.id);

interface HistoricProject {
	title: string;
	type: ProjectType;
	company: string;
	email: string;
	price: number;
	hours: number;
	deliverable: string;
	inquiryText?: string;
	status: "sent" | "answered";
	sentDaysAgo: number;
	/** 回答が届いてからの経過分（省略時は送信の5時間後） */
	answeredMinutesAgo?: number;
	answers?: Omit<ClientAnswers, "dueDate">;
	/** 納品予定日（今日からの日数。負なら過去） */
	dueInDays?: number;
}

/** 山田さんの既存案件（調整.html の案件・合意ログ一覧、アクティビティ、実績評価待ちに出てくるもの） */
const YAMADA_PROJECTS: HistoricProject[] = [
	{
		// 「LP制作（A社）の実質時給が目標を下回っています」
		title: "LP制作",
		type: "Web制作",
		company: "A社",
		email: "info@a-example.jp",
		price: 100000,
		hours: 25,
		deliverable: "LP 1ページ（デザイン＋コーディング）",
		inquiryText: "LPを1枚お願いしたいです。予算は10万円くらいで、できれば来週中に。細かい内容は進めながら決めましょう！",
		status: "answered",
		sentDaysAgo: 1,
		answeredMinutesAgo: 30,
		dueInDays: 5,
		answers: {
			deliverable: "LP 1ページ（デザイン＋コーディング）",
			revisions: "3回以上",
			material: "未定",
			acceptance: "納品後3営業日",
			payment: "月末締め翌月末",
		},
	},
	{
		// 「コーポレートサイト改修（B社）」¥420,000・回答済・納品予定日が過ぎた（実績評価待ち）
		title: "コーポレートサイト改修",
		type: "Web制作",
		company: "B社",
		email: "info@b-example.jp",
		price: 420000,
		hours: 55,
		deliverable: "コーポレートサイト改修（全10ページ）",
		status: "answered",
		sentDaysAgo: 20,
		dueInDays: -3,
		answers: {
			deliverable: "コーポレートサイト改修（全10ページ）",
			revisions: "2回まで",
			material: "決まっている（◯日）",
			acceptance: "納品後1週間",
			payment: "月末締め翌月末",
		},
	},
	{
		// 「ロゴデザイン（C社）」¥60,000・回答待ち（残5日）・時給は未算出
		title: "ロゴデザイン",
		type: "デザイン",
		company: "C社",
		email: "design@c-example.jp",
		price: 60000,
		hours: 8,
		deliverable: "ロゴ1点（修正込み）",
		status: "sent",
		sentDaysAgo: 2,
	},
];

const ymd = (iso: string): string => iso.slice(0, 10);

/** 複数行 INSERT を、D1 のバインド上限（100）に収まるよう分割する */
function insertMany(db: D1Database, table: string, cols: string[], rows: unknown[][], tail = ""): D1PreparedStatement[] {
	const perStmt = Math.max(1, Math.floor(90 / cols.length));
	const out: D1PreparedStatement[] = [];
	for (let i = 0; i < rows.length; i += perStmt) {
		const chunk = rows.slice(i, i + perStmt);
		const ph = `(${cols.map(() => "?").join(", ")})`;
		out.push(
			db
				.prepare(`INSERT INTO ${table} (${cols.join(", ")}) VALUES ${chunk.map(() => ph).join(", ")} ${tail}`.trim())
				.bind(...chunk.flat()),
		);
	}
	return out;
}

function seedStatements(db: D1Database, personaIds: string[], now: string): D1PreparedStatement[] {
	const personas = PERSONAS.filter((p) => personaIds.includes(p.id));
	const stmts: D1PreparedStatement[] = [];

	stmts.push(
		...insertMany(
			db,
			"users",
			["id", "name", "avatar", "job", "target_hourly", "savings", "monthly_cost", "monthly_income", "default_type", "has_history", "rate_history", "sample_inquiry", "created_at"],
			personas.map((p) => [
				p.id,
				p.name,
				p.avatar,
				p.job,
				p.targetHourly,
				p.savings,
				p.monthlyCost,
				p.monthlyIncome,
				p.defaultType,
				p.hasHistory ? 1 : 0,
				JSON.stringify(p.rateHistory),
				JSON.stringify(p.sample),
				now,
			]),
			`ON CONFLICT (id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar, job = excluded.job, target_hourly = excluded.target_hourly,
			 savings = excluded.savings, monthly_cost = excluded.monthly_cost, monthly_income = excluded.monthly_income, default_type = excluded.default_type,
			 has_history = excluded.has_history, rate_history = excluded.rate_history, sample_inquiry = excluded.sample_inquiry`,
		),
	);

	stmts.push(
		...insertMany(
			db,
			"free_work",
			["id", "user_id", "name", "hours", "actor", "created_at"],
			personas.flatMap((p) => p.free.map((f) => [uid(), p.id, f.name, f.hours, "human", now])),
		),
	);

	const yamada = personas.find((p) => p.id === "yamada");
	if (yamada) {
		const projectRows: unknown[][] = [];
		const logRows: unknown[][] = [];
		for (const h of YAMADA_PROJECTS) {
			const id = uid();
			const token = uid();
			const sentAt = addDays(now, -h.sentDaysAgo);
			const answeredAt = h.status === "answered" ? (h.answeredMinutesAgo !== undefined ? addMinutes(now, -h.answeredMinutesAgo) : addMinutes(sentAt, 60 * 5)) : null;
			const dueDate = h.dueInDays !== undefined ? ymd(addDays(now, h.dueInDays)) : null;
			const answers: ClientAnswers | null = h.answers ? { ...h.answers, dueDate: dueDate ?? ymd(addDays(now, 7)) } : null;
			const diagnosis = templateDiagnosis(h.type, h.inquiryText ?? "", h.price);
			if (h.inquiryText && yamada.sample.requirements) diagnosis.requirements = yamada.sample.requirements;
			projectRows.push([
				id,
				yamada.id,
				h.title,
				h.type,
				h.company,
				h.email,
				h.inquiryText ?? "",
				h.deliverable,
				h.price,
				h.hours,
				h.status,
				token,
				addDays(sentAt, FORM_TTL_DAYS),
				JSON.stringify(diagnosis),
				"",
				sentAt,
				answeredAt,
				answers ? JSON.stringify(answers) : null,
				answers ? JSON.stringify({ ip: "203.0.113.x", userAgent: "Chrome" }) : null,
				dueDate,
				"human",
				sentAt,
			]);
			logRows.push([uid(), id, "created", `案件作成　${h.company} <${h.email}>`, "human", sentAt]);
			logRows.push([uid(), id, "mail_sent", `確認メール送信　→ ${h.email}`, "human", addMinutes(sentAt, 1)]);
			if (answers && answeredAt) {
				logRows.push([uid(), id, "client_answered", `クライアント回答（Chrome / IP 203.0.113.x）\n${answersSummary(answers)}`, "human", answeredAt]);
			}
		}
		stmts.push(
			...insertMany(
				db,
				"projects",
				["id", "user_id", "title", "type", "company", "client_email", "inquiry_text", "deliverable", "price", "base_hours", "status", "token", "token_expires_at", "diagnosis", "message", "sent_at", "answered_at", "answers", "answer_meta", "due_date", "created_by", "created_at"],
				projectRows,
			),
		);
		stmts.push(...insertMany(db, "project_logs", ["id", "project_id", "kind", "body", "actor", "created_at"], logRows));
	}
	return stmts;
}

export interface ResetOptions {
	/** 初期状態に戻すペルソナ */
	userIds: string[];
	/** true: Muse のトークン・権限・承認・操作履歴も消す。false: Muse の接続設定は残す */
	includeMuse: boolean;
}

/**
 * 対象ペルソナのデータを消して、初期データを入れ直す。1回の batch（トランザクション）で行うので、途中で失敗しても半端な状態にならない。
 * ログインセッションは消さない（初期化した本人はログインしたまま）。
 */
export async function resetDemo(db: D1Database, opts: ResetOptions): Promise<void> {
	const ids = opts.userIds.filter((id) => PERSONA_IDS.includes(id));
	if (ids.length === 0) return;
	const inList = ids.map(() => "?").join(", ");
	const now = nowIso();

	const stmts: D1PreparedStatement[] = [
		db.prepare(`DELETE FROM project_logs WHERE project_id IN (SELECT id FROM projects WHERE user_id IN (${inList}))`).bind(...ids),
		db.prepare(`DELETE FROM events WHERE user_id IN (${inList})`).bind(...ids),
		db.prepare(`DELETE FROM projects WHERE user_id IN (${inList})`).bind(...ids),
		db.prepare(`DELETE FROM free_work WHERE user_id IN (${inList})`).bind(...ids),
		db.prepare(`DELETE FROM user_coefs WHERE user_id IN (${inList})`).bind(...ids),
	];
	if (opts.includeMuse) {
		for (const table of ["muse_tokens", "muse_grants", "muse_settings", "muse_approvals", "muse_audit"]) {
			stmts.push(db.prepare(`DELETE FROM ${table} WHERE user_id IN (${inList})`).bind(...ids));
		}
	} else {
		// 消えた案件を指す承認待ちが残らないよう、取り消しておく（トークンや権限はそのまま）
		stmts.push(
			db
				.prepare(
					`UPDATE muse_approvals SET status = 'rejected', decided_at = ?, result = 'デモデータの初期化により取り消されました' WHERE user_id IN (${inList}) AND status = 'pending'`,
				)
				.bind(now, ...ids),
		);
	}
	stmts.push(...seedStatements(db, ids, now));
	await db.batch(stmts);
}

/** ユーザーが1人もいないときだけ、初期データを登録する（初回アクセス時） */
export async function seedIfEmpty(db: D1Database): Promise<void> {
	const row = await db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
	if ((row?.n ?? 0) > 0) return;
	await resetDemo(db, { userIds: PERSONA_IDS, includeMuse: true });
}
