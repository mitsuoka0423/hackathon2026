import { useState } from "react";
import { freeProposal, yen } from "../../shared/domain.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { ActorTag, copyText, Icon } from "../ui.tsx";

export function Free() {
	const { state, refresh, toast } = useStore();
	const { user, free, dashboard } = state!;
	const [name, setName] = useState("");
	const [hours, setHours] = useState("");

	const fh = free.reduce((s, f) => s + f.hours, 0);
	const lost = fh * user.targetHourly;
	const proposal = freeProposal(user.targetHourly, dashboard.coef, user.name);

	const add = async () => {
		const h = Number(hours);
		if (!name.trim() || !h) return toast("内容と時間を入力してください");
		try {
			await api.post("/api/free", { name, hours: h });
			setName("");
			setHours("");
			await refresh();
			toast("記録しました");
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "記録できませんでした");
		}
	};

	return (
		<section id="v-free">
			<div className="grid g2b">
				<div className="card">
					<h2>無料・テスト対応の記録</h2>
					<p style={{ fontSize: 13, color: "#59607a", marginBottom: 12 }}>「実績作り」のつもりが、タダ働きになっていないかを可視化します。</p>
					<table id="freeTable">
						<thead>
							<tr>
								<th>内容</th>
								<th>時間</th>
								<th>本来の価値</th>
							</tr>
						</thead>
						<tbody>
							{free.length === 0 && (
								<tr>
									<td colSpan={3} style={{ color: "var(--mute)" }}>記録はまだありません</td>
								</tr>
							)}
							{free.map((x) => (
								<tr key={x.id}>
									<td>{x.name} <ActorTag actor={x.actor} /></td>
									<td>{x.hours}h</td>
									<td>{yen(x.hours * user.targetHourly)}</td>
								</tr>
							))}
						</tbody>
					</table>
					<div className="grid g2b" style={{ gap: 10, marginTop: 14 }}>
						<input aria-label="内容" id="fName" onChange={(e) => setName(e.target.value)} placeholder="内容（例：追加のテスト編集）" value={name} />
						<input aria-label="かかった時間（h）" id="fHours" onChange={(e) => setHours(e.target.value)} placeholder="かかった時間（h）" type="number" value={hours} />
					</div>
					<button className="btn ghost" onClick={() => void add()} style={{ marginTop: 10, width: "100%" }}>
						<Icon name="add" /> 記録する
					</button>
				</div>
				<div className="card" id="freeSum">
					<h2>無料で働いた合計</h2>
					<div className="big" style={{ color: fh >= 10 ? "var(--red)" : "var(--ink)" }}>
						{fh}
						<span style={{ fontSize: 22 }}>時間</span>
					</div>
					<p style={{ fontSize: 14, margin: "12px 0" }}>
						目標時給で換算すると <b>{yen(lost)}</b> 相当。実質時給は <b>¥0</b> です。
					</p>
					{fh >= 10 ? (
						<>
							<div className="risk" style={{ borderColor: "var(--red)", background: "#fff5f5" }}>累計10時間を超えています。次の依頼から有償化を提案しましょう。</div>
							<h3 style={{ margin: "14px 0 8px" }}>有償化の提案文面（AI生成）</h3>
							<div className="msg">{proposal}</div>
							<button
								className="btn"
								onClick={async () => toast((await copyText(proposal)) ? "有償化の提案文面をコピーしました" : "コピーできませんでした。文面を選択してコピーしてください")}
								style={{ marginTop: 12 }}
							>
								<Icon name="content_copy" /> 文面をコピー
							</button>
						</>
					) : (
						<p style={{ fontSize: 13, color: "#59607a" }}>累計10時間を超えると、有償化の提案文面を表示します。</p>
					)}
				</div>
			</div>
		</section>
	);
}
