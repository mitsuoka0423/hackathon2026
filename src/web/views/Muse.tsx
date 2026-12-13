import { useCallback, useEffect, useState } from "react";
import { CAPABILITIES, GRANT_TTL_OPTIONS } from "../../shared/muse.ts";
import type { ApprovalDTO, AuditDTO, CapabilityDef, GrantMode, GrantState, MuseStateDTO } from "../../shared/muse.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { copyText, fmtDateTime, Icon, Pill } from "../ui.tsx";

const MODE_LABEL: Record<GrantMode, string> = { off: "使わせない", ask: "承認してから", allow: "そのまま許可" };

const RISK_GROUPS: Array<{ risk: CapabilityDef["risk"]; title: string; note: string }> = [
	{ risk: "read", title: "読むだけ", note: "データを読み取るだけで、何も変更しません。" },
	{ risk: "write", title: "記録を増やす", note: "案件やメモを追加します。Muse が作ったものには「Muse」と表示され、あなたがいつでも消せます。" },
	{ risk: "danger", title: "外部に影響する・元に戻しにくい", note: "ONにしても毎回あなたの承認が必要です（「そのまま許可」は選べません）。" },
];

const OUTCOME: Record<AuditDTO["outcome"], { label: string; kind: "ok" | "wait" | "ng" | "gray" }> = {
	allowed: { label: "実行", kind: "ok" },
	denied: { label: "拒否", kind: "ng" },
	pending: { label: "承認待ち", kind: "wait" },
	error: { label: "エラー", kind: "gray" },
};

const APPROVAL_STATUS: Record<ApprovalDTO["status"], { label: string; kind: "ok" | "wait" | "ng" | "gray" }> = {
	pending: { label: "承認待ち", kind: "wait" },
	approved: { label: "承認して実行", kind: "ok" },
	rejected: { label: "却下", kind: "gray" },
	expired: { label: "期限切れ", kind: "gray" },
};

export function Muse() {
	const { refresh, toast } = useStore();
	const [muse, setMuse] = useState<MuseStateDTO | null>(null);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		try {
			setMuse(await api.get<MuseStateDTO>("/api/muse"));
			setError("");
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "読み込めませんでした");
		}
	}, []);

	useEffect(() => {
		void load();
		// スマホの Muse からの依頼がすぐ見えるよう、開いている間は短い間隔で取り直す
		const t = window.setInterval(() => {
			if (document.visibilityState === "visible") void load();
		}, 4000);
		return () => window.clearInterval(t);
	}, [load]);

	const act = async (fn: () => Promise<MuseStateDTO | void>, message?: string) => {
		try {
			const next = await fn();
			if (next) setMuse(next);
			else await load();
			await refresh();
			if (message) toast(message);
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "処理に失敗しました");
		}
	};

	if (!muse) return <section id="v-muse">{error ? <p className="form-error">{error}</p> : <p className="sim-note">読み込み中…</p>}</section>;

	const pending = muse.approvals.filter((a) => a.status === "pending");
	const decided = muse.approvals.filter((a) => a.status !== "pending");

	return (
		<section id="v-muse">
			<div className={`muse-status${muse.paused ? " is-paused" : ""}`}>
				<div className="muse-status-icon">
					<Icon name={muse.paused ? "pause" : "shield"} />
				</div>
				<div className="muse-status-text">
					<h2>{muse.paused ? "Muse の操作を一時停止しています" : "あなたの権限と、Muse の権限は別です"}</h2>
					<p>
						{muse.paused
							? "いまは Muse が何を頼んでも、読み取りを含めすべて拒否されます。"
							: "PC ではあなたが直接操作し、スマホでは Muse を通して使えます。Muse は下で許可したことだけができ、いつでも変更・停止できます。"}
					</p>
				</div>
				<button
					className={`btn ${muse.paused ? "" : "ghost"}`}
					onClick={() => void act(() => api.put<MuseStateDTO>("/api/muse/pause", { paused: !muse.paused }), muse.paused ? "Muse の操作を再開しました" : "Muse の操作を一時停止しました")}
				>
					<Icon name={muse.paused ? "play" : "pause"} /> {muse.paused ? "再開する" : "すべて一時停止"}
				</button>
			</div>

			{pending.length > 0 && (
				<div className="muse-card muse-approvals" id="museApprovals">
					<h2>
						<Icon name="notifications_active" /> 承認待ち <span className="muse-count">{pending.length}</span>
					</h2>
					<p className="muse-note">Muse が実行しようとしている操作です。承認するまで、何も実行されません。</p>
					{pending.map((a) => (
						<div className="approval-row" key={a.id}>
							<div className="approval-main">
								<div className="approval-summary">{a.summary}</div>
								<small>
									<code>{a.tool}</code>　{fmtDateTime(a.createdAt)} に依頼　／　{fmtDateTime(a.expiresAt)} まで有効
								</small>
							</div>
							<div className="approval-actions">
								<button className="btn ghost" onClick={() => void act(async () => void (await api.post(`/api/muse/approvals/${a.id}/reject`)), "却下しました")}>却下</button>
								<button className="btn" onClick={() => void act(async () => void (await api.post(`/api/muse/approvals/${a.id}/approve`)), "承認して実行しました")}>承認して実行</button>
							</div>
						</div>
					))}
				</div>
			)}

			<div className="muse-card" id="musePermissions">
				<h2>
					<Icon name="tune" /> Muse に渡す権限
				</h2>
				<p className="muse-note">ここに無い操作（ログイン情報、貯金や支出の数字、他のユーザーのデータ）は、そもそも Muse に渡しません。</p>
				{RISK_GROUPS.map((g) => (
					<div className={`cap-group cap-${g.risk}`} key={g.risk}>
						<div className="cap-group-head">
							<h3>{g.title}</h3>
							<span>{g.note}</span>
						</div>
						{CAPABILITIES.filter((c) => c.risk === g.risk).map((c) => {
							const grant = muse.grants.find((x) => x.capability === c.id)!;
							return (
								<CapabilityRow
									cap={c as CapabilityDef}
									grant={grant}
									key={c.id}
									onChange={(mode, ttl) =>
										void act(() => api.put<MuseStateDTO>(`/api/muse/grants/${c.id}`, { mode, ttlMinutes: ttl }), `「${c.label}」を「${MODE_LABEL[mode]}」にしました`)
									}
								/>
							);
						})}
					</div>
				))}
			</div>

			<ConnectCard muse={muse} onChange={load} />

			<div className="muse-card" id="museAudit">
				<h2>
					<Icon name="checklist" /> Muse の操作履歴
				</h2>
				<p className="muse-note">Muse が何を頼み、許可・拒否・承認待ちのどれになったかを、すべて記録しています。</p>
				{muse.audit.length === 0 && <p className="muse-empty">まだ操作はありません。</p>}
				<ul className="audit-list">
					{muse.audit.map((a) => (
						<li key={a.id}>
							<Pill kind={OUTCOME[a.outcome].kind}>{OUTCOME[a.outcome].label}</Pill>
							<code>{a.tool}</code>
							<span className="audit-detail">{a.detail}</span>
							<small>{fmtDateTime(a.createdAt)}</small>
						</li>
					))}
				</ul>
				{decided.length > 0 && (
					<>
						<h3 className="muse-sub">承認の履歴</h3>
						<ul className="audit-list">
							{decided.map((a) => (
								<li key={a.id}>
									<Pill kind={APPROVAL_STATUS[a.status].kind}>{APPROVAL_STATUS[a.status].label}</Pill>
									<code>{a.tool}</code>
									<span className="audit-detail">
										{a.summary}
										{a.result ? `　→ ${a.result}` : ""}
									</span>
									<small>{fmtDateTime(a.decidedAt ?? a.createdAt)}</small>
								</li>
							))}
						</ul>
					</>
				)}
			</div>
		</section>
	);
}

function CapabilityRow({ cap, grant, onChange }: { cap: CapabilityDef; grant: GrantState; onChange: (mode: GrantMode, ttl: number) => void }) {
	const [ttl, setTtl] = useState(0);
	const mode = grant.effectiveMode;
	const expired = grant.mode !== "off" && grant.effectiveMode === "off";
	return (
		<div className={`cap-row mode-${mode}`}>
			<div className="cap-text">
				<b>{cap.label}</b>
				<span>{cap.description}</span>
				{grant.expiresAt && !expired && mode !== "off" && <small className="cap-expiry">{fmtDateTime(grant.expiresAt)} まで有効（その後は「使わせない」に戻ります）</small>}
				{expired && <small className="cap-expiry is-expired">許可の期限が切れたため「使わせない」になっています</small>}
			</div>
			<div className="cap-controls">
				<div aria-label={`${cap.label}の権限`} className="seg" role="radiogroup">
					{(["off", "ask", "allow"] as GrantMode[]).map((m) => {
						const supported = cap.modes.includes(m);
						return (
							<button
								aria-checked={mode === m}
								className={`seg-btn seg-${m}${mode === m ? " is-on" : ""}`}
								disabled={!supported}
								key={m}
								onClick={() => mode !== m && onChange(m, m === "off" ? 0 : ttl)}
								role="radio"
								title={supported ? undefined : "この操作は毎回あなたの承認が必要です"}
								type="button"
							>
								{MODE_LABEL[m]}
							</button>
						);
					})}
				</div>
				{mode !== "off" && (
					<label className="cap-ttl">
						<span>期限</span>
						<select
							aria-label={`${cap.label}の許可期限`}
							onChange={(e) => {
								const v = Number(e.target.value);
								setTtl(v);
								onChange(mode, v);
							}}
							value={ttl}
						>
							{GRANT_TTL_OPTIONS.map((o) => (
								<option key={o.value} value={o.value}>
									{o.label}
								</option>
							))}
						</select>
					</label>
				)}
			</div>
		</div>
	);
}

function ConnectCard({ muse, onChange }: { muse: MuseStateDTO; onChange: () => Promise<void> }) {
	const { toast } = useStore();
	const [name, setName] = useState("Meta Muse（スマホ）");
	const [fresh, setFresh] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const active = muse.tokens.filter((t) => !t.revokedAt);

	const issue = async () => {
		setBusy(true);
		try {
			const r = await api.post<{ token: string }>("/api/muse/tokens", { name });
			setFresh(r.token);
			await onChange();
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "発行できませんでした");
		} finally {
			setBusy(false);
		}
	};
	const copy = async (v: string, label: string) => toast((await copyText(v)) ? `${label}をコピーしました` : "コピーできませんでした");

	return (
		<div className="muse-card" id="museConnect">
			<h2>
				<Icon name="smartphone" /> スマホの Muse をつなぐ
			</h2>
			<ol className="connect-steps">
				<li>
					下で <b>Muse 用トークン</b> を発行します（あなたのログインとは別の鍵です。いつでも失効できます）。
				</li>
				<li>
					Muse に「プロミス・ガードのコネクタを作って」と頼み、次の <b>MCP サーバー URL</b> を伝えます。
				</li>
				<li>
					認証情報（Bearer トークン）は、Muse の <b>安全な入力画面</b> にだけ入力します。チャットには貼らないでください。
				</li>
				<li>つながったら「プロミス・ガードで私の案件を見せて」と話しかけてみてください。許可していない操作は断られます。</li>
			</ol>
			<div className="connect-url">
				<span>MCP サーバー URL</span>
				<code>{muse.mcpUrl}</code>
				<button className="btn ghost" onClick={() => void copy(muse.mcpUrl, "URL")}>
					<Icon name="content_copy" /> コピー
				</button>
			</div>

			{fresh && (
				<div className="token-reveal" role="status">
					<b>発行しました。この画面を閉じると、二度と表示されません。</b>
					<div className="connect-url">
						<span>Muse 用トークン</span>
						<code>{fresh}</code>
						<button className="btn" onClick={() => void copy(fresh, "トークン")}>
							<Icon name="content_copy" /> コピー
						</button>
					</div>
					<button className="link-btn" onClick={() => setFresh(null)}>
						コピーしたので閉じる
					</button>
				</div>
			)}

			<div className="token-issue">
				<input aria-label="トークンの名前" maxLength={50} onChange={(e) => setName(e.target.value)} value={name} />
				<button className="btn" disabled={busy} onClick={() => void issue()}>
					<Icon name="key" /> トークンを発行
				</button>
			</div>

			<ul className="token-list">
				{muse.tokens.length === 0 && <li className="muse-empty">まだトークンはありません。</li>}
				{muse.tokens.map((t) => (
					<li className={t.revokedAt ? "is-revoked" : ""} key={t.id}>
						<span className="token-name">
							<b>{t.name}</b>
							<code>{t.prefix}…</code>
						</span>
						<small>
							{t.revokedAt ? `失効済み（${fmtDateTime(t.revokedAt)}）` : t.lastUsedAt ? `最終利用 ${fmtDateTime(t.lastUsedAt)}` : "まだ使われていません"}
						</small>
						{!t.revokedAt && (
							<button
								className="btn ghost danger"
								onClick={async () => {
									if (!window.confirm(`「${t.name}」を失効しますか？ この Muse はすぐに接続できなくなります。`)) return;
									try {
										await api.del(`/api/muse/tokens/${t.id}`);
										await onChange();
										toast("トークンを失効しました");
									} catch (e) {
										toast(e instanceof ApiError ? e.message : "失効できませんでした");
									}
								}}
							>
								失効する
							</button>
						)}
					</li>
				))}
			</ul>
			{active.length === 0 && <p className="muse-note">有効なトークンがないので、いまは Muse から何も操作できません。</p>}
		</div>
	);
}
