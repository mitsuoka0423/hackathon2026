import { beforeAll, describe, expect, it } from "vitest";
import { call, callTool, login, mcp, migrate } from "./helpers.ts";

let cookie = "";
let token = "";

const setGrant = (capability: string, mode: string, ttlMinutes = 0) =>
	call(`/api/muse/grants/${capability}`, { cookie, method: "PUT", json: { mode, ttlMinutes } });

beforeAll(async () => {
	await migrate();
	cookie = await login("yamada");
	const issued = await call("/api/muse/tokens", { cookie, json: { name: "テスト用Muse" } });
	expect(issued.status).toBe(201);
	token = ((await issued.json()) as any).token;
});

describe("人間とMuseの認証は別系統", () => {
	it("トークンなし・不正なトークンのMCPは401", async () => {
		expect((await mcp(undefined, "tools/list")).status).toBe(401);
		expect((await mcp("pgm_deadbeef", "tools/list")).status).toBe(401);
	});

	it("人間のCookieではMCPに入れない", async () => {
		const res = await call("/mcp", { method: "POST", cookie, headers: { accept: "application/json, text/event-stream", "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
		expect(res.status).toBe(401);
	});

	it("Museのトークンでは人間用APIや権限管理APIに入れない（権限を自分で変えられない）", async () => {
		const res = await call("/api/me/state", { bearer: token });
		expect(res.status).toBe(401);
		const grant = await call("/api/muse/grants/delete.project", { method: "PUT", bearer: token, json: { mode: "ask" } });
		expect(grant.status).toBe(401);
		const approve = await call("/api/muse/approvals/00000000-0000-4000-8000-000000000000/approve", { method: "POST", bearer: token });
		expect(approve.status).toBe(401);
	});

	it("トークン本体はDBに保存されない（ハッシュのみ）", async () => {
		const { env } = await import("cloudflare:workers");
		const { results } = await env.DB.prepare("SELECT token_hash, prefix FROM muse_tokens").all<{ token_hash: string; prefix: string }>();
		for (const r of results) {
			expect(token.startsWith(r.prefix)).toBe(true);
			expect(r.token_hash).not.toContain(token);
			expect(r.token_hash).toMatch(/^[0-9a-f]{64}$/);
		}
	});
});

describe("MCP", () => {
	it("initialize と tools/list が通り、全ツールが並ぶ", async () => {
		const init = await mcp(token, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } });
		expect(init.status).toBe(200);
		expect(init.body.result.serverInfo.name).toBe("promise-guard");
		expect(init.body.result.instructions).toContain("承認");
		const list = await mcp(token, "tools/list");
		const names = list.body.result.tools.map((t: any) => t.name);
		for (const n of ["list_projects", "get_project", "create_project", "send_confirmation_mail", "delete_project", "get_my_permissions", "get_approval_status", "simulate_hourly_rate"]) {
			expect(names).toContain(n);
		}
		const del = list.body.result.tools.find((t: any) => t.name === "delete_project");
		expect(del.annotations.destructiveHint).toBe(true);
		const lp = list.body.result.tools.find((t: any) => t.name === "list_projects");
		expect(lp.annotations.readOnlyHint).toBe(true);
	});

	it("既定の権限: 読み取り・シミュレーション・案件作成は通り、危険な操作はoff", async () => {
		const perms = await callTool(token, "get_my_permissions");
		const body = JSON.parse(perms.text);
		const mode = (id: string) => body.capabilities.find((c: any) => c.capability === id).mode;
		expect(mode("read.projects")).toBe("allow");
		expect(mode("delete.project")).toBe("off");
		expect(mode("send.mail")).toBe("off");
		expect(mode("update.coef")).toBe("off");

		const list = await callTool(token, "list_projects");
		expect(list.isError).toBe(false);
		expect(JSON.parse(list.text).length).toBeGreaterThanOrEqual(3);

		const sim = await callTool(token, "simulate_hourly_rate", { price: 100000, hours: 25, revisions: 4, material_undecided: true });
		expect(JSON.parse(sim.text).effective_hourly_rate).toBe(1481);
	});

	it("MCP経由でも他ユーザーの案件は見えない（別ユーザーのトークンで確認）", async () => {
		const otherCookie = await login("hinata");
		const t2 = ((await (await call("/api/muse/tokens", { cookie: otherCookie, json: {} })).json()) as any).token;
		const list = await callTool(t2, "list_projects");
		expect(JSON.parse(list.text)).toEqual([]);
	});

	it("存在しない案件IDはエラー（落ちない）", async () => {
		const r = await callTool(token, "get_project", { project_id: "00000000-0000-4000-8000-000000000000" });
		expect(r.isError).toBe(true);
		expect(r.text).toContain("見つかりません");
	});
});

describe("危険な操作はoff→ask→人間が承認したときだけ実行", () => {
	let projectId = "";

	beforeAll(async () => {
		const created = await callTool(token, "create_project", {
			inquiry_text: "ロゴを作ってほしいです。予算は5万円くらいで、いい感じでお願いします。",
			company: "削除テスト株式会社",
			client_email: "x@example.jp",
			project_type: "デザイン",
			price: 50000,
			base_hours: 8,
		});
		expect(created.isError).toBe(false);
		projectId = JSON.parse(created.text).project_id;
		expect(JSON.parse(created.text).client_form_url).toMatch(/\/c\/[0-9a-f-]{36}$/);
	});

	it("Museが作った案件には created_by=muse と、合意ログに actor=muse が残る", async () => {
		const d: any = await (await call(`/api/projects/${projectId}`, { cookie })).json();
		expect(d.project.createdBy).toBe("muse");
		expect(d.project.logs[0].actor).toBe("muse");
		expect(d.project.status).toBe("draft"); // クライアントには何も送られていない
	});

	it("off のままだと削除は拒否され、案件は残り、拒否は監査ログに残る", async () => {
		const r = await callTool(token, "delete_project", { project_id: projectId });
		expect(r.isError).toBe(true);
		expect(r.text).toContain("許可されていません");
		expect(r.text).toContain("Muse連携");
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === projectId)).toBeDefined();
		const muse: any = await (await call("/api/muse", { cookie })).json();
		expect(muse.audit.some((a: any) => a.tool === "delete_project" && a.outcome === "denied")).toBe(true);
	});

	it("危険な操作に allow は設定できない（ask か off のみ）", async () => {
		const res = await setGrant("delete.project", "allow");
		expect(res.status).toBe(400);
	});

	it("ask にしても即実行されず承認待ちになる → 却下すると何も起きない", async () => {
		expect((await setGrant("delete.project", "ask")).status).toBe(200);
		const r = await callTool(token, "delete_project", { project_id: projectId });
		expect(r.isError).toBe(false);
		const pending = JSON.parse(r.text);
		expect(pending.status).toBe("pending_approval");
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === projectId)).toBeDefined();
		expect(st.pendingApprovals).toBeGreaterThanOrEqual(1);

		const status1 = JSON.parse((await callTool(token, "get_approval_status", { approval_id: pending.approval_id })).text);
		expect(status1.status).toBe("pending");

		const rej = await call(`/api/muse/approvals/${pending.approval_id}/reject`, { cookie, method: "POST" });
		expect(rej.status).toBe(200);
		const status2 = JSON.parse((await callTool(token, "get_approval_status", { approval_id: pending.approval_id })).text);
		expect(status2.status).toBe("rejected");
		const st2: any = await (await call("/api/me/state", { cookie })).json();
		expect(st2.projects.find((p: any) => p.id === projectId)).toBeDefined();
		// 却下済みを承認することはできない
		expect((await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie, method: "POST" })).status).toBe(409);
	});

	it("承認すると保存済みの引数で一度だけ実行され、ごみ箱から戻せる", async () => {
		const r = await callTool(token, "delete_project", { project_id: projectId });
		const pending = JSON.parse(r.text);
		const ok = await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie, method: "POST" });
		expect(ok.status).toBe(200);
		expect(((await ok.json()) as any).approval.status).toBe("approved");
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === projectId)).toBeUndefined();
		expect(st.deletedProjects.find((p: any) => p.id === projectId)).toBeDefined(); // 物理削除ではない
		// 二重承認では二重実行されない
		expect((await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie, method: "POST" })).status).toBe(409);
		expect((await call(`/api/projects/${projectId}/restore`, { cookie, method: "POST" })).status).toBe(200);
	});

	it("同じ依頼を繰り返しても承認待ちは1件にまとまる", async () => {
		const a = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		const b = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		expect(b.approval_id).toBe(a.approval_id);
		await call(`/api/muse/approvals/${a.approval_id}/reject`, { cookie, method: "POST" });
	});

	it("他ユーザーの承認依頼は承認できない", async () => {
		const r = await callTool(token, "delete_project", { project_id: projectId });
		const pending = JSON.parse(r.text);
		const otherCookie = await login("hinata");
		expect((await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie: otherCookie, method: "POST" })).status).toBe(404);
		await call(`/api/muse/approvals/${pending.approval_id}/reject`, { cookie, method: "POST" });
	});

	it("メール送信もask→承認で初めて送信状態になる", async () => {
		expect((await setGrant("send.mail", "ask")).status).toBe(200);
		const r = await callTool(token, "send_confirmation_mail", { project_id: projectId });
		const pending = JSON.parse(r.text);
		expect(pending.status).toBe("pending_approval");
		expect(((await (await call(`/api/projects/${projectId}`, { cookie })).json()) as any).project.status).toBe("draft");
		await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie, method: "POST" });
		expect(((await (await call(`/api/projects/${projectId}`, { cookie })).json()) as any).project.status).toBe("sent");
	});
});

describe("一時停止・期限・失効", () => {
	it("一時停止中は読み取りも含めすべて拒否され、再開で戻る", async () => {
		expect((await call("/api/muse/pause", { cookie, method: "PUT", json: { paused: true } })).status).toBe(200);
		const r = await callTool(token, "list_projects");
		expect(r.isError).toBe(true);
		expect(r.text).toContain("一時停止");
		expect((await call("/api/muse/pause", { cookie, method: "PUT", json: { paused: false } })).status).toBe(200);
		expect((await callTool(token, "list_projects")).isError).toBe(false);
	});

	it("期限つき許可は期限が切れるとoffに戻る", async () => {
		expect((await setGrant("write.memo", "allow", 60)).status).toBe(200);
		const { env } = await import("cloudflare:workers");
		const list: any = await (await call("/api/projects/../me/state", { cookie })).json().catch(() => null);
		void list;
		const st: any = await (await call("/api/me/state", { cookie })).json();
		const pid = st.projects[0].id;
		const ok = await callTool(token, "add_agreement_memo", { project_id: pid, memo: "初稿は金曜まで" });
		expect(ok.isError).toBe(false);
		await env.DB.prepare("UPDATE muse_grants SET expires_at = ? WHERE capability = 'write.memo'").bind(new Date(Date.now() - 1000).toISOString()).run();
		const expired = await callTool(token, "add_agreement_memo", { project_id: pid, memo: "もう一度" });
		expect(expired.isError).toBe(true);
		expect(expired.text).toContain("期限切れ");
		await setGrant("write.memo", "allow", 0);
	});

	it("トークンを失効するとMCPに入れなくなる", async () => {
		const issued: any = await (await call("/api/muse/tokens", { cookie, json: { name: "失効テスト" } })).json();
		expect((await callTool(issued.token, "get_my_permissions")).isError).toBe(false);
		expect((await call(`/api/muse/tokens/${issued.tokenInfo.id}`, { cookie, method: "DELETE" })).status).toBe(200);
		expect((await mcp(issued.token, "tools/list")).status).toBe(401);
	});
});
