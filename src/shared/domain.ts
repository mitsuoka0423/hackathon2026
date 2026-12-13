// サーバー（Worker / MCP）とブラウザの両方で使う純粋なドメインロジック。
// 調整.html の計算・判定・文面をそのまま TypeScript に移したもの。

export const PROJECT_TYPES = [
	"Web制作",
	"システム開発",
	"デザイン",
	"マーケティング",
	"ライティング",
	"動画編集",
	"SNS運用",
] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

/** 業種別の標準周辺工数係数（初期値） */
export const BASE_COEF: Record<ProjectType, number> = {
	Web制作: 1.5,
	システム開発: 1.6,
	デザイン: 1.5,
	マーケティング: 1.4,
	ライティング: 1.8,
	動画編集: 1.7,
	SNS運用: 1.4,
};

export const MIN_WAGE_HOURLY = 1100;
export const COEF_MIN = 1.0;
export const COEF_MAX = 3.0;
export const INQUIRY_MAX_CHARS = 4000;
export const FORM_TTL_DAYS = 7;

export type Feedback = "ease" | "planned" | "over";
export const FEEDBACK_DELTA: Record<Feedback, number> = { ease: -0.1, planned: 0, over: 0.2 };
export const FEEDBACK_LABEL: Record<Feedback, string> = {
	ease: "余裕だった",
	planned: "予定通り",
	over: "赤字・超過した",
};

export const clampCoef = (v: number): number =>
	Math.min(COEF_MAX, Math.max(COEF_MIN, Math.round(v * 100) / 100));

export const isProjectType = (v: unknown): v is ProjectType =>
	typeof v === "string" && (PROJECT_TYPES as readonly string[]).includes(v);

export const yen = (n: number): string => "¥" + Math.round(n).toLocaleString("ja-JP");

// ---------------------------------------------------------------------------
// クライアント回答
// ---------------------------------------------------------------------------

export const FORM_OPTIONS = {
	revisions: ["2回まで", "3回以上", "回数は決めていない"],
	material: ["決まっている（◯日）", "未定"],
	acceptance: ["納品後3営業日", "納品後1週間"],
	payment: ["月末締め翌月末", "納品後30日", "前払い"],
} as const;

export interface ClientAnswers {
	deliverable: string;
	revisions: (typeof FORM_OPTIONS.revisions)[number];
	material: (typeof FORM_OPTIONS.material)[number];
	acceptance: (typeof FORM_OPTIONS.acceptance)[number];
	payment: (typeof FORM_OPTIONS.payment)[number];
	dueDate: string; // YYYY-MM-DD
}

/** 回答から時給計算に使う前提を取り出す（調整.html の submitClient と同じ規則） */
export function answersToAssumptions(a: ClientAnswers | null): { revisions: number; materialUndecided: boolean } {
	if (!a) return { revisions: 4, materialUndecided: true };
	return { revisions: a.revisions === "2回まで" ? 2 : 4, materialUndecided: a.material === "未定" };
}

// ---------------------------------------------------------------------------
// 実質時給
// ---------------------------------------------------------------------------

export interface RateInput {
	price: number;
	hours: number;
	revisions: number;
	materialUndecided: boolean;
	coef: number;
}

export interface RateResult {
	base: number;
	side: number;
	buffer: number;
	total: number;
	rate: number;
}

/** 実質時給 = 見積 ÷（本体 + 本体×個人補正係数 + 追加バッファ）／追加バッファ: 修正3回以上 +10%・素材未定 +10%（本体工数比） */
export function calcRate(i: RateInput): RateResult {
	const buffer = ((i.revisions >= 3 ? 0.1 : 0) + (i.materialUndecided ? 0.1 : 0)) * i.hours;
	const side = i.hours * i.coef;
	const total = i.hours + side + buffer;
	return { base: i.hours, side, buffer, total, rate: total > 0 ? i.price / total : 0 };
}

export type VerdictLevel = "free" | "ok" | "cond" | "ng";

export interface Verdict {
	level: VerdictLevel;
	pill: "ok" | "wait" | "ng";
	title: string;
	desc: string;
	negTitle: string;
	negText: string;
	requiredPrice: number;
}

export interface VerdictContext {
	company: string;
	userName: string;
	type: string;
	chars?: number | null;
}

/** 受注判断。調整.html の verdict() と同じ分岐・同じ文面。 */
export function judge(
	input: RateInput,
	target: number,
	ctx: VerdictContext,
	calc: RateResult = calcRate(input),
): Verdict {
	const { price, hours: h, coef } = input;
	const { rate, total } = calc;
	const base = h + h * coef;
	const requiredPrice = Math.ceil((target * base) / 500) * 500;
	const perChar =
		ctx.type === "ライティング" && ctx.chars ? `（文字単価に直すと約${(requiredPrice / ctx.chars).toFixed(1)}円）` : "";
	const company = ctx.company;
	const name = ctx.userName;

	if (price === 0) {
		return {
			level: "free",
			pill: "ng",
			title: "無料対応：受ける前に有償化の条件を決める",
			desc: `報酬0円で約${total.toFixed(1)}時間かかる見込みです。目標時給で換算すると ${yen(target * total)} 相当の持ち出しです。`,
			negTitle: "有償化のご提案文面（AI生成）",
			negText: `${company} ご担当者様\n\nテスト・お試しの機会をありがとうございます。無料でお受けするのは今回の1本まで（修正1回）とし、以降は有償でのご依頼とさせてください。\n継続のご依頼は、1本あたり ${yen(requiredPrice)}（修正2回まで・素材は事前にご支給）で承ります。\nご検討のほど、よろしくお願いいたします。\n\n${name}`,
			requiredPrice,
		};
	}
	if (rate >= target) {
		return {
			level: "ok",
			pill: "ok",
			title: "この条件なら受けてOK",
			desc: `実質時給 ${yen(rate)} は目標 ${yen(target)} 以上です。合意ログに条件が残っていることを確認して進めましょう。`,
			negTitle: "",
			negText: "",
			requiredPrice,
		};
	}
	if (rate >= target * 0.7 && rate >= MIN_WAGE_HOURLY) {
		return {
			level: "cond",
			pill: "wait",
			title: "条件を調整すれば受けられる",
			desc: `実質時給 ${yen(rate)} は目標の ${Math.round((rate / target) * 100)}%。条件の調整で目標に届く見込みです。`,
			negTitle: "交渉用文面（AI生成）",
			negText: `${company} ご担当者様\n\nお見積もりの前提を再確認させてください。修正回数が3回以上、素材のご支給時期が未定の場合、打ち合わせ・修正の工数が増え、現状のご予算ではご対応が難しくなります。\n修正を2回まで、素材を◯日までにご支給いただく条件でしたら、${yen(requiredPrice)}${perChar}で進行できます。\nご検討いただけますでしょうか。\n\n${name}`,
			requiredPrice,
		};
	}
	return {
		level: "ng",
		pill: "ng",
		title: "今の条件では断る、または大幅に条件変更",
		desc: `実質時給 ${yen(rate)} は目標の ${Math.round((rate / target) * 100)}%${rate < MIN_WAGE_HOURLY ? `で、最低賃金水準（約${yen(MIN_WAGE_HOURLY)}）も下回っています` : ""}。そのまま受けると赤字になる可能性が高いです。`,
		negTitle: "お断り・条件提示の文面（AI生成）",
		negText: `${company} ご担当者様\n\nご連絡をありがとうございます。ぜひご一緒したいのですが、現在のご予算・条件ではご期待の品質で対応することが難しい状況です。\n修正を2回まで、素材を事前にご支給いただく前提で ${yen(requiredPrice)}${perChar}であれば対応可能です。難しい場合は、今回は見送りとさせてください。\n\n${name}`,
		requiredPrice,
	};
}

/** 無料対応が10時間を超えたときの有償化提案文面 */
export function freeProposal(target: number, coef: number, userName: string): string {
	const req = Math.ceil((target * (5 + 5 * coef)) / 500) * 500;
	return `これまでテスト・お試しとして対応してきましたが、今後は有償でのご依頼とさせてください。\n1本あたり ${yen(req)}（修正2回まで）で、継続して対応可能です。\nご検討をお願いいたします。\n\n${userName}`;
}

// ---------------------------------------------------------------------------
// 依頼文面・診断テンプレート（LLM が使えないときのフォールバックを兼ねる）
// ---------------------------------------------------------------------------

export interface Requirement {
	phrase: string;
	detail: string;
}

export interface Diagnosis {
	risks: string[];
	requirements: Requirement[];
	source: "ai" | "template";
}

const RISK_TEMPLATES: Record<string, string[]> = {
	ライティング: [
		"記事の構成案・参考記事・NG表現の共有が未確認です。",
		"リサーチ・取材の範囲と、リライト回数の上限が不明です。",
		"追加記事・文字数増減の単価が決まっていません。「実績作り」を理由に低単価が固定化するリスクがあります。",
		"支払いサイトと検収期間が不明です。",
	],
	動画編集: [
		"素材の提供形式・容量、尺と本数が未定です。",
		"テロップ・BGMの権利と費用負担、修正回数の上限が未確認です。",
		"「無料テスト」の範囲と、有償化に切り替える条件が決まっていません。",
		"支払いサイトが不明です。",
	],
	default: [
		"納品物・ページ数・デザイン点数が未定です。「進めながら決める」は仕様膨張の典型パターンです。",
		"修正回数の上限と検収条件が未確認です。",
		"支払いサイト・素材支給のタイミングが不明です。",
	],
};

/** 曖昧な言い回し → 確認すべきこと（キーワード照合。LLM 失敗時のフォールバック） */
const VAGUE_PATTERNS: Array<{ re: RegExp; phrase: string; detail: string }> = [
	{ re: /進めながら|走りながら|おいおい/, phrase: "「進めながら決めましょう」", detail: "納品物・ページ数・修正回数を先に確定する" },
	{ re: /(\d[\d,万千]*円)?くらい|ぐらい|程度/, phrase: "「〜くらい」（金額・規模のあいまいな表現）", detail: "上限額か目安か、税込か税別か、範囲外の追加費用の扱い" },
	{ re: /いい感じ|おまかせ|お任せ|雰囲気/, phrase: "「いい感じで」", detail: "参考サイト・好きな色や雰囲気、ロゴや写真素材の有無" },
	{ re: /実績作り|実績になる|お試し|テスト/, phrase: "「実績作り・お試し」", detail: "継続の条件、単価改定のタイミング、無償範囲と有償化の条件" },
	{ re: /無料/, phrase: "「無料で」", detail: "無料の範囲（本数・尺・修正回数）、有償化の条件を文面で残す" },
	{ re: /来週|今週|急ぎ|至急|明日|週中|までに/, phrase: "「来週中に」などの納期表現", detail: "素材の支給日、検収日、公開日" },
	{ re: /各自|お任せ|リサーチ/, phrase: "「リサーチは各自で」", detail: "想定リサーチ時間、参考資料・取材の有無、成果物に含む範囲" },
	{ re: /気軽|気楽|ちょっと|軽く/, phrase: "「気軽に」", detail: "修正（リライト）回数の上限、納期、検収の基準" },
	{ re: /できたら|あれば|も?できれば/, phrase: "「できたら・あれば」", detail: "必須か任意か、費用負担、運用担当者" },
	{ re: /継続|その後は|毎月|定期/, phrase: "「その後は継続で」", detail: "月の本数、単価、契約期間、最初の発注時期" },
];

export function templateDiagnosis(type: string, text: string, price: number): Diagnosis {
	const risks = [...(RISK_TEMPLATES[type] ?? RISK_TEMPLATES.default)];
	if (price === 0) risks.push("報酬が0円の依頼です。無料の範囲と、有償化に切り替える条件を先に決めましょう。");
	const requirements: Requirement[] = [];
	for (const p of VAGUE_PATTERNS) {
		if (requirements.length >= 4) break;
		if (p.re.test(text) && !requirements.some((r) => r.phrase === p.phrase)) {
			requirements.push({ phrase: p.phrase, detail: p.detail });
		}
	}
	if (requirements.length === 0) {
		requirements.push(
			{ phrase: "納品物・範囲", detail: "成果物の数・形式・含まれる作業の範囲を文面で確定する" },
			{ phrase: "予算・支払い", detail: "上限額か目安か、税込か税別か、支払いサイト" },
			{ phrase: "納期・検収", detail: "素材の支給日、検収日、修正回数の上限" },
		);
	}
	return { risks, requirements, source: "template" };
}

/** クライアント送付用の依頼文面（認識齟齬を防ぐための確認シート、という角が立たない建前） */
export function requestMessage(company: string, url: string, userName: string): string {
	return `${company} ご担当者様\n\nお打診ありがとうございます。認識齟齬を防ぎ、スムーズに進めるための確認シートをご用意しました。\nお手数ですが、下記URLより2分ほどでご入力をお願いいたします。\n\n${url}（有効期限：${FORM_TTL_DAYS}日）\n\n${userName}`;
}

export function followupMessage(company: string, url: string, userName: string): string {
	return `${company} ご担当者様\n\n先日お送りした確認シートはご覧いただけましたでしょうか。お見積もりをスムーズにご案内するため、2分ほどでご入力いただけますと幸いです。\nご不明な点があればお気軽にお知らせください。\n\n${url}\n\n${userName}`;
}

/** 合意ログ用の回答サマリ（調整.html の表示に合わせる） */
export function answersSummary(a: ClientAnswers): string {
	return `納品物：${a.deliverable}／修正：${a.revisions}／素材：${a.material}／検収：${a.acceptance}／支払：${a.payment}／納期：${a.dueDate}`;
}

// ---------------------------------------------------------------------------
// DTO（API・MCP の応答で共有）
// ---------------------------------------------------------------------------

export type ProjectStatus = "draft" | "sent" | "answered";
export type Actor = "human" | "muse";

export interface LogEntry {
	id: string;
	kind: "created" | "mail_sent" | "client_answered" | "oral_memo" | "elapsed" | "followup_sent" | "feedback" | "deleted" | "restored";
	body: string;
	actor: Actor;
	createdAt: string;
}

export interface ProjectDTO {
	id: string;
	title: string;
	type: ProjectType;
	company: string;
	clientEmail: string;
	inquiryText: string;
	deliverable: string;
	price: number;
	baseHours: number;
	chars: number | null;
	charRate: number | null;
	status: ProjectStatus;
	sentAt: string | null;
	answeredAt: string | null;
	answers: ClientAnswers | null;
	answerMeta: { ip: string; userAgent: string } | null;
	dueDate: string | null;
	feedback: Feedback | null;
	createdBy: Actor;
	createdAt: string;
	tokenExpiresAt: string;
	url: string;
	diagnosis: Diagnosis;
	message: string;
	deleted: boolean;
	logs: LogEntry[];
}

export interface UserDTO {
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
	coefs: Record<string, number>;
	coefLearned: Record<string, boolean>;
}

export interface SampleInquiry {
	text: string;
	company: string;
	email: string;
	type: ProjectType;
	price: number;
	hours: number;
	chars?: number;
	charRate?: number;
	deliverable: string;
	/** 調整.html の「商談で確認すること」。AI が使えないとき、この入力例と同じ文面ならこれを使う */
	requirements?: Requirement[];
}

export interface FreeWorkDTO {
	id: string;
	name: string;
	hours: number;
	actor: Actor;
	createdAt: string;
}

export interface DashboardDTO {
	latestRate: number | null;
	activeCount: number;
	answerRate: number | null;
	coef: number;
	coefLearned: boolean;
	freeHours: number;
	freeValue: number;
	pendingFeedback: Array<{ id: string; title: string; company: string }>;
	belowTarget: Array<{ id: string; title: string; company: string; rate: number }>;
	rateHistory: number[];
}

/** GET /api/me/state の応答 */
export interface StateDTO {
	user: UserDTO;
	projects: ProjectDTO[];
	deletedProjects: ProjectDTO[];
	free: FreeWorkDTO[];
	dashboard: DashboardDTO;
	pendingApprovals: number;
}
