/** In-memory fallback so private/restricted storage still keeps a working session token. */
let memoryToken: string | null = null;

export function getAuthToken(): string | null {
	try {
		const stored = window.localStorage.getItem("token");
		memoryToken = stored;
		return stored;
	} catch {
		// Fall back to in-memory token when localStorage is blocked.
		return memoryToken;
	}
}

export function setAuthToken(token: string | null): void {
	memoryToken = token;
	try {
		if (token === null) {
			if (typeof window.localStorage.removeItem === "function") {
				window.localStorage.removeItem("token");
			} else {
				window.localStorage.setItem("token", "");
			}
		} else {
			window.localStorage.setItem("token", token);
		}
	} catch {
		// The token still lives in memory for this session; only persistence is lost.
	}
}
