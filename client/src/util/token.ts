import type { FullOTTStoreState } from "../store";
import type { Store } from "vuex";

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
			window.localStorage.removeItem("token");
		} else {
			window.localStorage.setItem("token", token);
		}
	} catch {
		// The token still lives in memory for this session; only persistence is lost.
	}
}

function hasStoredToken(): boolean {
	return Boolean(getAuthToken()?.trim());
}

const RETRY_INTERVAL_MS = 3000;
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Wait until the browser holds an auth token, actively re-requesting one while we wait.
 *
 * A single failed /api/auth/grant used to wedge the room page forever: the old promise
 * only resolved when a token was written, never rejected, and nothing ever retried the
 * grant — leaving the page on "connecting..." with no websocket and no error. Now the
 * wait is bounded, grants are retried while we wait, and the timeout rejects so the
 * caller can show an error and try again.
 */
export async function waitForToken(
	store: Store<FullOTTStoreState>,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<void> {
	if (hasStoredToken()) {
		return;
	}
	const deadline = Date.now() + timeoutMs;
	let lastError: unknown;
	while (!hasStoredToken()) {
		if (Date.now() >= deadline) {
			throw new Error(
				`Timed out waiting for an auth token${lastError ? `: ${String(lastError)}` : ""}`,
			);
		}
		try {
			await store.dispatch("users/getNewToken");
		} catch (e) {
			// Rate limits, tunnel blips, cold servers: keep trying until the deadline.
			lastError = e;
		}
		if (hasStoredToken()) {
			return;
		}
		await new Promise(resolve => setTimeout(resolve, RETRY_INTERVAL_MS));
	}
}
