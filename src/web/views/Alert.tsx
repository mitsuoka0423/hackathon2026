import { useEffect, useRef, useState } from "react";
import { BASE_COEF, answersToAssumptions, calcRate, judge, yen } from "../../shared/domain.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { copyText, Icon } from "../ui.tsx";

export function Alert() {
	const { state, toast, selectedId, go } = useStore();
	const { user, projects } = state!;

	// 診断対象: 選択中の案件 → 回答済みの最新 → 先頭
	const project = projects.find((p) => p.id === selectedId) ?? projects.find((p) => p.status === "answered") ?? projects[0];
	const sample = user.sample;

	const assumptions = answersToAssumptions(project?.answers ?? null);
	const base = project
		? { price: project.price, hours: project.baseHours, revisions: assumptions.revisions, material: assumptions.materialUndecided, company: project.company, type: project.type, chars: project.chars }
		: { price: sample.price, hours: sample.hours, revisions: 4, material: true, company: sample.company, type: sample.type, chars: sample.chars ?? null };
	// 定期的な再取得で project のオブジェクトが入れ替わっても、値が同じならスライダーを動かさない
	const baseKey = JSON.stringify([project?.id ?? null, base.price, base.hours, base.revisions, base.material, user.targetHourly]);

	const [price, setPrice] = useState(base.price);
	const [hours, setHours] = useState(base.hours);
	const [revisions, setRevisions] = useState(base.revisions);
	const [material, setMaterial] = useState(base.material);
	const [target, setTarget] = useState(user.targetHourly);
	const [aiText, setAiText] = useState<string | null>(null);
	const [aiBusy, setAiBusy] = useState(false);
	const shown = useRef<string>("");

	useEffect(() => {
		setPrice(base.price);
		setHours(base.hours);
		setRevisions(base.revisions);
		setMaterial(base.material);
		setTarget(user.targetHourly);
		setAiText(null);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [baseKey]);

	const coef = user.coefs[base.type] ?? BASE_COEF[base.type];
	const input = { price, hours, revisions, materialUndecided: material, coef };
	const calc = calcRate(input);
	const v = judge(input, target, { company: base.company, userName: user.name, type: base.type, chars: base.chars }, calc);
	const below = calc.rate < target;
	const showNeg = v.level === "free" || below;

	// アラートが出たことを PRD のログ要件どおり記録（同じ案件・同じ判定で連続して送らない）
	useEffect(() => {
		if (!project || !showNeg) return;
		const key = `${project.id}:${v.level}`;
		if (shown.current === key) return;
		const t = window.setTimeout(() => {
			shown.current = key;
			void api.post("/api/events", { name: "hourly_rate_alert_shown", projectId: project.id, props: { rate: Math.round(calc.rate), level: v.level } }).catch(() => {});
		}, 800);
		return () => window.clearTimeout(t);
	}, [project, showNeg, v.level, calc.rate]);

	const maxPrice = Math.max(400000, Math.ceil((base.price * 1.5) / 50000) * 50000);
	const maxHours = Math.max(80, Math.ceil(base.hours * 1.5));
	const text = aiText ?? v.negText;

	const copy = async () => {
		const ok = await copyText(text);
		toast(ok ? "交渉文面をコピーしました" : "コピーできませんでした。文面を選択してコピーしてください");
		if (ok && project) void api.post("/api/events", { name: "negotiation_copy_clicked", projectId: project.id }).catch(() => {});
	};

	const regenerate = async () => {
		setAiBusy(true);
		try {
			const r = await api.post<{ text: string | null }>("/api/negotiation", { company: base.company, type: base.type, price, hours, revisions, materialUndecided: material });
			if (r.text) {
				setAiText(r.text);
				toast("AIで文面を作り直しました");
			} else {
				toast("AIが使えないため、標準テンプレートの文面のままです");
			}
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "文面を作り直せませんでした");
		} finally {
			setAiBusy(false);
		}
	};

	const total = calc.total;
	return (
		<section id="v-alert">
			{!project && (
				<p className="sim-note">案件がまだないため、入力例の条件でシミュレーションしています。「AI営業事務」で案件を作ると、その案件の条件が入ります。</p>
			)}
			{project && (
				<p className="sim-note">
					対象の案件：<b>{project.title}（{project.company}）</b>
					{project.answers ? "／クライアント回答の条件を反映しています" : "／クライアント未回答のため、修正4回・素材未定を仮定しています"}
					{projects.length > 1 && (
						<>
							{" "}
							<button className="link-btn" onClick={() => go("logs")}>別の案件を選ぶ</button>
						</>
					)}
				</p>
			)}
			<div className="card" id="verdict" style={{ marginBottom: 20 }}>
				<div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
					<span className={`pill ${v.pill}`} style={{ fontSize: 13, padding: "8px 14px" }}>受注判断</span>
					<div style={{ flex: 1 }}>
						<div style={{ fontSize: 19, fontWeight: 700 }}>{v.title}</div>
						<div style={{ fontSize: 13, color: "#59607a", marginTop: 4, lineHeight: 1.7 }}>{v.desc}</div>
					</div>
				</div>
			</div>
			<div className="grid g2b">
				<div className={`card ${below ? "alert" : "safe"}`} id="rateCard">
					<h3>実質時給</h3>
					<div className="big" id="rateVal" style={{ color: below ? "var(--red)" : "var(--green)" }}>{yen(calc.rate)}</div>
					<p id="rateSub" style={{ fontSize: 13, marginTop: 10 }}>
						{below
							? `目標時給 ${yen(target)} を下回っています（総工数 ${total.toFixed(1)}h／補正係数 ${coef.toFixed(2)}）`
							: `目標時給 ${yen(target)} をクリアしています（総工数 ${total.toFixed(1)}h）`}
					</p>
					<div aria-label="総工数の内訳" className="workload-breakdown">
						<div className="workload-heading">
							<span>工数の内訳</span>
							<span className="workload-total">合計 <strong id="workloadTotal">{total.toFixed(1)}時間</strong></span>
						</div>
						<div className="workload-item">
							<div className="workload-row"><span>本体工数</span><strong>{calc.base.toFixed(1)}時間</strong></div>
							<div aria-hidden="true" className="bar workload-track"><i id="b1" style={{ background: "var(--blue)", width: `${(calc.base / total) * 100}%` }} /></div>
						</div>
						<div className="workload-item">
							<div className="workload-row"><span>周辺工数 <span className="workload-hint">（補正係数 × 本体）</span></span><strong>{calc.side.toFixed(1)}時間</strong></div>
							<div aria-hidden="true" className="bar workload-track"><i id="b2" style={{ background: "var(--blue)", width: `${(calc.side / total) * 100}%` }} /></div>
						</div>
						<div className="workload-item">
							<div className="workload-row"><span>追加工数 <span className="workload-hint">（修正回数・素材条件）</span></span><strong>{calc.buffer.toFixed(1)}時間</strong></div>
							<div aria-hidden="true" className="bar workload-track"><i id="b3" style={{ background: "var(--blue)", width: `${(calc.buffer / total) * 100}%` }} /></div>
						</div>
						<p className="workload-help">横棒は総工数に占める各項目の割合です。</p>
					</div>
					{showNeg && v.negText && (
						<div id="alertMsgBox" style={{ marginTop: 20 }}>
							<h3 id="negTitle" style={{ marginBottom: 8 }}>
								<Icon name={v.level === "free" ? "redeem" : "warning"} /> {aiText ? "交渉用文面（AIが作り直し）" : v.negTitle}
							</h3>
							<div className="msg" id="negText">{text}</div>
							<div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
								<button className="btn" onClick={() => void copy()}>
									<Icon name="content_copy" /> 文面をコピー
								</button>
								<button className="btn ghost" disabled={aiBusy} onClick={() => void regenerate()}>
									<Icon name="smart_toy" /> {aiBusy ? "作り直し中…" : "AIで文面を作り直す"}
								</button>
							</div>
						</div>
					)}
				</div>
				<div className="card">
					<h2>シミュレーション</h2>
					<label htmlFor="sPrice">見積金額：<b id="sPriceL">{yen(price)}</b></label>
					<input id="sPrice" max={maxPrice} min={0} onChange={(e) => setPrice(+e.target.value)} step={500} type="range" value={Math.min(price, maxPrice)} />
					<label htmlFor="sHours">本体工数：<b id="sHoursL">{hours}時間</b></label>
					<input id="sHours" max={maxHours} min={5} onChange={(e) => setHours(+e.target.value)} type="range" value={Math.min(Math.max(hours, 5), maxHours)} />
					<label htmlFor="sRev">修正回数：<b id="sRevL">{revisions}回</b></label>
					<input id="sRev" max={8} min={0} onChange={(e) => setRevisions(+e.target.value)} type="range" value={revisions} />
					<label>
						<input checked={material} id="sMat" onChange={(e) => setMaterial(e.target.checked)} style={{ width: "auto", marginRight: 6 }} type="checkbox" />
						素材支給が未定
					</label>
					<label htmlFor="sTarget">目標時給：<b id="sTargetL">{yen(target)}</b></label>
					<input id="sTarget" max={5000} min={1000} onChange={(e) => setTarget(+e.target.value)} step={100} type="range" value={target} />
					<p style={{ fontSize: 11.5, color: "var(--mute)", marginTop: 16, lineHeight: 1.7 }}>
						実質時給 = 見積 ÷（本体 + 本体×個人補正係数 + 追加バッファ）
						<br />
						追加バッファ：修正3回以上 +10%／素材未定 +10%（本体工数比）
					</p>
				</div>
			</div>
		</section>
	);
}
