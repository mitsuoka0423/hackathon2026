import { beforeAll, describe, expect, it } from "vitest";
import { call, callTool, login, mcp, migrate } from "./helpers.ts";

let cookie = "";
let token = "";
let projectId = "";

beforeAll(async () => {
	await migrate();
	cookie = await login("yamada");
	token = ((await (await call("/api/muse/tokens", { cookie, json: { name: "直リンクテスト" } })).json()) as any).token;
	await call("/api/muse/grants/delete.project", { cookie, method: "PUT", json: { mode: "ask", ttlMinutes: 0 } });
	const st: any = await (await call("/api/me/state", { cookie })).json();
	projectId = st.projects[0].id;
});

describe("承認画面への直リンク", () => {
	it("承認待ちの応答に、承認画面のリンク（承認ID入り）が付く", async () => {
		const r = await callTool(token, "delete_project", { project_id: projectId });
		const body = JSON.parse(r.text);
		expect(body.status).toBe("pending_approval");
		expect(body.approval_url).toBe(`https://pg.test/approvals/${body.approval_id}`);
		expect(body.message).toContain(`[承認画面を開く](${body.approval_url})`);
	});

	it("同じ依頼を繰り返しても、同じリンクが返る", async () => {
		const a = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		const b = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		expect(b.approval_url).toBe(a.approval_url);
	});

	it("本人は詳細（要約・実行される引数）を読める。読むだけでは実行されない", async () => {
		const pending = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		const res = await call(`/api/muse/approvals/${pending.approval_id}`, { cookie });
		expect(res.status).toBe(200);
		const d: any = await res.json();
		expect(d.approval.status).toBe("pending");
		expect(d.approval.summary).toContain("ごみ箱");
		expect(d.args).toEqual({ project_id: projectId });
		// 何度読んでも、案件は消えず、承認待ちのまま（GET では何も実行しない）
		await call(`/api/muse/approvals/${pending.approval_id}`, { cookie });
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === projectId)).toBeDefined();
		expect(((await (await call(`/api/muse/approvals/${pending.approval_id}`, { cookie })).json()) as any).approval.status).toBe("pending");
	});

	it("他のユーザー・未ログイン・Muse のトークンでは読めない（承認画面はログインした本人だけ）", async () => {
		const pending = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		const other = await login("hinata");
		expect((await call(`/api/muse/approvals/${pending.approval_id}`, { cookie: other })).status).toBe(404);
		expect((await call(`/api/muse/approvals/${pending.approval_id}`)).status).toBe(401);
		expect((await call(`/api/muse/approvals/${pending.approval_id}`, { bearer: token })).status).toBe(401);
	});

	it("リンクを開いただけでは承認されない。承認は POST（CSRF ヘッダー付き）だけ", async () => {
		const pending = JSON.parse((await callTool(token, "delete_project", { project_id: projectId })).text);
		const { exports } = await import("cloudflare:workers");
		// GET で /approve を叩いても何も起きない
		const get = await exports.default.fetch(new Request(`https://pg.test/api/muse/approvals/${pending.approval_id}/approve`, { method: "GET", headers: { cookie } }));
		expect(get.status).toBe(404);
		const noCsrf = await exports.default.fetch(new Request(`https://pg.test/api/muse/approvals/${pending.approval_id}/approve`, { method: "POST", headers: { cookie } }));
		expect(noCsrf.status).toBe(403);
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === projectId)).toBeDefined();
		// 画面のボタン（POST）で承認すると実行される
		expect((await call(`/api/muse/approvals/${pending.approval_id}/approve`, { cookie, method: "POST" })).status).toBe(200);
		const after: any = await (await call("/api/me/state", { cookie })).json();
		expect(after.projects.find((p: any) => p.id === projectId)).toBeUndefined();
		const d: any = await (await call(`/api/muse/approvals/${pending.approval_id}`, { cookie })).json();
		expect(d.approval.status).toBe("approved");
		expect(d.approval.result).toContain("ごみ箱");
	});
});

describe("接続時の initialize を操作履歴に残す", () => {
	it("clientInfo と capabilities（extensions を含む）が履歴に出る", async () => {
		await mcp(token, "initialize", {
			protocolVersion: "2025-11-25",
			capabilities: { elicitation: {}, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
			clientInfo: { name: "muse-test-client", version: "9.9" },
		});
		const muse: any = await (await call("/api/muse", { cookie })).json();
		const entry = muse.audit.find((a: any) => a.tool === "initialize");
		expect(entry).toBeDefined();
		expect(entry.detail).toContain("muse-test-client 9.9");
		expect(entry.detail).toContain("elicitation");
		expect(entry.detail).toContain("io.modelcontextprotocol/ui");
	});
});
