import type { Video } from "ott-common/models/video.js";
import { safeMediaText } from "ott-common/media-label.js";

/** Query parameter names that frequently carry user/server credentials (e.g. Emby api_key). */
const SENSITIVE_URL_PARAMS = new Set([
	"api_key",
	"apikey",
	"x-emby-token",
	"x-mediabrowser-token",
	"token",
	"access_token",
	"auth",
	"key",
	"sig",
	"signature",
]);

const URL_SUFFIX = /[?#]/;
const SIGNED_QUERY_KEY = /(?:^|[-_])(?:signature|token|credential|key|sig)$/i;

function stripSensitiveQueryParams(raw: string): string {
	if (!raw.includes("?") && !raw.includes("@") && !raw.includes("#")) {
		return raw;
	}
	// Relative, malformed or legacy provider IDs cannot safely carry URL suffixes.
	const fallback = raw.includes("@") ? "" : raw.split(URL_SUFFIX, 1)[0];
	try {
		const parsed = new URL(raw);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
			return fallback;
		}
		let mutated = !!(parsed.username || parsed.password || parsed.hash);
		parsed.username = "";
		parsed.password = "";
		parsed.hash = "";
		for (const key of [...parsed.searchParams.keys()]) {
			if (SENSITIVE_URL_PARAMS.has(key.toLowerCase()) || SIGNED_QUERY_KEY.test(key)) {
				parsed.searchParams.delete(key);
				mutated = true;
			}
		}
		return mutated ? parsed.toString() : raw;
	} catch {
		return fallback;
	}
}

/**
 * Strip embedded secrets (such as Emby `api_key` query parameters) from media metadata
 * before exposing it in public room directories or balancer gossip.
 */
export function sanitizePublicVideoSource<T extends Video | null | undefined>(source: T): T {
	if (!source) {
		return source;
	}
	const sanitized: Video = {
		...source,
		id: stripSensitiveQueryParams(source.id),
	};
	for (const key of ["thumbnail", "subtitleUrl", "hls_url", "dash_url", "src_url"] as const) {
		const url = source[key];
		if (typeof url === "string") {
			sanitized[key] = stripSensitiveQueryParams(url);
		}
	}
	for (const key of ["title", "description"] as const) {
		if (source[key] && !safeMediaText(source[key])) {
			delete sanitized[key];
		}
	}
	return sanitized as T;
}
