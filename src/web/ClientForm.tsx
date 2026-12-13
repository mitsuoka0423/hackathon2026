import { useEffect, useState } from "react";
import { FORM_OPTIONS } from "../shared/domain.ts";
import { api, ApiError } from "./api.ts";
import { daysLeft, Icon } from "./ui.tsx";

type FormState =
	| { state: "open"; company: string; userName: string; expiresAt: string; deliverable: string }
	| { state: "answered"; company: string; userName: string }
	| { state: "expired"; company: string; userName: string };

/** クライアント（発注者）向けの条件確認シート。認証不要・トークン付きURL。 */
export function ClientForm({ token }: { token: string }) {
	const [form, setForm] = useState<FormState | null>(null);
	const [missing, setMissing] = useState(false);
	const [done, setDone] = useState(false);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [v, setV] = useState({ deliverable: "", revisions: "", material: "", acceptance: "", payment: "", dueDate: "" });

	useEffect(() => {
		api
			.get<FormState>(`/api/public/c/${encodeURIComponent(token)}`)
			.then((f) => {
				setForm(f);
				if (f.state === "open") setV((x) => ({ ...x, deliverable: f.deliverable }));
			})
			.catch(() => setMissing(true));
	}, [token]);

	const submit = async () => {
		setError("");
		if (!v.deliverable.trim() || !v.revisions || !v.material || !v.acceptance || !v.payment || !v.dueDate) {
			setError("すべての項目をご入力ください。");
			return;
		}
		setBusy(true);
		try {
			await api.post(`/api/public/c/${encodeURIComponent(token)}`, v);
			setDone(true);
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "送信できませんでした。時間をおいてもう一度お試しください。");
		} finally {
			setBusy(false);
		}
	};

	const user = form?.userName ?? "";
	const today = new Date().toISOString().slice(0, 10);

	return (
		<div className="win" id="clientApp" style={{ gridTemplateColumns: "1fr" }}>
			<main style={{ padding: "60px 24px" }}>
				<div className="client">
					<div className="logo" style={{ marginBottom: 24 }}>
						<b>PG</b>条件確認シート
					</div>

					{missing && (
						<div className="card" id="cDone" style={{ textAlign: "center", padding: 50 }}>
							<h2>このURLは無効です</h2>
							<p style={{ fontSize: 14, color: "#59607a" }}>URLが正しいかご確認ください。ご不明な場合は、ご依頼元へお問い合わせください。</p>
						</div>
					)}

					{form?.state === "expired" && !done && (
						<div className="card" id="cDone" style={{ textAlign: "center", padding: 50 }}>
							<h2>URLの有効期限が切れています</h2>
							<p style={{ fontSize: 14, color: "#59607a" }}>お手数ですが、<span className="cUser">{user}</span>様へ新しいURLの発行をご依頼ください。</p>
						</div>
					)}

					{(done || form?.state === "answered") && (
						<div className="card" id="cDone" style={{ textAlign: "center", padding: 50 }}>
							<div style={{ fontSize: 50 }}>
								<Icon name="check_circle" />
							</div>
							<h2 style={{ marginTop: 12 }}>{done ? "ご回答ありがとうございました" : "回答済みです"}</h2>
							<p style={{ fontSize: 14, color: "#59607a" }}>
								{done ? <>内容は<span className="cUser">{user}</span>様へ共有されました。</> : "このシートは回答完了後、編集できません。内容の変更は直接ご連絡ください。"}
							</p>
						</div>
					)}

					{form?.state === "open" && !done && (
						<div className="card" id="cForm">
							<div className="notice">
								<Icon name="warning" /> 本フォームは事前確認メモであり、法的効力を持つ契約書ではありません。
							</div>
							<p style={{ fontSize: 14, margin: "12px 0 4px" }}>
								<span id="cCompany">{form.company}</span>ご担当者様。<span className="cUser">{user}</span>様との認識齟齬を防ぎ、スムーズに進めるための確認シートです（所要約2分・登録不要）。
							</p>
							<label htmlFor="c1">① 納品物・スコープ</label>
							<input id="c1" maxLength={500} onChange={(e) => setV({ ...v, deliverable: e.target.value })} value={v.deliverable} />
							<label htmlFor="c2">② 修正上限回数</label>
							<Select id="c2" onChange={(x) => setV({ ...v, revisions: x })} options={FORM_OPTIONS.revisions} value={v.revisions} />
							<label htmlFor="c3">③ 素材（原稿・画像）の支給期限</label>
							<Select id="c3" onChange={(x) => setV({ ...v, material: x })} options={FORM_OPTIONS.material} value={v.material} />
							<label htmlFor="c4">④ 検収期間</label>
							<Select id="c4" onChange={(x) => setV({ ...v, acceptance: x })} options={FORM_OPTIONS.acceptance} value={v.acceptance} />
							<label htmlFor="c5">⑤ 支払いサイト</label>
							<Select id="c5" onChange={(x) => setV({ ...v, payment: x })} options={FORM_OPTIONS.payment} value={v.payment} />
							<label htmlFor="c6">⑥ 希望納期</label>
							<input id="c6" min={today} onChange={(e) => setV({ ...v, dueDate: e.target.value })} type="date" value={v.dueDate} />
							{error && <p className="form-error" role="alert">{error}</p>}
							<button className="btn" disabled={busy} onClick={() => void submit()} style={{ width: "100%", marginTop: 24 }}>
								この内容で送信する
							</button>
							<p style={{ fontSize: 11, color: "var(--mute)", marginTop: 10, textAlign: "center" }}>
								有効期限：あと{daysLeft(form.expiresAt)}日 ／ このURLは本人専用です
							</p>
						</div>
					)}
				</div>
			</main>
		</div>
	);
}

function Select({ id, options, value, onChange }: { id: string; options: readonly string[]; value: string; onChange: (v: string) => void }) {
	return (
		<select id={id} onChange={(e) => onChange(e.target.value)} value={value}>
			<option value="">選択してください</option>
			{options.map((o) => (
				<option key={o}>{o}</option>
			))}
		</select>
	);
}
