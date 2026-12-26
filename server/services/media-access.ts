import axios from "axios";
import type { MediaAccess } from "ott-common/models/video.js";
import { assertPublicMediaUrl, createPublicMediaAgents } from "../ffprobe.js";
import { getNativeAddon } from "../native-bridge.js";
import { corsFromHeaders } from "./cors-probe.js";

const PROBE_TIMEOUT_MS = 5000;

function isAxiosMocked(): boolean {
	return (
		typeof (axios.get as unknown as { mock?: unknown })?.mock === "object" ||
		typeof (axios.head as unknown as { mock?: unknown })?.mock === "object"
	);
}

/**
 * Content types that cannot be the media the playlist or the file extension promised. A
 * host that disguises video as an image still plays once the bytes reach hls.js or the
 * video element, so this only ever becomes a diagnostic.
 */
const NON_MEDIA_CONTENT_TYPE = /^(?:image|text)\/|^application\/(?:json|xml|javascript|pdf)\b/i;

/** Statuses that refuse this request rather than report a missing or broken file. */
const ACCESS_DENIED = new Set([401, 403, 410, 451]);

/**
 * Whether this response is the one the browser would end up on. The probe never follows
 * redirects, and the headers of a 3xx describe the redirect itself: reading a CORS or
 * Referer verdict from them would say nothing about the address that actually serves the
 * media.
 */
function isFinalMediaResponse(status: number): boolean {
	return status >= 200 && status < 300;
}

export interface MediaAccessProbe {
	mediaAccess?: MediaAccess;
	cors?: boolean;
}

interface ProbeResponse {
	status: number;
	headers: Record<string, unknown>;
}

/** The origin a browser on a page of this app sends as Referer. */
export function appOriginFromHostname(hostname: string): string {
	return `https://${hostname}`;
}

function containerMismatch(headers: Record<string, unknown>): boolean {
	const value = headers["content-type"];
	return typeof value === "string" && NON_MEDIA_CONTENT_TYPE.test(value.trim());
}

/** Diagnostics never change playback, so they are reported only when actually observed. */
function diagnostics(headers: Record<string, unknown>): MediaAccess | null {
	return containerMismatch(headers) ? { containerMismatch: true } : null;
}

/**
 * Read the status line and headers only, never the body: a host may ignore Range and start
 * streaming a multi-megabyte segment. A network failure returns null, which callers read as
 * "no verdict" rather than "blocked".
 *
 * The browser sends `Origin` on every cross-origin media request, so the probe does too:
 * a host may answer with a different site's origin, which is not a CORS grant for this app.
 */
async function probeHeaders(
	link: string,
	requestOrigin: string,
	referer?: string,
): Promise<ProbeResponse | null> {
	const { httpAgent, httpsAgent } = createPublicMediaAgents();
	try {
		await assertPublicMediaUrl(link);
		const response = await axios.get(link, {
			timeout: PROBE_TIMEOUT_MS,
			responseType: "stream",
			headers: {
				Range: "bytes=0-0",
				Origin: requestOrigin,
				...(referer ? { Referer: referer } : {}),
			},
			httpAgent,
			httpsAgent,
			validateStatus: () => true,
			// A redirect can turn a public URL into an intranet one; never follow it here.
			maxRedirects: 0,
		});
		response.data?.destroy();
		return { status: response.status, headers: response.headers as Record<string, unknown> };
	} catch {
		return null;
	} finally {
		httpAgent.destroy();
		httpsAgent.destroy();
	}
}

/**
 * Ask the source what it requires of the player's requests, using the two Referer policies a
 * browser can choose between. The browser's own policy is tried first, so a source that
 * already works is never told to change. Only a host that refuses this app's origin and
 * accepts no Referer at all yields a policy; a host that refuses both yields a diagnostic,
 * because its own site's Referer, a cookie or a signature is beyond what a browser on
 * another origin can send.
 */
export async function probeMediaAccess(link: string, appOrigin: string): Promise<MediaAccessProbe> {
	if (!isAxiosMocked()) {
		const native = getNativeAddon();
		if (native) {
			try {
				const raw = await native.probeMediaAccessJson(
					link,
					appOrigin,
					PROBE_TIMEOUT_MS,
					process.env.NODE_ENV === "test",
				);
				return JSON.parse(raw) as MediaAccessProbe;
			} catch {
				return {};
			}
		}
	}
	const asBrowser = await probeHeaders(link, appOrigin, `${appOrigin}/`);
	if (asBrowser && isFinalMediaResponse(asBrowser.status)) {
		const mediaAccess = diagnostics(asBrowser.headers);
		return {
			cors: corsFromHeaders(asBrowser.headers, appOrigin),
			...(mediaAccess ? { mediaAccess } : {}),
		};
	}
	const withoutReferer = await probeHeaders(link, appOrigin);
	if (withoutReferer && isFinalMediaResponse(withoutReferer.status)) {
		return {
			cors: corsFromHeaders(withoutReferer.headers, appOrigin),
			mediaAccess: {
				referrerPolicy: "no-referrer",
				...diagnostics(withoutReferer.headers),
			},
		};
	}
	if (asBrowser || withoutReferer) {
		// The host answered. When it refuses the request a browser would send, that refusal is
		// the verdict; a plain 404 on both says only that the file is not there, which is not
		// something this probe can attribute to a policy.
		return asBrowser && ACCESS_DENIED.has(asBrowser.status)
			? { mediaAccess: { requiresOriginReferer: true } }
			: {};
	}
	return {};
}

/**
 * The status the source reports for this media, read without downloading it. `null` means
 * the host could not be reached (or the request failed). Some hosts refuse HEAD, so a
 * ranged GET is the fallback.
 *
 * This is intentionally separate from `fetchVideoInfo`, which degrades a failed ffprobe to
 * "unknown metadata" so a slow or probe-hostile source can still be queued: only the
 * callers that must not report a file that is not there ask for the status.
 */
export async function mediaFileStatus(link: string): Promise<number | null> {
	if (!isAxiosMocked()) {
		const native = getNativeAddon();
		if (native) {
			try {
				return await native.mediaFileStatusNative(
					link,
					PROBE_TIMEOUT_MS,
					process.env.NODE_ENV === "test",
				);
			} catch {
				return null;
			}
		}
	}
	const { httpAgent, httpsAgent } = createPublicMediaAgents();
	try {
		await assertPublicMediaUrl(link);
		let response = await axios.head(link, {
			timeout: PROBE_TIMEOUT_MS,
			httpAgent,
			httpsAgent,
			validateStatus: () => true,
			// A redirect can turn a public URL into an intranet one; do not follow it.
			maxRedirects: 0,
		});
		if (response.status === 405 || response.status === 501) {
			response = await axios.get(link, {
				timeout: PROBE_TIMEOUT_MS,
				responseType: "stream",
				headers: { Range: "bytes=0-0" },
				httpAgent,
				httpsAgent,
				validateStatus: () => true,
				maxRedirects: 0,
			});
			response.data?.destroy();
		}
		return response.status;
	} catch {
		return null;
	} finally {
		httpAgent.destroy();
		httpsAgent.destroy();
	}
}
