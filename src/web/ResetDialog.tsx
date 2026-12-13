import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api.ts";
import { useStore } from "./store.tsx";
import { Icon } from "./ui.tsx";

/** 調整.html のデータ（初期データ）に戻す。テストのあとに、何度でもやり直せる。 */
export function ResetDialog({ onClose }: { onClose: () => void }) {
	const { state, refresh, go, select, setChatProjectId, toast } = useStore();
	const [scope, setScope] = useState<"me" | "all">("me");
	const [includeMuse, setIncludeMuse] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const cancelRef = useRef<HTMLButtonElement>(null);
	const name = state?.user.name ?? "このユーザー";

	useEffect(() => {
		cancelRef.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape" && !busy) onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [busy, onClose]);

	const submit = async () => {
		setBusy(true);
		setError("");
		try {
			await api.post("/api/demo/reset", { scope, includeMuse });
			select(null);
			setChatProjectId(null);
			await refresh();
			go("dash");
			toast("初期状態に戻しました");
			onClose();
		} catch (e) {
			setError(e instanceof ApiError ? e.message : "初期化できませんでした");
			setBusy(false);
		}
	};

	return (
		<div className="modal-backdrop" onClick={() => !busy && onClose()}>
			<div aria-labelledby="resetTitle" aria-modal="true" className="modal" onClick={(e) => e.stopPropagation()} role="dialog">
				<h2 id="resetTitle">
					<Icon name="restart_alt" /> デモデータを初期状態に戻す
				</h2>
				<p className="modal-lead">調整.html のデータ（ペルソナ・案件・合意ログ・無料対応・補正係数）を登録し直します。テスト中に作った案件・評価・無料対応の記録は、すべて消えます。</p>

				<fieldset className="modal-group">
					<legend>戻す範囲</legend>
					<label className="choice">
						<input checked={scope === "me"} name="scope" onChange={() => setScope("me")} type="radio" />
						<span>
							<span>
								<b>{name}</b> のデータだけ
							</span>
							<small>ほかのペルソナのデータには触れません。</small>
						</span>
					</label>
					<label className="choice">
						<input checked={scope === "all"} name="scope" onChange={() => setScope("all")} type="radio" />
						<span>
							<b>4人のペルソナすべて</b>
							<small>デモ用のデータを、最初の状態にそろえます。</small>
						</span>
					</label>
				</fieldset>

				<label className="choice choice-check">
					<input checked={includeMuse} onChange={(e) => setIncludeMuse(e.target.checked)} type="checkbox" />
					<span>
						<b>Muse の接続設定（トークン・権限・操作履歴）も初期化する</b>
						<small>
							チェックしない場合、スマホの Muse はそのまま使い続けられます（承認待ちだけ取り消されます）。チェックすると、トークンが失効して権限も初期値（読み取りと案件作成のみ許可）に戻り、Muse の接続をやり直す必要があります。
						</small>
					</span>
				</label>

				{error && (
					<p className="form-error" role="alert">
						{error}
					</p>
				)}
				<div className="modal-actions">
					<button className="btn ghost" disabled={busy} onClick={onClose} ref={cancelRef} type="button">
						キャンセル
					</button>
					<button className="btn red" disabled={busy} onClick={() => void submit()} type="button">
						{busy ? "戻しています…" : "初期状態に戻す"}
					</button>
				</div>
			</div>
		</div>
	);
}
