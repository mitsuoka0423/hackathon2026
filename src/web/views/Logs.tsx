import { useEffect, useState } from "react";
import { BASE_COEF, answersToAssumptions, calcRate, followupMessage, yen } from "../../shared/domain.ts";
import type { LogEntry, ProjectDTO } from "../../shared/domain.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { ActorTag, daysLeft, fmtDateTime, Icon, Pill } from "../ui.tsx";

const LOG_ICON: Record<LogEntry["kind"], string> = {
	created: "edit_note",
	mail_sent: "send",
	client_answered: "check_circle",
	oral_memo: "record_voice_over",
	elapsed: "schedule",
	followup_sent: "send",
	feedback: "thumb_up",
	deleted: "delete",
	restored: "undo",
};

export function Logs() {
	const { state, refresh, go, toast, selectedId, select } = useStore();
	const { user, projects, deletedProjects } = state!;
	const [memo, setMemo] = useState("");
	const [doc, setDoc] = useState<"見積書" | "請求書" | null>(null);

	const current = projects.find((p) => p.id === selectedId) ?? projects[0];
	useEffect(() => {
		setDoc(null);
	}, [current?.id]);

	const run = async (fn: () => Promise<unknown>, message?: string) => {
		try {
			await fn();
			await refresh();
			if (message) toast(message);
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "処理に失敗しました");
		}
	};

	const rateOf = (p: ProjectDTO): number | null => {
		if (!p.answers) return null;
		const a = answersToAssumptions(p.answers);
		return calcRate({ price: p.price, hours: p.baseHours, revisions: a.revisions, materialUndecided: a.materialUndecided, coef: user.coefs[p.type] ?? BASE_COEF[p.type] }).rate;
	};

	const urlPill = (p: ProjectDTO) => {
		if (p.status === "draft") return <Pill kind="gray">未送信</Pill>;
		if (p.status === "answered") return <Pill kind="ok">回答済</Pill>;
		if (Date.parse(p.tokenExpiresAt) <= Date.now()) return <Pill kind="ng">期限切れ</Pill>;
		return <Pill kind="wait">回答待ち（残{daysLeft(p.tokenExpiresAt)}日）</Pill>;
	};

	const stalled = current && current.status === "sent" && current.sentAt && Date.now() - Date.parse(current.sentAt) >= 3 * 86_400_000;

	return (
		<section id="v-logs">
			<div className="card">
				<h2>案件・合意ログ一覧</h2>
				<table>
					<thead>
						<tr>
							<th>案件</th>
							<th>クライアント</th>
							<th>見積</th>
							<th>URL状況</th>
							<th>実質時給</th>
						</tr>
					</thead>
					<tbody>
						{projects.length === 0 && (
							<tr>
								<td colSpan={5} style={{ color: "var(--mute)" }}>
									案件はまだありません。「AI営業事務」から打診を相談すると、ここに記録されます。
								</td>
							</tr>
						)}
						{projects.map((p) => {
							const rate = rateOf(p);
							return (
								<tr aria-selected={current?.id === p.id} className={`row${current?.id === p.id ? " is-current" : ""}`} key={p.id} onClick={() => select(p.id)}>
									<td>
										<b>{p.title}</b> <ActorTag actor={p.createdBy} />
									</td>
									<td>{p.company}</td>
									<td>{p.price ? yen(p.price) : <span className="pill ng">無料</span>}</td>
									<td>{urlPill(p)}</td>
									<td>{rate === null ? <Pill kind="gray">未算出</Pill> : <Pill kind={rate >= user.targetHourly ? "ok" : "ng"}>{yen(rate)}</Pill>}</td>
								</tr>
							);
						})}
					</tbody>
				</table>
				{current && (
					<div style={{ marginTop: 24, paddingTop: 18, borderTop: "1px solid var(--line)" }}>
						<div className="log-head">
							<h3 id="logTitle">合意ログ（{current.company}）</h3>
							<button className="btn ghost" onClick={() => go("alert", current.id)}>
								<Icon name="warning" /> 時給診断へ
							</button>
						</div>
						<div id="agreeLog" style={{ fontSize: 13.5, lineHeight: 2, marginTop: 8, color: "#59607a" }}>
							{current.logs.map((l) => {
								const [first, ...rest] = l.body.split("\n");
								return (
									<div key={l.id}>
										<Icon name={LOG_ICON[l.kind] ?? "edit_note"} /> {first}　<small style={{ color: "var(--mute)" }}>{fmtDateTime(l.createdAt)}</small> <ActorTag actor={l.actor} />
										{rest.length > 0 && <><br /><span style={{ paddingLeft: "1.6em" }}>{rest.join(" ")}</span></>}
									</div>
								);
							})}
							{current.status === "draft" && (
								<div style={{ color: "var(--mute)" }}>AI営業事務画面で診断し、メールを送信するとここに記録されます</div>
							)}
							{current.status === "sent" && (
								<div style={{ color: "var(--mute)" }}>
									<Icon name="hourglass_top" /> 回答待ち。回答されるとここに自動で追記されます
								</div>
							)}
						</div>
						<div style={{ display: "flex", gap: 8, marginTop: 12 }}>
							<input
								id="oralIn"
								maxLength={500}
								onChange={(e) => setMemo(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter" && memo.trim()) {
										void run(() => api.post(`/api/projects/${current.id}/memo`, { text: memo }), "合意ログに記録しました").then(() => setMemo(""));
									}
								}}
								placeholder="口頭・電話・DMで決まったことをメモ（例：初稿は金曜まで）"
								style={{ flex: 1 }}
								value={memo}
							/>
							<button
								className="btn ghost"
								onClick={() => {
									if (!memo.trim()) return;
									void run(() => api.post(`/api/projects/${current.id}/memo`, { text: memo }), "合意ログに記録しました").then(() => setMemo(""));
								}}
							>
								<Icon name="record_voice_over" /> ログに記録
							</button>
						</div>
						<div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
							<button className="btn ghost" onClick={() => void run(() => api.post(`/api/projects/${current.id}/simulate-days`), "送信から3日経過した状態にしました（デモ）")}>
								<Icon name="schedule" /> 3日経過をシミュレート
							</button>
							<button
								className="btn ghost"
								onClick={() => (current.price ? setDoc("見積書") : toast("金額が0円です。先に無料対応の有償化を提案しましょう"))}
							>
								<Icon name="description" /> 見積書を作成
							</button>
							<button
								className="btn ghost"
								onClick={() => (current.price ? setDoc("請求書") : toast("金額が0円です。先に無料対応の有償化を提案しましょう"))}
							>
								<Icon name="receipt_long" /> 請求書を作成
							</button>
							{current.status !== "answered" && (
								<button className="btn ghost" onClick={() => void run(() => api.post(`/api/projects/${current.id}/extend`), "条件確認URLの有効期限を7日延長しました")}>
									<Icon name="add" /> URLの有効期限を延長
								</button>
							)}
							<button
								className="btn ghost danger"
								onClick={() => {
									if (window.confirm(`「${current.title}（${current.company}）」をごみ箱へ移しますか？（あとで元に戻せます）`)) {
										void run(() => api.del(`/api/projects/${current.id}`), "ごみ箱へ移しました").then(() => select(null));
									}
								}}
							>
								<Icon name="delete" /> ごみ箱へ
							</button>
						</div>
						{stalled && (
							<div className="risk" id="followBox" style={{ marginTop: 16 }}>
								<b>返信が止まっています（送信から3日）</b>
								<div className="msg" id="followMsg" style={{ margin: "10px 0", background: "#fff" }}>
									{followupMessage(current.company, current.url, user.name)}
								</div>
								<button className="btn" onClick={() => void run(() => api.post(`/api/projects/${current.id}/followup`), "フォローメールを再送しました（デモ）")}>
									<Icon name="send" /> フォローメールを再送
								</button>
							</div>
						)}
						{doc && <Document kind={doc} p={current} userName={user.name} onToast={toast} />}
					</div>
				)}
				{deletedProjects.length > 0 && (
					<div className="trash">
						<h3>ごみ箱</h3>
						{deletedProjects.map((p) => (
							<div className="trash-row" key={p.id}>
								<span>
									{p.title}（{p.company}）
									{p.logs.at(-1)?.actor === "muse" && <> <ActorTag actor="muse" /></>}
								</span>
								<button className="btn ghost" onClick={() => void run(() => api.post(`/api/projects/${p.id}/restore`), "元に戻しました")}>
									<Icon name="undo" /> 元に戻す
								</button>
							</div>
						))}
					</div>
				)}
			</div>
		</section>
	);
}

function Document({ kind, p, userName, onToast }: { kind: "見積書" | "請求書"; p: ProjectDTO; userName: string; onToast: (m: string) => void }) {
	const tax = Math.floor(p.price * 0.1);
	const wh = kind === "請求書" && ["ライティング", "デザイン"].includes(p.type) ? Math.floor(p.price * 0.1021) : 0;
	const total = p.price + tax - wh;
	const a = p.answers;
	const cond = a ? `修正：${a.revisions}／素材支給：${a.material}／検収：${a.acceptance}／支払条件：${a.payment}` : "条件確認シートの回答後に、合意内容がここへ自動で入ります。";
	return (
		<div id="docBox" style={{ marginTop: 20, border: "1.5px solid var(--line)", borderRadius: 14, padding: 24, background: "#fff" }}>
			<div style={{ display: "flex", justifyContent: "space-between" }}>
				<h2 style={{ fontSize: 22 }}>{kind}</h2>
				<div style={{ fontSize: 13, color: "#59607a", textAlign: "right" }}>
					発行日：{new Date().toLocaleDateString("ja-JP")}
					<br />
					発行者：{userName}
				</div>
			</div>
			<p style={{ fontSize: 16, margin: "14px 0" }}>
				<b>{p.company} 御中</b>
			</p>
			<table>
				<thead>
					<tr>
						<th>内容</th>
						<th style={{ textAlign: "right" }}>金額</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td>{p.deliverable || `${p.type}案件`}</td>
						<td style={{ textAlign: "right" }}>{yen(p.price)}</td>
					</tr>
					<tr>
						<td>消費税（10%）</td>
						<td style={{ textAlign: "right" }}>{yen(tax)}</td>
					</tr>
					{wh > 0 && (
						<tr>
							<td>源泉徴収税（10.21%）</td>
							<td style={{ textAlign: "right" }}>-{yen(wh)}</td>
						</tr>
					)}
					<tr>
						<td><b>合計</b></td>
						<td style={{ textAlign: "right" }}><b>{yen(total)}</b></td>
					</tr>
				</tbody>
			</table>
			<p style={{ fontSize: 13, color: "#59607a", marginTop: 14, lineHeight: 1.8 }}>
				<b>合意条件（合意ログより）</b>
				<br />
				{cond}
			</p>
			{wh > 0 && <p style={{ fontSize: 11.5, color: "var(--mute)", marginTop: 8 }}>※源泉徴収の要否は取引先にご確認ください。</p>}
			<p style={{ fontSize: 11.5, color: "var(--mute)", marginTop: 8 }}>※請求書発行・会計処理は本サービスの対象外です。事前確認メモとしての参考書面です。</p>
			<div style={{ display: "flex", gap: 10, marginTop: 16 }}>
				<button className="btn" onClick={() => onToast(`${kind}をPDFで保存しました（デモ）`)}>PDFで保存</button>
				<button className="btn ghost" onClick={() => onToast(`${kind}をメールで送付しました（デモ）`)}>メールで送付</button>
			</div>
		</div>
	);
}
