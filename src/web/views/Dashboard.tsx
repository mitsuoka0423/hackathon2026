import type { ReactNode } from "react";
import { yen } from "../../shared/domain.ts";
import { useStore } from "../store.tsx";
import type { View } from "../store.tsx";
import { fmtDateTime, Icon } from "../ui.tsx";

interface Todo {
	icon: string;
	text: ReactNode;
	label: string;
	to: View;
	projectId?: string;
}

export function Dashboard() {
	const { state, go } = useStore();
	if (!state) return null;
	const { user, projects, free, dashboard: d, pendingApprovals } = state;

	const net = user.monthlyCost - user.monthlyIncome;
	const months = net > 0 ? user.savings / net : 99;
	const breakEven = user.monthlyCost / user.targetHourly;
	const incomeShare = Math.min(100, (user.monthlyIncome / user.monthlyCost) * 100);

	// 次に対応すること（調整.html の todoList を、複数案件・Muse 承認に対応させたもの）
	const todos: Todo[] = [];
	if (pendingApprovals > 0) {
		todos.push({ icon: "smartphone", text: <>Muse からの承認依頼が <b>{pendingApprovals}件</b> あります。内容を確認して承認・却下してください。</>, label: "承認する", to: "muse" });
	}
	const sample = user.sample;
	if (sample && !projects.some((p) => p.company === sample.company)) {
		todos.push({ icon: "mark_email_unread", text: <>{sample.company}からの打診が未対応です。リスク診断して確認シートを送りましょう。</>, label: "AI営業事務へ", to: "chat" });
	}
	for (const p of projects.filter((x) => !x.feedback).slice(0, 4)) {
		if (p.status === "draft") {
			todos.push({ icon: "mark_email_unread", text: <>{p.company}（{p.title}）の確認シートが未送信です。内容を確認して送信しましょう。</>, label: "確認する", to: "chat", projectId: p.id });
		} else if (p.status === "sent") {
			const stalled = p.sentAt && Date.now() - Date.parse(p.sentAt) >= 3 * 86_400_000;
			todos.push({
				icon: "hourglass_top",
				text: <>{p.company}の回答待ちです。{stalled ? "返信が止まっています。フォローを送れます。" : "返信が止まったらフォローを送れます。"}</>,
				label: "ログを開く",
				to: "logs",
				projectId: p.id,
			});
		}
	}
	for (const b of d.belowTarget.slice(0, 2)) {
		todos.push({ icon: "warning", text: <>{b.company}（{b.title}）の実質時給 {yen(b.rate)} が目標を下回っています。条件の再調整を検討しましょう。</>, label: "時給診断へ", to: "alert", projectId: b.id });
	}
	if (d.freeHours >= 10) {
		todos.push({ icon: "redeem", text: <>無料対応が累計{d.freeHours}時間（{yen(d.freeValue)}相当）です。有償化を提案しましょう。</>, label: "無料対応を見る", to: "free" });
	}
	for (const f of d.pendingFeedback) {
		todos.push({ icon: "notifications_active", text: <>{f.title}（{f.company}）の実績評価が未入力です。</>, label: "1タップで評価", to: "done", projectId: f.id });
	}

	// 月別チャート（直近6ヶ月）
	const rates = d.rateHistory;
	const maxRate = Math.max(1, ...rates);
	const now = new Date();
	const monthLabel = (i: number) => `${new Date(now.getFullYear(), now.getMonth() - (rates.length - 1 - i), 1).getMonth() + 1}月`;

	// アクティビティ（回答・Muse の操作）
	const activity = projects
		.flatMap((p) => p.logs.filter((l) => l.kind === "client_answered" || l.actor === "muse").map((l) => ({ p, l })))
		.sort((a, b) => b.l.createdAt.localeCompare(a.l.createdAt))
		.slice(0, 3);
	const pendingFb = d.pendingFeedback[0];

	return (
		<section id="v-dash">
			<div className="grid g4 dashboard-kpis" style={{ marginBottom: 20 }}>
				<div className="kpi">
					<h3>
						<Icon name="payments" /> 直近の実質時給
					</h3>
					<div className="v" id="k1">{d.latestRate !== null ? yen(d.latestRate) : "—（未受注）"}</div>
				</div>
				<div className="kpi">
					<h3>
						<Icon name="check_circle" /> 進行中の案件
					</h3>
					<div className="v" id="k2">{d.activeCount}</div>
				</div>
				<div className="kpi">
					<h3>
						<Icon name="fact_check" /> 条件確認URL回答率
					</h3>
					<div className="v" id="k3">{d.answerRate !== null ? `${d.answerRate}%` : "—"}</div>
				</div>
				<div className="kpi">
					<h3>
						<Icon name="tune" /> 個人補正係数
					</h3>
					<div className="v" id="k4">
						{d.coef.toFixed(2)}x<em className="r" id="kCoef">{d.coefLearned ? "学習済み" : "初期値"}</em>
					</div>
				</div>
			</div>
			<div className="dashboard-workspace">
				<div className="card" id="todoCard" style={{ marginBottom: 20 }}>
					<h2>次に対応すること</h2>
					<div id="todoList">
						{todos.length === 0 && (
							<div style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: "1px solid var(--line)", fontSize: 14, color: "var(--mute)" }}>
								<span style={{ fontSize: 20 }}><Icon name="check_circle" /></span>
								<span style={{ flex: 1 }}>いま対応が必要なことはありません。</span>
							</div>
						)}
						{todos.map((t, i) => (
							<div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 0", borderTop: "1px solid var(--line)", fontSize: 14 }}>
								<span style={{ fontSize: 20 }}><Icon name={t.icon} /></span>
								<span style={{ flex: 1 }}>{t.text}</span>
								<button className="btn ghost" onClick={() => go(t.to, t.projectId)}>{t.label}</button>
							</div>
						))}
					</div>
				</div>
				<div className="grid g2" id="dashRow" style={{ marginBottom: 20, gridTemplateColumns: user.hasHistory ? "1fr 1fr 1fr" : "1fr 1fr" }}>
					<div className="card" id="runway">
						<h3>
							<Icon name="account_balance_wallet" /> 資金の見通し
						</h3>
						<div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{months >= 24 ? "余裕あり" : `あと約${months.toFixed(1)}ヶ月`}</div>
						<div className="bar" style={{ marginTop: 14 }}>
							<i style={{ width: `${incomeShare}%`, background: "var(--green)" }} />
							<i style={{ width: `${Math.max(0, 100 - incomeShare)}%`, background: "#f0b3b5" }} />
						</div>
						<div style={{ fontSize: 13, color: "#59607a", lineHeight: 1.9 }}>
							貯金 {yen(user.savings)}／月の支出 {yen(user.monthlyCost)}／今月の売上 {yen(user.monthlyIncome)}
							<br />
							目標時給 {yen(user.targetHourly)} で月 <b>{breakEven.toFixed(0)}時間</b> の有償稼働が必要です。
							<br />
							<small style={{ color: "var(--mute)" }}>※支出と貯金は設定値（デモ）。Muse には渡しません。</small>
						</div>
					</div>
					{user.hasHistory && rates.length > 0 && (
						<div className="card" id="chartCard">
							<h3>月別 実質時給の推移</h3>
							<div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{yen(rates[rates.length - 1] ?? 0)}</div>
							<div className="chart">
								{rates.map((r, i) => (
									<div className={i === rates.length - 1 ? "hi" : undefined} key={i} style={{ height: `${Math.max(8, Math.round((r / maxRate) * 78))}%` }}>
										<small>{monthLabel(i)}</small>
									</div>
								))}
							</div>
							<div style={{ height: 14 }} />
						</div>
					)}
					<div className="card hero">
						<span className="tag">NEW</span>
						<h2>新しい案件の相談</h2>
						<p>打診テキストを貼るだけで、リスク診断と条件確認URLを即時発行します。</p>
						<button className="btn w" onClick={() => go("chat")}>新規案件を相談する</button>
					</div>
				</div>
			</div>
			{user.hasHistory && (
				<div className="grid g2b" id="histRow">
					<div className="card">
						<h2>アクティビティ</h2>
						{activity.length === 0 && <p style={{ fontSize: 14, color: "var(--mute)" }}>まだアクティビティはありません。</p>}
						{activity.map(({ p, l }) => (
							<p key={l.id} style={{ fontSize: 14, lineHeight: 1.8, marginBottom: 14 }}>
								<Icon name={l.kind === "client_answered" ? "check_circle" : "smartphone"} />{" "}
								{l.kind === "client_answered" ? (
									<>
										<b>{p.company}</b>が条件確認URLに回答しました
									</>
								) : (
									<>
										<b>Muse</b>が「{p.title}（{p.company}）」を操作しました
									</>
								)}
								<br />
								<small style={{ color: "var(--mute)" }}>{fmtDateTime(l.createdAt)}</small>
							</p>
						))}
					</div>
					<div className="card">
						<h2>実績評価待ち</h2>
						{pendingFb ? (
							<>
								<p style={{ fontSize: 14, marginBottom: 14 }}>{pendingFb.title}（{pendingFb.company}）の納品予定日が過ぎました。</p>
								<button className="btn" onClick={() => go("done", pendingFb.id)}>1タップで評価する</button>
							</>
						) : (
							<p style={{ fontSize: 14, color: "var(--mute)" }}>いま評価待ちの案件はありません。</p>
						)}
					</div>
				</div>
			)}
			{free.length === 0 && null}
		</section>
	);
}
