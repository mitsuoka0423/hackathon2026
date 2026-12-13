import { beforeAll, describe, expect, it } from "vitest";
import { call, callTool, login, mcp, migrate } from "./helpers.ts";

const SEED_TITLES = ["LP制作", "コーポレートサイト改修", "ロゴデザイン"];

let yamada = "";
let hinata = "";

const state = async (cookie: string): Promise<any> => (await call("/api/me/state", { cookie })).json();
const reset = (cookie: string, body: unknown) => call("/api/demo/reset", { cookie, json: body });

beforeAll(async () => {
	await migrate();
	yamada = await login("yamada");
	hinata = await login("hinata");
});

describe("初期データは調整.html の内容", () => {
	it("山田さん: 案件 A社/B社/C社、実績評価待ち B社、目標割れ A社、係数は標準値", async () => {
		const st = await state(yamada);
		expect(st.projects.map((p: any) => p.title).sort()).toEqual([...SEED_TITLES].sort());
		const byTitle = Object.fromEntries(st.projects.map((p: any) => [p.title, p]));
		expect(byTitle["LP制作"].company).toBe("A社");
		expect(byTitle["コーポレートサイト改修"].price).toBe(420000);
		expect(byTitle["コーポレートサイト改修"].status).toBe("answered");
		expect(byTitle["ロゴデザイン"].price).toBe(60000);
		expect(byTitle["ロゴデザイン"].status).toBe("sent");
		expect(st.dashboard.pendingFeedback.map((p: any) => p.title)).toEqual(["コーポレートサイト改修"]);
		expect(st.dashboard.belowTarget.map((p: any) => p.title)).toEqual(["LP制作"]);
		expect(st.dashboard.latestRate).toBe(1820);
		expect(st.dashboard.rateHistory).toEqual([700, 890, 580, 1210, 1400, 1820]);
		expect(st.dashboard.activeCount).toBe(3);
		expect(st.user.coefs["Web制作"]).toBe(1.5);
	});

	it("他のペルソナは無料対応の記録を持つ（ひなた12h）", async () => {
		const st = await state(hinata);
		expect(st.projects).toEqual([]);
		expect(st.free.map((f: any) => [f.name, f.hours])).toEqual([["テスト記事（3本）", 12]]);
		expect(st.user.sample.requirements.length).toBe(3);
	});

	it("AI が使えないとき、入力例の打診文なら調整.html の確認事項が出る", async () => {
		const sample = (await state(hinata)).user.sample;
		const res = await call("/api/projects", {
			cookie: hinata,
			json: { inquiryText: sample.text, company: sample.company, clientEmail: sample.email, type: sample.type, price: sample.price, baseHours: sample.hours },
		});
		const { project } = (await res.json()) as any;
		expect(project.diagnosis.source).toBe("template");
		expect(project.diagnosis.requirements.map((r: any) => r.phrase)).toEqual(["「まずは実績作りと思って」", "「リサーチは各自で」", "「気軽にどうぞ」"]);
		// 後始末（次のテストの前提を揃える）
		await call(`/api/projects/${project.id}`, { cookie: hinata, method: "DELETE" });
	});
});

describe("初期状態に戻す", () => {
	it("テストで増やした案件・無料対応・評価・係数が、初期状態に戻る", async () => {
		// いろいろ変える
		const created = await call("/api/projects", { cookie: yamada, json: { inquiryText: "テスト", company: "テスト社", clientEmail: "t@example.jp", type: "ライティング", price: 5000, baseHours: 5 } });
		const pid = ((await created.json()) as any).project.id;
		await call(`/api/projects/${pid}/send`, { cookie: yamada, method: "POST" });
		await call(`/api/projects/${pid}/feedback`, { cookie: yamada, json: { feedback: "over" } });
		const before = await state(yamada);
		const b = before.projects.find((p: any) => p.title === "コーポレートサイト改修");
		await call(`/api/projects/${b.id}/feedback`, { cookie: yamada, json: { feedback: "over" } });
		await call("/api/free", { cookie: yamada, json: { name: "余計な記録", hours: 3 } });
		const changed = await state(yamada);
		expect(changed.projects.length).toBe(4);
		expect(changed.user.coefs["Web制作"]).toBe(1.7);
		expect(changed.free.length).toBe(1);
		expect(changed.dashboard.pendingFeedback).toEqual([]);

		const res = await reset(yamada, { scope: "me" });
		expect(res.status).toBe(200);

		const after = await state(yamada);
		expect(after.projects.map((p: any) => p.title).sort()).toEqual([...SEED_TITLES].sort());
		expect(after.deletedProjects).toEqual([]);
		expect(after.free).toEqual([]);
		expect(after.user.coefs["Web制作"]).toBe(1.5);
		expect(after.user.coefs["ライティング"]).toBe(1.8);
		expect(after.dashboard.pendingFeedback.map((p: any) => p.title)).toEqual(["コーポレートサイト改修"]);
		expect(after.dashboard.coefLearned).toBe(false);
	});

	it("何度やっても同じ（重複しない）。ログインは維持される", async () => {
		await reset(yamada, { scope: "me" });
		await reset(yamada, { scope: "me" });
		const st = await state(yamada);
		expect(st.projects.length).toBe(3);
		const { env } = await import("cloudflare:workers");
		const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>();
		expect(n?.n).toBe(4);
		const logs = await env.DB.prepare("SELECT COUNT(*) AS n FROM project_logs l JOIN projects p ON p.id = l.project_id WHERE p.user_id = 'yamada'").first<{ n: number }>();
		expect(logs?.n).toBe(8); // A: 3 / B: 3 / C: 2
	});

	it("scope=me は他のペルソナに触れない。scope=all は全員を戻す", async () => {
		await call("/api/free", { cookie: hinata, json: { name: "ひなたの追加", hours: 1 } });
		await reset(yamada, { scope: "me" });
		expect((await state(hinata)).free.length).toBe(2);
		await reset(yamada, { scope: "all" });
		const st = await state(hinata);
		expect(st.free.map((f: any) => f.name)).toEqual(["テスト記事（3本）"]);
	});
});

describe("Muse の接続設定の扱い", () => {
	let token = "";

	beforeAll(async () => {
		token = ((await (await call("/api/muse/tokens", { cookie: yamada, json: { name: "リセットテスト" } })).json()) as any).token;
	});

	it("既定では Muse の接続（トークン・権限）を残し、承認待ちだけ取り消す", async () => {
		await call("/api/muse/grants/delete.project", { cookie: yamada, method: "PUT", json: { mode: "ask", ttlMinutes: 0 } });
		const st = await state(yamada);
		const target = st.projects[0].id;
		const pending = JSON.parse((await callTool(token, "delete_project", { project_id: target })).text);
		expect(pending.status).toBe("pending_approval");

		await reset(yamada, { scope: "me", includeMuse: false });

		// トークンはそのまま使える。権限も残る
		const perms = JSON.parse((await callTool(token, "get_my_permissions")).text);
		expect(perms.capabilities.find((c: any) => c.capability === "delete.project").mode).toBe("ask");
		// 消えた案件を指す承認待ちは取り消され、承認できない
		const status = JSON.parse((await callTool(token, "get_approval_status", { approval_id: pending.approval_id })).text);
		expect(status.status).toBe("rejected");
		expect((await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie: yamada, method: "POST" })).status).toBe(409);
	});

	it("includeMuse=true なら、トークン・権限・履歴も初期化され、Muse は接続できなくなる", async () => {
		await reset(yamada, { scope: "me", includeMuse: true });
		expect((await mcp(token, "tools/list")).status).toBe(401);
		const muse: any = await (await call("/api/muse", { cookie: yamada })).json();
		expect(muse.tokens).toEqual([]);
		expect(muse.audit).toEqual([]);
		expect(muse.grants.find((g: any) => g.capability === "delete.project").mode).toBe("off");
	});
});

describe("初期化は人間だけ", () => {
	it("Muse のトークンでは呼べない", async () => {
		const token = ((await (await call("/api/muse/tokens", { cookie: yamada, json: {} })).json()) as any).token;
		expect((await call("/api/demo/reset", { bearer: token, json: { scope: "all", includeMuse: true } })).status).toBe(401);
	});

	it("MCP のツールには初期化が存在しない", async () => {
		const token = ((await (await call("/api/muse/tokens", { cookie: yamada, json: {} })).json()) as any).token;
		const names = (await mcp(token, "tools/list")).body.result.tools.map((t: any) => t.name);
		expect(names.filter((n: string) => /reset|seed|init/i.test(n))).toEqual([]);
	});

	it("ログインなし・CSRFヘッダーなしは拒否", async () => {
		expect((await call("/api/demo/reset", { json: { scope: "all" } })).status).toBe(401);
		const { exports } = await import("cloudflare:workers");
		const raw = await exports.default.fetch(new Request("https://pg.test/api/demo/reset", { method: "POST", headers: { cookie: yamada, "content-type": "application/json" }, body: "{}" }));
		expect(raw.status).toBe(403);
	});

	it("不正な scope は400", async () => {
		expect((await reset(yamada, { scope: "everything" })).status).toBe(400);
	});
});
