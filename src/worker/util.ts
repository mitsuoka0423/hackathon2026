export const nowIso = (): string => new Date().toISOString();
export const addMinutes = (iso: string, minutes: number): string =>
	new Date(Date.parse(iso) + minutes * 60_000).toISOString();
export const addDays = (iso: string, days: number): string => addMinutes(iso, days * 24 * 60);
export const uid = (): string => crypto.randomUUID();

const toHex = (buf: ArrayBuffer): string =>
	[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(value: string): Promise<string> {
	return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

/** URL セーフなランダム文字列（バイト数 × 8 ビットのエントロピー） */
export function randomToken(bytes = 32): string {
	const arr = crypto.getRandomValues(new Uint8Array(bytes));
	return btoa(String.fromCharCode(...arr)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 長さ固定の比較（トークンのタイミング攻撃対策） */
export function safeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
	if (!raw) return fallback;
	try {
		return JSON.parse(raw) as T;
	} catch {
		return fallback;
	}
}

export const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + "…" : s);
