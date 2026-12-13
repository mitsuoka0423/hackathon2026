import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { StateDTO } from "../shared/domain.ts";
import { api } from "./api.ts";

export type View = "dash" | "chat" | "logs" | "alert" | "free" | "done" | "muse";
const VIEWS: View[] = ["dash", "chat", "logs", "alert", "free", "done", "muse"];

interface Store {
	state: StateDTO | null;
	booting: boolean;
	refresh: () => Promise<void>;
	view: View;
	go: (v: View, projectId?: string) => void;
	selectedId: string | null;
	select: (id: string | null) => void;
	chatProjectId: string | null;
	setChatProjectId: (id: string | null) => void;
	toast: (message: string) => void;
	toastMessage: string;
	toastShown: boolean;
	loggedOut: boolean;
	logout: () => Promise<void>;
	switchPersona: (userId: string) => Promise<void>;
}

const StoreContext = createContext<Store>(null as unknown as Store);
export const useStore = (): Store => useContext(StoreContext);

const viewFromHash = (): View => {
	const h = location.hash.replace(/^#/, "") as View;
	return VIEWS.includes(h) ? h : "dash";
};

export function StoreProvider({ children }: { children: ReactNode }) {
	const [state, setState] = useState<StateDTO | null>(null);
	const [booting, setBooting] = useState(true);
	const [loggedOut, setLoggedOut] = useState(false);
	const [view, setView] = useState<View>(viewFromHash);
	const [selectedId, select] = useState<string | null>(null);
	const [chatProjectId, setChatProjectId] = useState<string | null>(null);
	const [toastMessage, setToastMessage] = useState("");
	const [toastShown, setToastShown] = useState(false);
	const timer = useRef<number | undefined>(undefined);

	const refresh = useCallback(async () => {
		try {
			setState(await api.get<StateDTO>("/api/me/state"));
			setLoggedOut(false);
		} catch {
			/* 401 は pg:unauthorized で処理する */
		} finally {
			setBooting(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
		const onUnauthorized = () => {
			setState(null);
			setLoggedOut(true);
			setBooting(false);
		};
		window.addEventListener("pg:unauthorized", onUnauthorized);
		// クライアントの回答や、スマホの Muse からの操作を拾うため、見えている間は定期的に取り直す
		const poll = window.setInterval(() => {
			if (document.visibilityState === "visible") void refresh();
		}, 8000);
		const onHash = () => setView(viewFromHash());
		window.addEventListener("hashchange", onHash);
		return () => {
			window.removeEventListener("pg:unauthorized", onUnauthorized);
			window.removeEventListener("hashchange", onHash);
			window.clearInterval(poll);
		};
	}, [refresh]);

	const go = useCallback(
		(v: View, projectId?: string) => {
			if (projectId) select(projectId);
			setView(v);
			if (location.hash !== `#${v}`) history.replaceState(null, "", `#${v}`);
			window.scrollTo({ top: 0 });
			// 画面を移るときに最新の状態を取り直す（クライアントの回答や Muse の操作を取りこぼさない）
			void refresh();
		},
		[refresh],
	);

	const toast = useCallback((message: string) => {
		setToastMessage(message);
		setToastShown(true);
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => setToastShown(false), 2200);
	}, []);

	const logout = useCallback(async () => {
		await api.post("/api/auth/logout");
		setState(null);
		setLoggedOut(true);
		select(null);
		setChatProjectId(null);
	}, []);

	const switchPersona = useCallback(
		async (userId: string) => {
			await api.post("/api/auth/login", { userId });
			select(null);
			setChatProjectId(null);
			setBooting(true);
			await refresh();
			go("dash");
		},
		[refresh, go],
	);

	const value = useMemo<Store>(
		() => ({ state, booting, refresh, view, go, selectedId, select, chatProjectId, setChatProjectId, toast, toastMessage, toastShown, loggedOut, logout, switchPersona }),
		[state, booting, refresh, view, go, selectedId, chatProjectId, toast, toastMessage, toastShown, loggedOut, logout, switchPersona],
	);
	return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
