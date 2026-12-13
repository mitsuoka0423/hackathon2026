import type { ReactNode } from "react";
import { ICON_SHAPES } from "./icon-shapes.ts";

export function Icon({ name, className = "" }: { name: string; className?: string }) {
	return (
		<svg
			aria-hidden="true"
			className={`material-symbols-outlined ms-icon ${className}`.trim()}
			fill="none"
			focusable="false"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.8"
			viewBox="0 0 24 24"
			xmlns="http://www.w3.org/2000/svg"
			dangerouslySetInnerHTML={{ __html: ICON_SHAPES[name] ?? ICON_SHAPES.fact_check ?? "" }}
		/>
	);
}

export const fmtDateTime = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString("ja-JP") : "—");

export const daysLeft = (iso: string): number => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));

/** 調整.html の copyTextFrom と同じ。クリップボード API が使えない環境では execCommand にフォールバック */
export async function copyText(value: string): Promise<boolean> {
	if (!value.trim()) return false;
	if (navigator.clipboard?.writeText && window.isSecureContext) {
		try {
			await navigator.clipboard.writeText(value);
			return true;
		} catch {
			/* fall through */
		}
	}
	const field = document.createElement("textarea");
	field.value = value;
	field.readOnly = true;
	field.setAttribute("aria-hidden", "true");
	field.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none";
	const before = document.activeElement as HTMLElement | null;
	document.body.appendChild(field);
	field.focus();
	field.select();
	field.setSelectionRange(0, field.value.length);
	let ok = false;
	try {
		ok = document.execCommand("copy");
	} catch {
		ok = false;
	}
	field.remove();
	before?.focus?.({ preventScroll: true });
	return ok;
}

export function ActorTag({ actor }: { actor: "human" | "muse" }) {
	return actor === "muse" ? <span className="actor-tag">Muse</span> : null;
}

export function Pill({ kind, children }: { kind: "ok" | "wait" | "ng" | "gray"; children: ReactNode }) {
	return <span className={`pill ${kind}`}>{children}</span>;
}
