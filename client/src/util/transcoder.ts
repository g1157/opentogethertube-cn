/**
 * Client for an optional, user-supplied external HLS remux/transcode gateway.
 * OpenTogetherTube never hardcodes any transcoder address: users provide their own
 * gateway URL (and optional bearer token) in the Emby browser settings.
 */

export const TRANSCODER_URL_STORAGE_KEY = "ott.transcoder.url";
export const TRANSCODER_TOKEN_STORAGE_KEY = "ott.transcoder.token";
export const TRANSCODER_MODE_STORAGE_KEY = "ott.transcoder.mode";

export type TranscoderMode = "auto" | "remux" | "transcode";

export interface TranscoderConfig {
	url: string;
	token: string;
	mode: TranscoderMode;
}

export interface TranscoderHealthResult {
	ok: boolean;
	service?: string;
	authRequired: boolean;
	authorized: boolean;
	modes: TranscoderMode[];
}

export interface TranscoderSessionRequest {
	sourceUrl: string;
	durationSeconds?: number;
	videoCodec?: string;
	audioCodec?: string;
	/** Absolute ffprobe/Emby stream index of the audio track to include. */
	audioStreamIndex?: number;
	mode?: TranscoderMode;
	subtitleUrl?: string;
}

export interface TranscoderSessionResult {
	sessionId: string;
	hlsUrl: string;
	subtitleUrl?: string;
	duration: number;
	mode: "remux" | "transcode";
	segmentType?: "mpegts" | "fmp4";
	videoCodec?: string;
	audioCodec?: string;
}

export class TranscoderError extends Error {
	readonly kind: "invalid" | "unauthorized" | "network" | "timeout" | "http";
	readonly status?: number;

	constructor(
		message: string,
		kind: "invalid" | "unauthorized" | "network" | "timeout" | "http",
		status?: number,
	) {
		super(message);
		this.name = "TranscoderError";
		this.kind = kind;
		this.status = status;
	}
}

const SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const TRAILING_SLASHES = /\/+$/;
const REQUEST_TIMEOUT_MS = 25_000;
const VALID_MODES = new Set<TranscoderMode>(["auto", "remux", "transcode"]);

function storageGet(key: string): string {
	try {
		return localStorage.getItem(key) ?? "";
	} catch {
		return "";
	}
}

function storageSet(key: string, value: string): void {
	try {
		if (value === "") {
			localStorage.removeItem(key);
		} else {
			localStorage.setItem(key, value);
		}
	} catch {
		// Storage may be unavailable in private browsing contexts.
	}
}

export function normalizeTranscoderUrl(input: string): string {
	const trimmed = input.trim();
	if (trimmed === "") {
		return "";
	}
	const withScheme = SCHEME_REGEX.test(trimmed) ? trimmed : `https://${trimmed}`;
	let parsed: URL;
	try {
		parsed = new URL(withScheme);
	} catch {
		throw new TranscoderError("Invalid transcoder URL", "invalid");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new TranscoderError("Transcoder URL must use http or https", "invalid");
	}
	if (parsed.username !== "" || parsed.password !== "") {
		throw new TranscoderError("Transcoder URL must not contain credentials", "invalid");
	}
	const path = parsed.pathname.replace(TRAILING_SLASHES, "");
	return parsed.origin + path;
}

export function loadTranscoderConfig(): TranscoderConfig {
	const rawMode = storageGet(TRANSCODER_MODE_STORAGE_KEY) as TranscoderMode;
	return {
		url: storageGet(TRANSCODER_URL_STORAGE_KEY),
		token: storageGet(TRANSCODER_TOKEN_STORAGE_KEY),
		mode: VALID_MODES.has(rawMode) ? rawMode : "auto",
	};
}

export function saveTranscoderConfig(config: TranscoderConfig): void {
	storageSet(TRANSCODER_URL_STORAGE_KEY, config.url.trim());
	storageSet(TRANSCODER_TOKEN_STORAGE_KEY, config.token.trim());
	storageSet(TRANSCODER_MODE_STORAGE_KEY, VALID_MODES.has(config.mode) ? config.mode : "auto");
}

function buildHeaders(token: string, jsonBody: boolean): Record<string, string> {
	const headers: Record<string, string> = {
		Accept: "application/json",
	};
	if (jsonBody) {
		headers["Content-Type"] = "application/json";
	}
	const trimmedToken = token.trim();
	if (trimmedToken !== "") {
		headers.Authorization = `Bearer ${trimmedToken}`;
	}
	return headers;
}

async function fetchTranscoderJson<T>(
	url: string,
	init: RequestInit,
	fetchImpl: typeof fetch = fetch,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	try {
		const response = await fetchImpl(url, {
			...init,
			signal: controller.signal,
			credentials: "omit",
			cache: "no-store",
		});
		const text = await response.text().catch(() => "");
		let parsed: Record<string, unknown> | undefined;
		if (text.trim() !== "") {
			try {
				parsed = JSON.parse(text) as Record<string, unknown>;
			} catch {
				// non-JSON response
			}
		}
		if (response.status === 401 || response.status === 403) {
			throw new TranscoderError(
				typeof parsed?.error === "string"
					? parsed.error
					: "Transcoder rejected access token",
				"unauthorized",
				response.status,
			);
		}
		if (!response.ok) {
			const msg =
				typeof parsed?.error === "string"
					? parsed.error
					: `Transcoder returned HTTP ${response.status}`;
			throw new TranscoderError(msg, "http", response.status);
		}
		if (!parsed) {
			throw new TranscoderError("Transcoder returned invalid JSON", "http", response.status);
		}
		return parsed as T;
	} catch (err) {
		if (err instanceof TranscoderError) {
			throw err;
		}
		if (controller.signal.aborted) {
			throw new TranscoderError("Transcoder request timed out", "timeout");
		}
		throw new TranscoderError(
			err instanceof Error ? err.message : "Could not reach transcoder gateway",
			"network",
		);
	} finally {
		clearTimeout(timer);
	}
}

export async function checkTranscoderHealth(
	gatewayUrl: string,
	token = "",
	fetchImpl: typeof fetch = fetch,
): Promise<TranscoderHealthResult> {
	const base = normalizeTranscoderUrl(gatewayUrl);
	if (base === "") {
		throw new TranscoderError("Transcoder URL is empty", "invalid");
	}
	const data = await fetchTranscoderJson<{
		ok?: boolean;
		service?: string;
		authRequired?: boolean;
		authorized?: boolean;
		modes?: unknown;
	}>(
		`${base}/api/health`,
		{
			method: "GET",
			headers: buildHeaders(token, false),
		},
		fetchImpl,
	);
	if (data.ok !== true) {
		throw new TranscoderError("Transcoder health check failed", "http");
	}
	const modes = Array.isArray(data.modes)
		? data.modes.filter((m): m is TranscoderMode => VALID_MODES.has(m as TranscoderMode))
		: (["auto", "remux", "transcode"] as TranscoderMode[]);
	return {
		ok: true,
		service: data.service,
		authRequired: data.authRequired === true,
		authorized: data.authorized !== false,
		modes,
	};
}

export async function createTranscoderSession(
	gatewayUrl: string,
	token: string,
	request: TranscoderSessionRequest,
	fetchImpl: typeof fetch = fetch,
): Promise<TranscoderSessionResult> {
	const base = normalizeTranscoderUrl(gatewayUrl);
	if (base === "") {
		throw new TranscoderError("Transcoder URL is empty", "invalid");
	}
	const data = await fetchTranscoderJson<{
		ok?: boolean;
		sessionId?: string;
		hlsUrl?: string;
		subtitleUrl?: string;
		duration?: number;
		mode?: "remux" | "transcode";
		segmentType?: "mpegts" | "fmp4";
		videoCodec?: string;
		audioCodec?: string;
	}>(
		`${base}/api/sessions`,
		{
			method: "POST",
			headers: buildHeaders(token, true),
			body: JSON.stringify(request),
		},
		fetchImpl,
	);
	if (
		data.ok !== true ||
		typeof data.hlsUrl !== "string" ||
		data.hlsUrl === "" ||
		typeof data.sessionId !== "string"
	) {
		throw new TranscoderError("Transcoder returned an incomplete session response", "http");
	}
	return {
		sessionId: data.sessionId,
		hlsUrl: data.hlsUrl,
		...(typeof data.subtitleUrl === "string" && data.subtitleUrl !== ""
			? { subtitleUrl: data.subtitleUrl }
			: {}),
		duration: typeof data.duration === "number" && data.duration > 0 ? data.duration : 0,
		mode: data.mode === "transcode" ? "transcode" : "remux",
		segmentType: data.segmentType,
		videoCodec: data.videoCodec,
		audioCodec: data.audioCodec,
	};
}
