import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { useStore } from "./store.tsx";

interface Persona {
	id: string;
	name: string;
	avatar: string;
	job: string;
}

export function Login({ notice }: { notice?: string }) {
	const { refresh, go } = useStore();
	const [personas, setPersonas] = useState<Persona[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		api
			.get<{ personas: Persona[] }>("/api/auth/personas")
			.then((r) => setPersonas(r.personas))
			.catch(() => setError("ユーザー一覧を読み込めませんでした。時間をおいて再読み込みしてください。"));
	}, []);

	const login = async (id: string) => {
		setBusy(id);
		setError("");
		try {
			await api.post("/api/auth/login", { userId: id });
			await refresh();
			go("dash");
		} catch (e) {
			setError(e instanceof Error ? e.message : "ログインできませんでした");
		} finally {
			setBusy(null);
		}
	};

	return (
		<div className="login-page">
			<div className="login-card">
				<div className="logo login-logo">
					<b>PG</b>
					<span>プロミス・ガード</span>
				</div>
				<h1 className="login-title">デモ用ログイン</h1>
				{notice && <p className="login-notice">{notice}</p>}
				<p className="login-lead">新卒経営者・フリーランスの「安請け合い」を水際で防ぐ。ハッカソン用の簡易ログインです。使うペルソナを選んでください。</p>
				<div className="login-list">
					{personas.map((p) => (
						<button className="login-persona" disabled={busy !== null} key={p.id} onClick={() => void login(p.id)} type="button">
							<span className="av">{p.avatar}</span>
							<span className="login-persona-text">
								<b>{p.name}</b>
								<small>{p.job}</small>
							</span>
						</button>
					))}
				</div>
				{error && <p className="login-error">{error}</p>}
				<p className="login-note">PC ではこの画面から直接、スマホでは Muse を通して使えます。Muse に渡す権限は、ログイン後の「Muse連携」で管理します。</p>
			</div>
		</div>
	);
}
