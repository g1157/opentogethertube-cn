import axios, { type AxiosInstance, type AxiosResponse } from "axios";
import { assertPublicMediaUrl, createPublicMediaAgents } from "../../ffprobe.js";
import { getNativeAddon } from "../../native-bridge.js";

export const MAX_METADATA_BYTES = 2 * 1024 * 1024;
export const METADATA_REQUEST_TIMEOUT_MS = 5000;

/** Bound each metadata request and refuse implicit redirect hops to unvalidated hosts. */
export async function fetchPublicJson<T>(
	url: string,
	http?: AxiosInstance,
	timeoutMs = METADATA_REQUEST_TIMEOUT_MS,
): Promise<AxiosResponse<T>> {
	await assertPublicMediaUrl(url);
	const native = process.env.NODE_ENV !== "test" && !http ? getNativeAddon() : null;
	if (native) {
		const resp = await native.fetchPublicBounded(
			url,
			MAX_METADATA_BYTES,
			timeoutMs,
			0,
			{ Accept: "application/json" },
			false,
		);
		if (resp.status < 200 || resp.status >= 300) {
			throw new Error(`Request failed with status code ${resp.status}`);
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
