import axios, { type AxiosError, type AxiosRequestConfig } from "axios";
import { timeoutSignal } from "@/util/timeout-signal";
import { getAuthToken, setAuthToken } from "@/util/token";

const baseURL = `${(import.meta.env.OTT_BASE_URL as string | undefined) ?? ""}/api`;

/** Same-origin API root, for callers that need a URL string instead of an axios call. */
export const API_BASE_URL = baseURL;

export const API = axios.create({
	baseURL,
	headers: {
		"Content-Type": "application/json",
	},
});

// Axios skips transformRequest for bodyless requests (GET/HEAD), so the bearer token must
// be attached in a request interceptor or authenticated GETs would silently run as guests.
API.interceptors.request.use(config => {
	const token = getAuthToken();
	if (token && !config.headers?.Authorization) {
		config.headers.set("Authorization", `Bearer ${token}`);
	}
	return config;
});

/** Logging in or registering can legitimately return 401; those are not expired sessions. */
const AUTH_ENDPOINTS = ["/user/login", "/user/register", "/auth/"];

/**
 * Server error names that mean the stored token itself is unusable. A 401 with any other
 * name is business logic (a room password check, for one) and must not be refreshed or
 * replayed — replaying the room password POST would both count the attempt twice and
 * silently replace a logged-in visitor's token with a fresh guest one.
 */
const TOKEN_ERROR_NAMES = new Set(["MissingToken", "InvalidTokenException"]);

interface RetriableConfig extends AxiosRequestConfig {
	_ottRetried?: boolean;
}

let onSessionExpired: (() => void) | undefined;

export function setSessionExpiredHandler(handler?: () => void) {
	onSessionExpired = handler;
}

let pendingTokenRefresh: Promise<string | null> | null = null;

async function refreshAuthToken(): Promise<string | null> {
	if (pendingTokenRefresh) {
		return pendingTokenRefresh;
	}
	pendingTokenRefresh = (async () => {
		try {
			// A bare client: this request must not run through the interceptor below. Send the
			// current token when there is one so the server reuses a still-valid session
			// instead of always minting a new guest token.
			const current = getAuthToken();
			const response = await axios.get<{ token?: unknown }>(`${baseURL}/auth/grant`, {
				signal: timeoutSignal(8000),
				timeout: 8000,
				headers: current ? { Authorization: `Bearer ${current}` } : undefined,
			});
			if (current !== getAuthToken()) {
				return null;
			}
			const token = response.data?.token;
			if (typeof token === "string" && token.length > 0) {
				setAuthToken(token);
				return token;
			}
		} catch (error) {
			console.warn("Could not refresh the auth token", error);
		}
		return null;
	})();
	try {
		const token = await pendingTokenRefresh;
		// Only the owner of the shared refresh reports expiry, once for all waiting requests.
		if (token === null) {
			try {
				onSessionExpired?.();
			} catch (error) {
				// A broken notice must not replace the original 401 with a handler error.
				console.warn("Could not report the expired session", error);
			}
		}
		return token;
	} finally {
		pendingTokenRefresh = null;
	}
}

/**
 * A 401 usually means the stored token expired. Refresh it once and replay the request;
 * if that is not possible, say so without navigating away from what the user was doing.
 */
API.interceptors.response.use(
	response => response,
	async (error: AxiosError) => {
		const config = error.config as RetriableConfig | undefined;
		const url = config?.url ?? "";
		const isAuthEndpoint = AUTH_ENDPOINTS.some(endpoint => url.startsWith(endpoint));
		if (error.response?.status !== 401 || !config || config._ottRetried || isAuthEndpoint) {
			return Promise.reject(error);
		}
		const errorName = (error.response.data as { error?: { name?: unknown } } | undefined)?.error
			?.name;
		if (typeof errorName !== "string" || !TOKEN_ERROR_NAMES.has(errorName)) {
			return Promise.reject(error);
		}
		config._ottRetried = true;
		const token = await refreshAuthToken();
		if (token === null) {
			return Promise.reject(error);
		}
		config.headers = {
			...config.headers,
			Authorization: `Bearer ${token}`,
		} as AxiosRequestConfig["headers"];
		// The body was already serialized by the first attempt.
		config.transformRequest = [data => data];
		return API.request(config);
	},
);
