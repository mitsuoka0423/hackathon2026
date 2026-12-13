export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
	) {
		super(message);
	}
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(path, {
		method,
		credentials: "same-origin",
		headers: {
			...(body !== undefined ? { "content-type": "application/json" } : {}),
			// 同一オリジンの fetch だけが付けられる独自ヘッダー（CSRF 対策）
			"x-pg-csrf": "1",
		},
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});
	const data = (await res.json().catch(() => ({}))) as { error?: string };
	if (!res.ok) {
		if (res.status === 401) window.dispatchEvent(new Event("pg:unauthorized"));
		throw new ApiError(data.error ?? "エラーが発生しました", res.status);
	}
	return data as T;
}

export const api = {
	get: <T>(path: string) => request<T>("GET", path),
	post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
	put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
	del: <T>(path: string) => request<T>("DELETE", path),
};
