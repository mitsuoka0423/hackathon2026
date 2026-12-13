import { describe, expect, it } from "vitest";
import { APPROVAL_PAGE, CLIENT_FORM_PAGE, renderShell } from "../src/worker/pages.ts";

const INDEX = `<!doctype html><html lang="ja"><head><meta charset="utf-8" />
<meta name="robots" content="noindex, nofollow" />
<title>プロミス・ガード</title>
<meta name="description" content="既定の説明" />
<meta property="og:type" content="website" />
<meta property="og:title" content="プロミス・ガード" />
<meta property="og:description" content="既定の説明" />
</head><body><div id="root"></div></body></html>`;

const assets = (html = INDEX, ok = true): Fetcher =>
	({
		fetch: async (req: Request) => {
			// どのパスで取りに来ても、ルート（/）の index.html を要求していること
			expect(new URL(req.url).pathname).toBe("/");
			return ok ? new Response(html, { headers: { "content-type": "text/html" } }) : new Response("nope", { status: 404 });
		},
	}) as unknown as Fetcher;

const ID = "923507e9-5892-4b5d-8aaa-d29fbbb27d24";

describe("リンクのプレビューカード用ページ", () => {
	it("承認画面: タイトル・説明・OGP がページ用に差し替わる", async () => {
		const res = await renderShell(assets(), `https://pg.test/approvals/${ID}`, APPROVAL_PAGE);
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain("<title>承認画面を開く｜プロミス・ガード</title>");
		expect(html).toMatch(/<meta property="og:title" content="承認画面を開く｜プロミス・ガード"\s*\/?>/);
		expect(html).toContain("承認または却下するまで、何も実行されません");
		expect(html).toMatch(/<meta property="og:image" content="https:\/\/pg\.test\/og\.png"/);
		expect(html).not.toContain("既定の説明");
		expect(html).toContain('<div id="root">');
	});

	it("条件確認シート: 承認画面とは別のタイトルになる（カードで見分けられる）", async () => {
		const html = await (await renderShell(assets(), "https://pg.test/c/abc", CLIENT_FORM_PAGE)).text();
		expect(html).toContain("<title>条件確認シート｜プロミス・ガード</title>");
		expect(html).not.toContain("承認画面を開く");
	});

	it("URL の個別情報（承認ID・トークン）は、タイトル・説明・OGP に含めない", async () => {
		const html = await (await renderShell(assets(), `https://pg.test/approvals/${ID}`, APPROVAL_PAGE)).text();
		expect(html).not.toContain(ID);
	});

	it("noindex などのヘッダーが付く", async () => {
		const res = await renderShell(assets(), `https://pg.test/approvals/${ID}`, APPROVAL_PAGE);
		expect(res.headers.get("x-robots-tag")).toContain("noindex");
		expect(res.headers.get("x-frame-options")).toBe("DENY");
		expect(res.headers.get("referrer-policy")).toBe("no-referrer");
		expect(res.headers.get("content-type")).toContain("text/html");
	});

	it("index.html を取れなければ 404（空の画面を返さない）", async () => {
		const res = await renderShell(assets(INDEX, false), `https://pg.test/approvals/${ID}`, APPROVAL_PAGE);
		expect(res.status).toBe(404);
	});
});
