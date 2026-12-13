import { useState } from "react";
import { BASE_COEF, FEEDBACK_LABEL } from "../../shared/domain.ts";
import type { Feedback } from "../../shared/domain.ts";
import { api, ApiError } from "../api.ts";
import { useStore } from "../store.tsx";
import { Icon } from "../ui.tsx";

const CHOICES: Array<{ f: Feedback; icon: string }> = [
	{ f: "ease", icon: "sentiment_satisfied" },
	{ f: "planned", icon: "thumb_up" },
	{ f: "over", icon: "priority_high" },
];

export function Done() {
	const { state, refresh, toast, selectedId } = useStore();
	const { user, projects, dashboard } = state!;
	const pending = dashboard.pendingFeedback;
	const [chosenId, setChosenId] = useState<string | undefined>();
	const target = pending.find((p) => p.id === chosenId) ?? pending.find((p) => p.id === selectedId) ?? pending[0];
	const project = projects.find((p) => p.id === target?.id);
	const [picked, setPicked] = useState<Feedback | null>(null);
	const [busy, setBusy] = useState(false);

	const coef = project ? (user.coefs[project.type] ?? BASE_COEF[project.type]) : dashboard.coef;

	const rate = async (f: Feedback) => {
		if (!project || busy) return;
		setBusy(true);
		try {
			await api.post(`/api/projects/${project.id}/feedback`, { feedback: f });
			setPicked(f);
			await refresh();
			toast("補正係数を反映しました → 次回の見積もりに適用");
		} catch (e) {
			toast(e instanceof ApiError ? e.message : "評価を記録できませんでした");
		} finally {
			setBusy(false);
		}
	};

	return (
		<section id="v-done">
			<div className="card review-panel">
				<div className="review-head">
					<div className="review-heading">
						<h2>案件の振り返り</h2>
						<p className="review-case">{project ? `${project.title}（${project.company}）` : "評価待ちの案件はありません"}</p>
					</div>
					<span aria-live="polite" className="review-status" id="reviewStatus">
						{picked ? `直近の評価：${FEEDBACK_LABEL[picked]}` : "未選択"}
					</span>
				</div>
				<div className="review-intro">
					<h3 className="review-question">実際の稼働はいかがでしたか？</h3>
					<p className="review-description">次回の見積もり係数に自動反映されます。</p>
					{pending.length > 1 && (
						<div className="review-picker">
							{pending.map((p) => (
								<button className={`btn ghost${p.id === target?.id ? " is-active" : ""}`} key={p.id} onClick={() => setChosenId(p.id)} type="button">
									{p.title}（{p.company}）
								</button>
							))}
						</div>
					)}
				</div>
				<div aria-label="案件の振り返り評価" className="rate review-choices" role="group">
					{CHOICES.map((c) => (
						<button
							aria-pressed={picked === c.f}
							className={`review-choice${picked === c.f ? " is-selected" : ""}`}
							disabled={!project || busy}
							key={c.f}
							onClick={() => void rate(c.f)}
							type="button"
						>
							<Icon name={c.icon} />
							<span className="review-choice-label">{FEEDBACK_LABEL[c.f]}</span>
						</button>
					))}
				</div>
				<div className="review-coefficient">
					<span className="review-coefficient-label">現在の個人補正係数{project ? `（${project.type}）` : ""}</span>
					<div className="review-coefficient-value">
						<b id="coefNow">{coef.toFixed(2)}</b>
						<span>倍</span>
					</div>
					<small className="review-coefficient-range">範囲 1.0〜3.0</small>
					<p className="review-impact-note">選択した評価によって係数が更新され、次の見積もり・時給診断に反映されます。</p>
				</div>
			</div>
		</section>
	);
}
