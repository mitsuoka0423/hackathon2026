import { Hono } from "hono";
import { api } from "./api.ts";
import { handleMcp } from "./mcp.ts";
import { APPROVAL_PAGE, CLIENT_FORM_PAGE, renderShell } from "./pages.ts";

const app = new Hono<{ Bindings: Env }>();

// 人間（ブラウザ）用 API。Cookie セッションで認証する
app.route("/api", api);

// Muse 用 MCP。人間の Cookie では入れず、発行トークン（Bearer）だけを受け付ける
app.all("/mcp", (c) => handleMcp(c.req.raw, c.env));

// リンクのプレビューカード用に、ページごとにタイトル・説明を変えた HTML を返す（画面本体は同じ SPA）
app.get("/approvals/*", (c) => renderShell(c.env.ASSETS, c.req.url, APPROVAL_PAGE));
app.get("/c/*", (c) => renderShell(c.env.ASSETS, c.req.url, CLIENT_FORM_PAGE));

export default app satisfies ExportedHandler<Env>;
