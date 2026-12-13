import { useCallback, useEffect, useState } from "react";
import { CAPABILITY_BY_ID } from "../shared/muse.ts";
import type { ApprovalDTO } from "../shared/muse.ts";
import { api, ApiError } from "./api.ts";
import { useStore } from "./store.tsx";
import { fmtDateTime, Icon, Pill } from "./ui.tsx";

interface Detail {
	approval: ApprovalDTO;
	args: Record<string, unknown>;
}

const STATUS: Record<ApprovalDTO["status"], { label: string; kind: "ok" | "wait" | "ng" | "gray"; text: string }> = {
	pending: { label: "承認待ち", kind: "wait", text: "あなたが承認するまで、何も実行されません。" },
	approved: { label: "承認して実行", kind: "ok", text: "承認され、実行されました。" },
	rejected: { label: "却下", kind: "gray", text: "却下されました。何も実行されていません。" },
	expired: { label: "期限切れ", kind: "gray", text: "期限が切れたため、実行できません。必要なら Muse にもう一度頼んでください。" },
};

/** Muse が返した直リンク（/approvals/:id）の行き先。承認・却下は、この画面のボタンでだけ行う（GET では何も実行しない）。 */
export function ApprovalPage({ id }: { id: string }) {
	const { refresh, toast } = useStore();
	const [detail, setDetail] = useState<Detail | null>(null);
	const [missing, setMissing] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		try {
			setDetail(await api.get<Detail>(`/api/muse/approvals/${encodeURIComponent(id)}`));
			setMissing(false);
		} catch (e) {
			if (e instanceof ApiError && e.status === 404) setMissing(true);
		}
	}, [id]);

	useEffect(() => {
		void load();
	}, [load]);

	const decide = async (decision: "approve" | "reject") => {
		setBusy(true);
		setError("");
		try {
			await api.post(`/api/muse/approvals/${encodeURIComponent(id)}/${decision}`);
			await load();
			await refresh();
			toast(decision === "approve" ? "承認して実行しました" : "却下しました");
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "処理に失敗しました");
			await load();
		} finally {
			setBusy(false);
		}
	};

	const a = detail?.approval;
	const cap = a ? CAPABILITY_BY_ID[a.capability] : undefined;

	return (
		<div className="approval-page">
			<div className="approval-card">
				<div className="logo approval-logo">
					<b>PG</b>
					<span>Muse からの承認依頼</span>
				</div>

				{missing && (
					<>
						<h1>この承認依頼は見つかりません</h1>
						<p className="approval-lead">別のユーザーでログインしているか、依頼が存在しない可能性があります。ログインし直すか、Muse にもう一度頼んでください。</p>
					</>
				)}

				{!missing && !a && <p className="approval-lead">読み込み中…</p>}

				{a && (
					<>
						<div className="approval-status">
							<Pill kind={STATUS[a.status].kind}>{STATUS[a.status].label}</Pill>
							<small>{fmtDateTime(a.createdAt)} に依頼</small>
						</div>
						<h1>{a.summary}</h1>
						<p className="approval-lead">{STATUS[a.status].text}</p>

						{cap && (
							<p className={`approval-cap risk-${cap.risk}`}>
								<Icon name={cap.risk === "danger" ? "warning" : "shield"} /> 「{cap.label}」{cap.risk === "danger" ? "：毎回あなたの承認が必要な操作です。内容をよく確かめてから承認してください。" : ""}
							</p>
						)}

						<details className="approval-args">
							<summary>実行される内容の詳細（Muse が渡した値）</summary>
							<dl>
								<dt>操作</dt>
								<dd>
									<code>{a.tool}</code>
								</dd>
								{Object.entries(detail.args).map(([k, v]) => (
									<div key={k}>
										<dt>
											<code>{k}</code>
										</dt>
										<dd>{typeof v === "string" ? v : JSON.stringify(v)}</dd>
									</div>
								))}
							</dl>
						</details>

						{a.status === "pending" && (
							<>
								<p className="approval-note">有効期限：{fmtDateTime(a.expiresAt)} まで。承認できるのは、あなた本人だけです（Muse には承認できません）。</p>
								{error && <p className="form-error" role="alert">{error}</p>}
								<div className="approval-buttons">
									<button className="btn ghost" disabled={busy} onClick={() => void decide("reject")} type="button">
										却下
									</button>
									<button className="btn" disabled={busy} onClick={() => void decide("approve")} type="button">
										{busy ? "実行中…" : "承認して実行"}
									</button>
								</div>
							</>
						)}

						{a.status !== "pending" && a.result && <div className="msg approval-result">{a.result}</div>}
					</>
				)}

				<p className="approval-back">
					<a href="/#muse">Muse連携の画面へ</a>
				</p>
			</div>
		</div>
	);
}
