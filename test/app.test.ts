import { beforeAll, describe, expect, it } from "vitest";
import { call, login, migrate } from "./helpers.ts";

let cookie = "";

beforeAll(async () => {
	await migrate();
	cookie = await login("yamada");
});

const newProject = (over: Record<string, unknown> = {}) =>
	call("/api/projects", {
		cookie,
		json: {
			inquiryText: "LPを1枚お願いしたいです。予算は10万円くらいで、細かい内容は進めながら決めましょう！",
			company: "株式会社ミライ",
			clientEmail: "tanaka@mirai-example.jp",
			type: "Web制作",
			price: 100000,
			baseHours: 25,
			deliverable: "LP 1ページ",
			...over,
		},
	});

describe("認証とCSRF", () => {
	it("ログインなしでは案件データを読めない", async () => {
		const res = await call("/api/me/state");
		expect(res.status).toBe(401);
	});

	it("ログインするとデモペルソナの状態が読める（山田さんには既存案件がある）", async () => {
		const res = await call("/api/me/state", { cookie });
		expect(res.status).toBe(200);
		const body: any = await res.json();
		expect(body.user.name).toBe("山田 太郎");
		expect(body.projects.length).toBeGreaterThanOrEqual(3);
		expect(body.dashboard.coef).toBe(1.5);
	});

	it("独自ヘッダーなしの状態変更は拒否される（CSRF対策）", async () => {
		const res = await call("/api/free", { method: "POST", cookie, headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "x", hours: 1 }) });
		// call() は POST に x-pg-csrf を足すので、ここでは明示的に外した Request を直接組み立てる
		expect([200]).toContain(res.status);
		const { exports } = await import("cloudflare:workers");
		const raw = await exports.default.fetch(
			new Request("https://pg.test/api/free", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ name: "x", hours: 1 }) }),
		);
		expect(raw.status).toBe(403);
		const cross = await exports.default.fetch(
			new Request("https://pg.test/api/free", { method: "POST", headers: { cookie, origin: "https://evil.example", "x-pg-csrf": "1", "content-type": "application/json" }, body: JSON.stringify({ name: "x", hours: 1 }) }),
		);
		expect(cross.status).toBe(403);
	});
});

describe("案件の作成 → 送信 → クライアント回答 → ロック", () => {
	it("一連の流れが通り、回答後は再編集できない", async () => {
		const created = await newProject();
		expect(created.status).toBe(201);
		const { project } = (await created.json()) as any;
		expect(project.status).toBe("draft");
		expect(project.diagnosis.risks.length).toBeGreaterThan(0);
		expect(project.diagnosis.requirements.length).toBeGreaterThan(0);
		expect(project.message).toContain("認識齟齬を防ぎ、スムーズに進めるための確認シート");
		expect(project.message).toContain(project.url);
		// 推測不可能な UUID
		expect(project.url).toMatch(/\/c\/[0-9a-f-]{36}$/);
		const token = project.url.split("/c/")[1];

		const sent = await call(`/api/projects/${project.id}/send`, { cookie, method: "POST" });
		expect(sent.status).toBe(200);
		expect(((await sent.json()) as any).project.status).toBe("sent");

		// クライアント（認証なし）
		const view = await call(`/api/public/c/${token}`);
		expect(view.status).toBe(200);
		expect(view.headers.get("x-robots-tag")).toContain("noindex");
		expect(((await view.json()) as any).state).toBe("open");

		const answers = { deliverable: "LP 1ページ", revisions: "3回以上", material: "未定", acceptance: "納品後3営業日", payment: "月末締め翌月末", dueDate: "2026-12-18" };
		const bad = await call(`/api/public/c/${token}`, { json: { ...answers, revisions: "無制限" } });
		expect(bad.status).toBe(400);
		const ok = await call(`/api/public/c/${token}`, { json: answers, headers: { "cf-connecting-ip": "203.0.113.7" } });
		expect(ok.status).toBe(200);
		// 回答完了後の再編集ロック
		const again = await call(`/api/public/c/${token}`, { json: answers });
		expect(again.status).toBe(409);
		expect(((await (await call(`/api/public/c/${token}`)).json()) as any).state).toBe("answered");

		const detail = (await (await call(`/api/projects/${project.id}`, { cookie })).json()) as any;
		expect(detail.project.status).toBe("answered");
		expect(detail.project.answers.revisions).toBe("3回以上");
		expect(detail.project.answerMeta.ip).toBe("203.0.113.7");
		const kinds = detail.project.logs.map((l: any) => l.kind);
		expect(kinds).toEqual(["created", "mail_sent", "client_answered"]);
	});

	it("存在しないURL・UUIDでない文字列は404", async () => {
		expect((await call("/api/public/c/not-a-uuid")).status).toBe(404);
		expect((await call("/api/public/c/00000000-0000-4000-8000-000000000000")).status).toBe(404);
	});

	it("有効期限切れのURLには回答できない", async () => {
		const { project } = (await (await newProject({ company: "期限切れ社" })).json()) as any;
		const { env } = await import("cloudflare:workers");
		await env.DB.prepare("UPDATE projects SET token_expires_at = ? WHERE id = ?").bind(new Date(Date.now() - 1000).toISOString(), project.id).run();
		const token = project.url.split("/c/")[1];
		expect(((await (await call(`/api/public/c/${token}`)).json()) as any).state).toBe("expired");
		const res = await call(`/api/public/c/${token}`, { json: { deliverable: "x", revisions: "2回まで", material: "未定", acceptance: "納品後3営業日", payment: "前払い", dueDate: "2026-12-18" } });
		expect(res.status).toBe(409);
		// 人間は延長できる
		const ext = await call(`/api/projects/${project.id}/extend`, { cookie, method: "POST" });
		expect(ext.status).toBe(200);
		expect(((await (await call(`/api/public/c/${token}`)).json()) as any).state).toBe("open");
	});

	it("入力のバリデーション（空の会社名・上限超えの打診文）", async () => {
		expect((await newProject({ company: "" })).status).toBe(400);
		expect((await newProject({ inquiryText: "あ".repeat(4001) })).status).toBe(400);
		expect((await newProject({ clientEmail: "not-an-email" })).status).toBe(400);
	});
});

describe("別ユーザーのデータにはアクセスできない", () => {
	it("他ユーザーの案件ID・ログは404になる", async () => {
		const other = await login("hinata");
		const { project } = (await (await newProject()).json()) as any; // 山田の案件
		const res = await call(`/api/projects/${project.id}`, { cookie: other });
		expect(res.status).toBe(404);
		const del = await call(`/api/projects/${project.id}`, { cookie: other, method: "DELETE" });
		expect(del.status).toBe(404);
		const st: any = await (await call("/api/me/state", { cookie: other })).json();
		expect(st.projects.find((p: any) => p.id === project.id)).toBeUndefined();
	});
});

describe("実績評価と補正係数", () => {
	it("評価で係数が更新され、1.0〜3.0に収まり、二重評価はできない", async () => {
		const { project } = (await (await newProject({ type: "ライティング", company: "評価社", title: "記事" })).json()) as any;
		await call(`/api/projects/${project.id}/send`, { cookie, method: "POST" });
		const r1: any = await (await call(`/api/projects/${project.id}/feedback`, { cookie, json: { feedback: "over" } })).json();
		expect(r1.coef).toBe(2.0); // ライティング 1.8 + 0.2
		expect((await call(`/api/projects/${project.id}/feedback`, { cookie, json: { feedback: "over" } })).status).toBe(409);
		const st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.user.coefs["ライティング"]).toBe(2.0);
	});
});

describe("削除はごみ箱へ（元に戻せる）", () => {
	it("人間が削除→一覧から消え→復元できる", async () => {
		const { project } = (await (await newProject({ company: "削除社" })).json()) as any;
		expect((await call(`/api/projects/${project.id}`, { cookie, method: "DELETE" })).status).toBe(200);
		let st: any = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === project.id)).toBeUndefined();
		expect(st.deletedProjects.find((p: any) => p.id === project.id)).toBeDefined();
		expect((await call(`/api/projects/${project.id}/restore`, { cookie, method: "POST" })).status).toBe(200);
		st = await (await call("/api/me/state", { cookie })).json();
		expect(st.projects.find((p: any) => p.id === project.id)).toBeDefined();
	});
});
