import { env, exports } from "cloudflare:workers";
import schema from "../migrations/0001_init.sql?raw";

let migrated = false;

/** マイグレーションSQLをテスト用 D1 に流す（コメントを除いて ; で分割） */
export async function migrate(): Promise<void> {
	if (migrated) return;
	const statements = schema
		.split("\n")
		.filter((l) => !l.trim().startsWith("--"))
		.join("\n")
		.split(";")
		.map((s) => s.replace(/--.*$/gm, "").trim())
		.filter(Boolean);
	await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
	migrated = true;
}

const ORIGIN = "https://pg.test";

export async function call(path: string, init: RequestInit & { cookie?: string; json?: unknown; bearer?: string } = {}) {
	const headers = new Headers(init.headers);
	if (init.cookie) headers.set("cookie", init.cookie);
	if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
	const method = init.method ?? (init.json !== undefined ? "POST" : "GET");
	if (method !== "GET") headers.set("x-pg-csrf", "1");
	let body: BodyInit | undefined = init.body ?? undefined;
	if (init.json !== undefined) {
		headers.set("content-type", "application/json");
		body = JSON.stringify(init.json);
	}
	return exports.default.fetch(new Request(ORIGIN + path, { ...init, method, headers, body }));
}

export async function login(userId = "yamada"): Promise<string> {
	await migrate();
	await call("/api/auth/personas");
	const res = await call("/api/auth/login", { json: { userId } });
	if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`);
	const setCookie = res.headers.get("set-cookie") ?? "";
	return setCookie.split(";")[0] ?? "";
}

let rpcId = 1;
/** MCP の JSON-RPC を Bearer トークンで呼ぶ（ステートレス・JSON 応答） */
export async function mcp(token: string | undefined, method: string, params: unknown = {}) {
	const res = await call("/mcp", {
		method: "POST",
		bearer: token,
		headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
	});
	const text = await res.text();
	let body: any = null;
	try {
		body = JSON.parse(text);
	} catch {
		body = text;
	}
	return { status: res.status, body };
}

export async function callTool(token: string, name: string, args: unknown = {}) {
	const r = await mcp(token, "tools/call", { name, arguments: args });
	const result = r.body?.result;
	const text: string = result?.content?.[0]?.text ?? "";
	return { status: r.status, isError: Boolean(result?.isError), text, raw: r.body };
}
