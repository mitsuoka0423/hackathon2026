import { describe, expect, it } from "vitest";
import { calcRate, clampCoef, judge, templateDiagnosis } from "../src/shared/domain.ts";
import { CAPABILITIES, effectiveGrant } from "../src/shared/muse.ts";

describe("実質時給の計算", () => {
	it("調整.html の初期値（見積10万円・25時間・係数1.5・修正4回・素材未定）で約1,481円になる", () => {
		const r = calcRate({ price: 100000, hours: 25, revisions: 4, materialUndecided: true, coef: 1.5 });
		expect(r.side).toBeCloseTo(37.5);
		expect(r.buffer).toBeCloseTo(5);
		expect(r.total).toBeCloseTo(67.5);
		expect(Math.round(r.rate)).toBe(1481);
	});

	it("修正2回・素材確定なら追加バッファは0", () => {
		const r = calcRate({ price: 100000, hours: 20, revisions: 2, materialUndecided: false, coef: 1.5 });
		expect(r.buffer).toBe(0);
		expect(r.total).toBe(50);
	});
});

describe("受注判断", () => {
	const ctx = { company: "株式会社ミライ", userName: "山田 太郎", type: "Web制作" };
	const base = { hours: 25, revisions: 4, materialUndecided: true, coef: 1.5 };

	it("報酬0円は無料対応として判定する", () => {
		expect(judge({ ...base, price: 0 }, 2000, ctx).level).toBe("free");
	});
	it("目標以上ならOK（交渉文面なし）", () => {
		const v = judge({ ...base, price: 200000 }, 2000, ctx);
		expect(v.level).toBe("ok");
		expect(v.negText).toBe("");
	});
	it("目標の7割以上かつ最低賃金水準以上なら条件調整", () => {
		expect(judge({ ...base, price: 100000 }, 2000, ctx).level).toBe("cond");
	});
	it("目標の7割未満なら断る／大幅変更", () => {
		const v = judge({ ...base, price: 40000 }, 2000, ctx);
		expect(v.level).toBe("ng");
		expect(v.negText).toContain("見送り");
	});
	it("提案金額は目標時給×(本体+周辺)を500円単位で切り上げる", () => {
		expect(judge({ ...base, price: 100000 }, 2000, ctx).requiredPrice).toBe(125000);
	});
});

describe("補正係数のガード", () => {
	it("下限1.0〜上限3.0に収まる", () => {
		expect(clampCoef(0.4)).toBe(1);
		expect(clampCoef(3.7)).toBe(3);
		expect(clampCoef(1.55)).toBe(1.55);
	});
});

describe("診断テンプレート", () => {
	it("曖昧な言い回しから確認事項を拾う", () => {
		const d = templateDiagnosis("Web制作", "細かい内容は進めながら決めましょう！予算は10万円くらいで、いい感じで", 100000);
		expect(d.source).toBe("template");
		expect(d.requirements.map((r) => r.phrase).join()).toContain("進めながら");
	});
	it("報酬0円の依頼には有償化の注意が付く", () => {
		expect(templateDiagnosis("動画編集", "まずは無料で", 0).risks.some((r) => r.includes("0円"))).toBe(true);
	});
});

describe("Muse の権限モード", () => {
	const cap = (id: string) => CAPABILITIES.find((c) => c.id === id)!;

	it("行が無ければ既定値。危険な操作は既定でoff", () => {
		expect(effectiveGrant(cap("read.projects"), undefined, Date.now()).effectiveMode).toBe("allow");
		expect(effectiveGrant(cap("delete.project"), undefined, Date.now()).effectiveMode).toBe("off");
	});
	it("危険な操作に allow が紛れ込んでも既定値(off)に戻す", () => {
		const g = effectiveGrant(cap("delete.project"), { mode: "allow", expiresAt: null }, Date.now());
		expect(g.mode).toBe("off");
		expect(g.effectiveMode).toBe("off");
	});
	it("期限が切れたらoffになる", () => {
		const past = new Date(Date.now() - 1000).toISOString();
		expect(effectiveGrant(cap("create.project"), { mode: "allow", expiresAt: past }, Date.now()).effectiveMode).toBe("off");
		const future = new Date(Date.now() + 60_000).toISOString();
		expect(effectiveGrant(cap("create.project"), { mode: "allow", expiresAt: future }, Date.now()).effectiveMode).toBe("allow");
	});
});
