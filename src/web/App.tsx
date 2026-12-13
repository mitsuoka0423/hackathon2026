import { useEffect, useRef, useState } from "react";
import { api } from "./api.ts";
import { ApprovalPage } from "./ApprovalPage.tsx";
import { Login } from "./Login.tsx";
import { ResetDialog } from "./ResetDialog.tsx";
import { StoreProvider, useStore } from "./store.tsx";
import type { View } from "./store.tsx";
import { Icon } from "./ui.tsx";
import { Alert } from "./views/Alert.tsx";
import { Chat } from "./views/Chat.tsx";
import { Dashboard } from "./views/Dashboard.tsx";
import { Done } from "./views/Done.tsx";
import { Free } from "./views/Free.tsx";
import { Logs } from "./views/Logs.tsx";
import { Muse } from "./views/Muse.tsx";

const TITLES: Record<View, [string, string]> = {
	dash: ["ダッシュボード", "案件の状況と次のアクションを確認"],
	chat: ["AI営業事務", "打診内容を整理し、確認事項を明確にする"],
	logs: ["案件・合意ログ", "条件確認とやり取りの履歴を確認"],
	alert: ["時給診断", "見積もり条件と実質時給を確認"],
	free: ["無料・テスト対応", "無償対応の時間と価値を確認"],
	done: ["完了評価", "稼働実績を次の見積もりに反映"],
	muse: ["Muse連携", "スマホの Muse に渡す権限を管理"],
};

const NAV: Array<{ v: View; label: string; icon: string }> = [
	{ v: "dash", label: "ダッシュボード", icon: "dashboard" },
	{ v: "chat", label: "AI営業事務", icon: "forum" },
	{ v: "logs", label: "案件・合意ログ", icon: "fact_check" },
	{ v: "alert", label: "時給診断", icon: "warning" },
	{ v: "free", label: "無料・テスト対応", icon: "redeem" },
	{ v: "done", label: "完了評価", icon: "task_alt" },
	{ v: "muse", label: "Muse連携", icon: "smartphone" },
];

export function App() {
	return (
		<StoreProvider>
			<Gate />
		</StoreProvider>
	);
}

/** Muse が返す承認画面への直リンク（/approvals/<ID>） */
const approvalIdFromPath = (): string | undefined => /^\/approvals\/([0-9a-f-]{36})\/?$/i.exec(location.pathname)?.[1];

function Gate() {
	const { state, booting, loggedOut, toastMessage, toastShown } = useStore();
	const approvalId = approvalIdFromPath();
	return (
		<>
			{state ? (
				approvalId ? <ApprovalPage id={approvalId} /> : <Shell />
			) : booting && !loggedOut ? (
				<div className="boot">読み込み中…</div>
			) : (
				<Login notice={approvalId ? "Muse からの承認依頼を開くには、ログインが必要です。ログインすると、その承認画面が開きます。" : undefined} />
			)}
			<div className={`toast${toastShown ? " show" : ""}`} id="toast" role="status" aria-live="polite">
				{toastMessage}
			</div>
		</>
	);
}

function Shell() {
	const { state, view, go, logout, switchPersona } = useStore();
	const [collapsed, setCollapsed] = useState(true);
	const [mobileOpen, setMobileOpen] = useState(false);
	const [resetOpen, setResetOpen] = useState(false);
	const [personas, setPersonas] = useState<Array<{ id: string; name: string; job: string }>>([]);
	const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
	const tipRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		void api.get<{ personas: Array<{ id: string; name: string; job: string }> }>("/api/auth/personas").then((r) => setPersonas(r.personas));
	}, []);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				setMobileOpen(false);
				setTip(null);
			}
		};
		const onResize = () => {
			if (window.innerWidth > 760) setMobileOpen(false);
			setTip(null);
		};
		window.addEventListener("keydown", onKey);
		window.addEventListener("resize", onResize);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("resize", onResize);
		};
	}, []);
	// モバイルのメニューが開いている間は、背面のスクロールと入力を止める
	useEffect(() => {
		document.body.classList.toggle("mobile-nav-open", mobileOpen);
	}, [mobileOpen]);

	if (!state) return null;
	const { user, projects, free, pendingApprovals } = state;
	const [title, description] = TITLES[view];
	const freeHours = free.reduce((s, f) => s + f.hours, 0);
	const badge = (v: View): string | null => {
		if (v === "logs") return projects.length ? String(projects.length) : null;
		if (v === "free") return freeHours > 0 ? `${freeHours}h` : null;
		if (v === "muse") return pendingApprovals > 0 ? String(pendingApprovals) : null;
		if (v === "done") return state.dashboard.pendingFeedback.length ? String(state.dashboard.pendingFeedback.length) : null;
		return null;
	};

	const showTip = (el: HTMLElement, label: string) => {
		if (!collapsed || window.matchMedia("(max-width:760px)").matches) return setTip(null);
		const rect = el.getBoundingClientRect();
		setTip({ label, top: rect.top + rect.height / 2, left: rect.right + 12 });
	};

	const toggleSidebar = () => {
		if (window.matchMedia("(max-width: 760px)").matches) return setMobileOpen(false);
		setCollapsed((c) => !c);
		setTip(null);
	};

	return (
		<>
			<div aria-hidden="true" className="sidebar-backdrop" id="sidebarBackdrop" onClick={() => setMobileOpen(false)} />
			<div className={`app-layout${collapsed ? " sidebar-collapsed" : ""}${mobileOpen ? " mobile-nav-open" : ""}`} id="userApp">
				<header aria-label="アプリの共通ヘッダー" className="workapp-global-header">
					<div className="workapp-brand">
						<span className="workapp-brand-mark">PG</span>
						<span className="workapp-brand-title">プロミス・ガード</span>
					</div>
					<div className="workapp-header-context">
						<span>ワークスペース</span>
						<strong>案件管理</strong>
					</div>
					<div className="top">
						<div className="top-left">
							<button
								aria-expanded={mobileOpen}
								aria-label={mobileOpen ? "メニューを閉じる" : "メニューを開く"}
								className="mobile-nav-btn"
								id="mobileNavBtn"
								onClick={() => {
									setMobileOpen((o) => !o);
									setTip(null);
								}}
								type="button"
							>
								<Icon className="mobile-menu-icon" name="menu" />
							</button>
							<div className="search">
								<Icon name="search" /> 案件を検索
							</div>
						</div>
						<div className="user">
							<div>
								<select
									aria-label="ユーザーを切り替え（デモ）"
									id="persona"
									onChange={(e) => void switchPersona(e.target.value)}
									style={{ width: "auto", padding: "7px 10px", fontWeight: 700 }}
									value={user.id}
								>
									{personas.map((p) => (
										<option key={p.id} value={p.id}>
											{p.name}
										</option>
									))}
								</select>
								<small id="uJob" style={{ display: "block", marginTop: 3, paddingLeft: 4 }}>
									{user.job}
								</small>
							</div>
							<div className="av" id="avatar">
								{user.avatar}
							</div>
						</div>
					</div>
				</header>
				<aside aria-label="メインナビゲーション" id="sidebar">
					<div className="sidebar-head">
						<div className="logo">
							<b>PG</b>
							<span className="logo-name">プロミス・ガード</span>
						</div>
						<button
							aria-controls="sidebar"
							aria-expanded={!collapsed}
							aria-label={collapsed ? "メニューを展開" : "メニューを収納"}
							className="sidebar-toggle"
							id="sidebarToggle"
							onClick={toggleSidebar}
							title={collapsed ? "メニューを展開" : "メニューを収納"}
							type="button"
						>
							<Icon className="sidebar-toggle-menu sidebar-icon-when-expanded" name="menu_open" />
							<Icon className="sidebar-toggle-menu sidebar-icon-when-collapsed" name="menu" />
							<Icon className="sidebar-icon-mobile" name="close" />
							<span className="sidebar-toggle-label">{collapsed ? "メニューを展開" : "メニューを収納"}</span>
						</button>
					</div>
					<div className="sidebar-caption">メニュー</div>
					<nav aria-label="ページ" className="sidebar-nav">
						{NAV.map((n) => {
							const b = badge(n.v);
							return (
								<button
									aria-current={view === n.v ? "page" : undefined}
									aria-label={n.label}
									className={`nav${view === n.v ? " on" : ""}`}
									data-v={n.v}
									key={n.v}
									onBlur={() => setTip(null)}
									onClick={() => {
										go(n.v);
										setMobileOpen(false);
										setTip(null);
									}}
									onFocus={(e) => showTip(e.currentTarget, n.label)}
									onMouseEnter={(e) => showTip(e.currentTarget, n.label)}
									onMouseLeave={() => setTip(null)}
									type="button"
								>
									<Icon className="nav-icon" name={n.icon} />
									<span className="nav-label">{n.label}</span>
									{b ? <span aria-label={`件数 ${b}`} className="badge">{b}</span> : null}
								</button>
							);
						})}
					</nav>
					<div className="sidebar-bottom">
						<span className="sidebar-bottom-mark" />
						<span className="sidebar-bottom-text">プロジェクト管理デモ</span>
					</div>
					<button className="sidebar-logout" onClick={() => setResetOpen(true)} title="デモデータを初期状態に戻す" type="button">
						<Icon name="restart_alt" />
						<span className="nav-label">デモデータを初期化</span>
					</button>
					<button className="sidebar-logout" onClick={() => void logout()} title="ログアウト" type="button">
						<Icon name="logout" />
						<span className="nav-label">ログアウト</span>
					</button>
				</aside>
				<main>
					<div className="workapp-page-bar">
						<div aria-live="polite" className="workspace-heading" id="workspaceHeading">
							<h1 id="workspaceTitle">{title}</h1>
							<p id="workspaceDescription">{description}</p>
							<span aria-hidden="true" className="workspace-heading-rule" />
						</div>
						<button className="workapp-new-action" onClick={() => go("chat")} type="button">
							＋ 新規案件を相談
						</button>
					</div>
					{view === "dash" && <Dashboard />}
					{view === "chat" && <Chat />}
					{view === "logs" && <Logs />}
					{view === "alert" && <Alert />}
					{view === "free" && <Free />}
					{view === "done" && <Done />}
					{view === "muse" && <Muse />}
				</main>
			</div>
			{resetOpen && <ResetDialog onClose={() => setResetOpen(false)} />}
			{tip && (
				<div
					aria-hidden="true"
					className="collapsed-nav-tooltip is-visible"
					ref={tipRef}
					role="tooltip"
					style={{ left: tip.left, top: tip.top, transform: "translateY(-50%)" }}
				>
					{tip.label}
				</div>
			)}
		</>
	);
}
