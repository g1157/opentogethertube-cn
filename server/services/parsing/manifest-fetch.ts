import axios, { type AxiosInstance } from "axios";
import { BadApiArgumentException } from "../../exceptions.js";
import { assertPublicMediaUrl, createPublicMediaAgents } from "../../ffprobe.js";
import { getNativeAddon } from "../../native-bridge.js";

export const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
export const MANIFEST_REQUEST_TIMEOUT_MS = 5000;

export interface ManifestFetchOptions {
	http?: AxiosInstance;
	accept?: string;
	/**
	 * The page origin a browser would send. CDNs commonly answer `*`, but one that
	 * allowlists a single site answers with that site's origin; the caller can then use
	 * `corsFromHeaders(headers, origin)` instead of assuming any non-empty grant works.
	 */
	origin?: string;
	timeoutMs?: number;
}

/** A total deadline complements Axios' socket inactivity timeout. */
export async function fetchManifestText(url: string, options: ManifestFetchOptions = {}) {
	await assertPublicMediaUrl(url);
	const accept = options.accept ?? "application/dash+xml,text/plain;q=0.9,*/*;q=0.8";
	const timeoutMs = options.timeoutMs ?? MANIFEST_REQUEST_TIMEOUT_MS;

	// Use the Rust pinned-DNS HTTP/2 client in production when no custom Axios mock is injected.
	const native = process.env.NODE_ENV !== "test" && !options.http ? getNativeAddon() : null;
	if (native) {
		const reqHeaders: Record<string, string> = {
			Accept: accept,
			...(options.origin ? { Origin: options.origin } : {}),
		};
		const nativeResp = await native.fetchPublicBounded(
			url,
			MAX_MANIFEST_BYTES,
			timeoutMs,
			0,
			reqHeaders,
			false,
		);
		if (nativeResp.status < 200 || nativeResp.status >= 300) {
			throw new BadApiArgumentException(
				"manifest",
				`Manifest request failed with HTTP ${nativeResp.status}`,
			);
		}
		return {
			status: nativeResp.status,
			headers: nativeResp.headers,
			data: nativeResp.body.toString("utf8"),
		};
	}

	const http = options.http ?? axios;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const { httpAgent, httpsAgent } = createPublicMediaAgents();
	try {
		const response = await http.get<string>(url, {
			headers: {
				Accept: accept,
				...(options.origin ? { Origin: options.origin } : {}),
			},
			responseType: "text",
			transformResponse: [(data: unknown) => data],
			maxRedirects: 0,
			maxContentLength: MAX_MANIFEST_BYTES,
			httpAgent,
			httpsAgent,
			timeout: timeoutMs,
			signal: controller.signal,
		});
		if (
			typeof response.data !== "string" ||
			Buffer.byteLength(response.data, "utf8") > MAX_MANIFEST_BYTES
		) {
			throw new BadApiArgumentException("manifest", "Manifest exceeds the text size limit");
		}
		return response;
	} finally {
		clearTimeout(timer);
		httpAgent.destroy();
		httpsAgent.destroy();
	}
}
