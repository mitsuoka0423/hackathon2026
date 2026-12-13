import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker/index.ts" with { type: "cf-worker" };

// ローカル開発・テストのときだけ使う D1 の固定 ID。`cf d1 migrations apply <id> --local` が UUID を要求するため。
// 本番（mode が production）では ID を指定せず、`cf deploy` が名前から D1 を自動で用意する。
const LOCAL_D1_ID = "00000000-0000-4000-8000-000000000001";

export default defineConfig(({ mode }) => ({
	worker: {
		name: "promise-guard",
		compatibilityDate: "2026-12-08",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		assets: {
			notFoundHandling: "single-page-application",
			// API と Muse 用 MCP は Worker。/approvals と /c は、リンクのプレビューカード（タイトル・説明）を
			// ページごとに変えるため、Worker が index.html を書き換えて返す。それ以外は静的アセットから返す
			runWorkerFirst: ["/api/*", "/mcp", "/mcp/*", "/approvals/*", "/c/*"],
		},
		env: {
			ASSETS: bindings.assets(),
			DB: bindings.d1(mode === "production" ? { name: "promise-guard" } : { name: "promise-guard", id: LOCAL_D1_ID }),
			// Workers AI はローカルでもリモート接続が必要（dev.remote）。テストでは外して、テンプレートにフォールバックさせる
			AI: mode === "test" ? false : bindings.ai({ dev: { remote: true } }),
			AI_MODEL: bindings.text("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
			// "true" の間だけ、ペルソナ選択ログインとデモデータの初期化を使える。実運用に移すときは "false" にする
			DEMO_MODE: bindings.text("true"),
		},
		observability: { enabled: true },
	},
}));
