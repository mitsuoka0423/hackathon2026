// リンクのプレビューカード用に、ページごとにタイトル・説明を差し替えた index.html を返す。
// Muse などのチャットは、URL をカード（タイトル＋ドメイン）で見せる。タイトルが全ページ同じだと、
// 条件確認シートのリンクと承認画面のリンクが見分けられない。
// 個別の情報（ID・金額・会社名）は載せない。プレビューはログインなしで取得されるため。

export interface PageMeta {
	title: string;
	description: string;
}

export const APPROVAL_PAGE: PageMeta = {
	title: "承認画面を開く｜プロミス・ガード",
	description: "Muse からの承認依頼を確認します。承認または却下するまで、何も実行されません。承認にはログインが必要です。",
};

export const CLIENT_FORM_PAGE: PageMeta = {
	title: "条件確認シート｜プロミス・ガード",
	description: "認識齟齬を防ぎ、スムーズに進めるための確認シートです（所要約2分・登録不要）。事前確認メモであり、法的効力を持つ契約書ではありません。",
};

/** assets から index.html を取り、title / description / OGP を書き換えて返す */
export async function renderShell(assets: Fetcher, requestUrl: string, meta: PageMeta): Promise<Response> {
	const url = new URL(requestUrl);
	const res = await assets.fetch(new Request(new URL("/", url).toString()));
	if (!res.ok) return new Response("Not found", { status: 404 });

	const setContent = (value: string) => ({
		element(el: Element) {
			el.setAttribute("content", value);
		},
	});
	const html = new HTMLRewriter()
		.on("title", {
			element(el) {
				el.setInnerContent(meta.title);
			},
		})
		.on('meta[name="description"]', setContent(meta.description))
		.on('meta[property="og:title"]', setContent(meta.title))
		.on('meta[property="og:description"]', setContent(meta.description))
		.on("head", {
			element(el) {
				el.append(`<meta property="og:image" content="${url.origin}/og.png" />`, { html: true });
			},
		})
		.transform(res);

	const headers = new Headers(html.headers);
	headers.set("content-type", "text/html; charset=utf-8");
	headers.set("x-robots-tag", "noindex, nofollow");
	headers.set("x-content-type-options", "nosniff");
	headers.set("referrer-policy", "no-referrer");
	headers.set("x-frame-options", "DENY");
	headers.set("cache-control", "no-cache");
	headers.delete("content-length");
	return new Response(html.body, { status: 200, headers });
}
