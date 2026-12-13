import { useEffect, useMemo, useState } from "react";
import { INQUIRY_MAX_CHARS, PROJECT_TYPES } from "../../shared/domain.ts";
import type { ProjectDTO, ProjectType } from "../../shared/domain.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { copyText, Icon } from "../ui.tsx";

export function Chat() {
	const { state, refresh, go, toast, chatProjectId, setChatProjectId, select } = useStore();
	const user = state!.user;
	const sample = user.sample;

	const [text, setText] = useState(sample.text);
	const [company, setCompany] = useState(sample.company);
	const [email, setEmail] = useState(sample.email);
	const [type, setType] = useState<ProjectType>(sample.type);
	const [chars, setChars] = useState(sample.chars ?? 15000);
	const [rate, setRate] = useState(sample.charRate ?? 0.5);
	const [price, setPrice] = useState(sample.price);
	const [hours, setHours] = useState(sample.hours);
	const [thinking, setThinking] = useState(false);
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);

	// ユーザー（ペルソナ）を切り替えたら、そのユーザーの入力例に差し替える
	useEffect(() => {
		setText(sample.text);
		setCompany(sample.company);
		setEmail(sample.email);
		setType(sample.type);
		setChars(sample.chars ?? 15000);
		setRate(sample.charRate ?? 0.5);
		setPrice(sample.price);
		setHours(sample.hours);
		// sample は再取得のたびに新しいオブジェクトになるので、依存に入れない（入力中の文面が消えてしまう）
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [user.id]);

	const writer = type === "ライティング";
	const project: ProjectDTO | undefined = useMemo(() => state!.projects.find((p) => p.id === chatProjectId), [state, chatProjectId]);

	const onWriterChange = (c: number, r: number) => {
		setChars(c);
		setRate(r);
		setPrice(Math.round(c * r));
	};

	const analyze = async () => {
		setError("");
		setThinking(true);
		try {
			const res = await api.post<{ project: ProjectDTO }>("/api/projects", {
				inquiryText: text,
				company,
				clientEmail: email,
				type,
				price,
				baseHours: hours,
				deliverable: sample.type === type ? sample.deliverable : "",
				chars: writer ? chars : null,
				charRate: writer ? rate : null,
			});
			await refresh();
			setChatProjectId(res.project.id);
			select(res.project.id);
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "診断に失敗しました");
		} finally {
			setThinking(false);
		}
	};

	const copy = async () => {
		if (!project) return;
		const ok = await copyText(project.message);
		toast(ok ? "文面とURLをコピーしました" : "コピーできませんでした。文面を選択してコピーしてください");
		if (ok) void api.post("/api/events", { name: "confirm_url_copied", projectId: project.id });
	};

	const send = async () => {
		if (!project) return;
		setSending(true);
		try {
			await api.post(`/api/projects/${project.id}/send`);
			await refresh();
			toast("メールを送信しました（デモ：実際には送信されません）");
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "送信できませんでした");
		} finally {
			setSending(false);
		}
	};

	const sent = project && project.status !== "draft";

	return (
		<section id="v-chat">
			<div className="grid g2b">
				<div className="card">
					<h2>新規案件を相談する</h2>
					<label htmlFor="inText">打診テキスト・商談メモ</label>
					<textarea id="inText" maxLength={INQUIRY_MAX_CHARS} onChange={(e) => setText(e.target.value)} value={text} />
					<div className="grid g2b" style={{ gap: 12 }}>
						<div>
							<label htmlFor="inCompany">会社名</label>
							<input id="inCompany" onChange={(e) => setCompany(e.target.value)} value={company} />
						</div>
						<div>
							<label htmlFor="inEmail">担当者メールアドレス</label>
							<input id="inEmail" onChange={(e) => setEmail(e.target.value)} type="email" value={email} />
						</div>
					</div>
					<label htmlFor="inType">業種</label>
					<select id="inType" onChange={(e) => setType(e.target.value as ProjectType)} value={type}>
						{PROJECT_TYPES.map((t) => (
							<option key={t}>{t}</option>
						))}
					</select>
					{writer && (
						<div className="grid g2b" id="wRow" style={{ gap: 12 }}>
							<div>
								<label htmlFor="inChars">文字数</label>
								<input id="inChars" onChange={(e) => onWriterChange(+e.target.value, rate)} type="number" value={chars} />
							</div>
							<div>
								<label htmlFor="inRate">文字単価（円）</label>
								<input id="inRate" onChange={(e) => onWriterChange(chars, +e.target.value)} step="0.1" type="number" value={rate} />
							</div>
						</div>
					)}
					<div className="grid g2b" style={{ gap: 12 }}>
						<div>
							<label htmlFor="inPrice">
								想定見積金額（円）<small id="freeNote" style={{ color: "var(--red)" }}>{price === 0 ? "　無料の依頼" : ""}</small>
							</label>
							<input id="inPrice" min={0} onChange={(e) => setPrice(+e.target.value)} type="number" value={price} />
						</div>
						<div>
							<label htmlFor="inHours">想定本体工数（時間）</label>
							<input id="inHours" min={0.5} onChange={(e) => setHours(+e.target.value)} type="number" value={hours} />
						</div>
					</div>
					{error && <p className="form-error" role="alert">{error}</p>}
					<button className="btn" disabled={thinking} onClick={() => void analyze()} style={{ marginTop: 20, width: "100%" }}>
						AIにリスク診断を依頼
					</button>
				</div>
				<div className="card" id="outCard">
					<h2>診断結果</h2>
					{!project && (
						<p className={thinking ? "is-thinking" : undefined} id="outEmpty" style={{ color: "var(--mute)", fontSize: 14 }}>
							{thinking ? "AIが診断中…" : "左のフォームから相談すると、ここに結果が表示されます。"}
						</p>
					)}
					{project && (
						<div id="outBody">
							<section aria-labelledby="riskHeading" className="assessment-section">
								<div className="assessment-heading">
									<div className="assessment-heading-main">
										<Icon name="fact_check" />
										<h3 id="riskHeading">確認が必要な項目</h3>
									</div>
									<span className="assessment-count" id="riskCount">{project.diagnosis.risks.length}件</span>
								</div>
								<ol className="assessment-risk-list" id="riskList">
									{project.diagnosis.risks.map((r, i) => (
										<li className={`assessment-risk-item${project.price === 0 && i === project.diagnosis.risks.length - 1 ? " is-free" : ""}`} key={i}>
											<span aria-hidden="true" className="assessment-risk-index">{String(i + 1).padStart(2, "0")}</span>
											<span className="assessment-risk-text">{r}</span>
										</li>
									))}
								</ol>
								<p className="diag-source">
									{project.diagnosis.source === "ai" ? "AI（Workers AI）が診断しました。" : "テンプレートで診断しました（AI が使えないときの標準フォールバックです）。"}
								</p>
							</section>
							<section aria-labelledby="reqHeading" className="assessment-section">
								<div className="assessment-heading">
									<div className="assessment-heading-main">
										<Icon name="checklist" />
										<h3 id="reqHeading">商談で確認すること</h3>
									</div>
								</div>
								<div className="assessment-req-column-head">
									<span>相手の発言</span>
									<span>確認事項</span>
								</div>
								<div className="assessment-req-list" id="reqList">
									{project.diagnosis.requirements.map((r, i) => (
										<div className="assessment-req-item" key={i}>
											<div className="assessment-req-phrase">{r.phrase}</div>
											<div className="assessment-req-detail">{r.detail}</div>
										</div>
									))}
								</div>
							</section>
							<section aria-labelledby="msgHeading" className="assessment-section">
								<div className="assessment-heading">
									<div className="assessment-heading-main">
										<Icon name="draft" />
										<h3 id="msgHeading">クライアントへの送付文面</h3>
									</div>
								</div>
								<div className="msg" id="msgOut">{project.message}</div>
								<div style={{ display: "flex", gap: 10, marginTop: 14 }}>
									<button className="btn" onClick={() => void copy()}>
										<Icon name="content_copy" /> 文面とURLをコピー
									</button>
									<button className="btn ghost" onClick={() => go("logs", project.id)}>案件ログへ</button>
								</div>
								<div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
									<div id="mailTo" style={{ fontSize: 13, color: "#59607a", marginBottom: 10 }}>
										送信先：{project.company} {project.clientEmail ? `<${project.clientEmail}>` : "（メールアドレス未入力）"}
									</div>
									{!sent && (
										<button className="btn" disabled={sending || !project.clientEmail} id="sendBtn" onClick={() => void send()} style={{ width: "100%" }}>
											<Icon name="send" /> この内容でメールを送信
										</button>
									)}
									{sent && (
										<div className="risk" id="sentBox" style={{ borderColor: "var(--green)", background: "#f3fbf6", margin: 0 }}>
											{project.clientEmail} に送信しました。回答があると案件・合意ログに自動で記録されます。
										</div>
									)}
								</div>
							</section>
							<p style={{ fontSize: 11, color: "var(--mute)", marginTop: 18 }}>※AIは契約の有効性などの法務判断は行いません。</p>
						</div>
					)}
				</div>
			</div>
		</section>
	);
}
