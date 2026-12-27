import axios, { AxiosError, type AxiosInstance, type AxiosResponse } from "axios";
import { assertPublicMediaUrl, createPublicMediaAgents } from "../../ffprobe.js";
import { getNativeAddon } from "../../native-bridge.js";

export const MAX_METADATA_BYTES = 2 * 1024 * 1024;
export const METADATA_REQUEST_TIMEOUT_MS = 5000;

function hasCustomAxiosAdapter(http?: AxiosInstance): boolean {
	return typeof http?.defaults?.adapter === "function";
}

function extractAxiosHeaders(http?: AxiosInstance): Record<string, string> {
	const out: Record<string, string> = {};
	const sources = [http?.defaults?.headers?.common, http?.defaults?.headers];
	for (const source of sources) {
		if (!source || typeof source !== "object") {
			continue;
		}
		for (const [k, v] of Object.entries(source)) {
			if (typeof v === "string" && v.trim().length > 0) {
				out[k] = v;
			}
		}
	}
	return out;
}

/** Bound each metadata request and refuse implicit redirect hops to unvalidated hosts. */
export async function fetchPublicJson<T>(
	url: string,
	http?: AxiosInstance,
	timeoutMs = METADATA_REQUEST_TIMEOUT_MS,
): Promise<AxiosResponse<T>> {
	await assertPublicMediaUrl(url);
	const native =
		process.env.NODE_ENV !== "test" && !hasCustomAxiosAdapter(http) ? getNativeAddon() : null;
	if (native) {
		const headers = {
			...extractAxiosHeaders(http),
			Accept: "application/json",
		};
		const resp = await native.fetchPublicBounded(
			url,
			MAX_METADATA_BYTES,
			timeoutMs,
			0,
			headers,
			false,
		);
		if (resp.status < 200 || resp.status >= 300) {
			const response = {
				data: resp.body.toString("utf8"),
				status: resp.status,
				statusText: "",
				headers: resp.headers,
				config: {} as AxiosResponse<T>["config"],
			};
			throw new AxiosError(
				`Request failed with status code ${resp.status}`,
				AxiosError.ERR_BAD_RESPONSE,
				response.config,
				undefined,
				response,
			);
		}
		return {
			data: JSON.parse(resp.body.toString("utf8")) as T,
			status: resp.status,
			statusText: "",
			headers: resp.headers,
			config: {} as AxiosResponse<T>["config"],
		};
	}

	const client = http ?? axios;
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const { httpAgent, httpsAgent } = createPublicMediaAgents();
	try {
		return await client.get<T>(url, {
			headers: { Accept: "application/json" },
			responseType: "json",
			maxRedirects: 0,
			maxContentLength: MAX_METADATA_BYTES,
			httpAgent,
			httpsAgent,
			timeout: timeoutMs,
			signal: controller.signal,
		});
	} finally {
		clearTimeout(timer);
		httpAgent.destroy();
		httpsAgent.destroy();
	}
}
