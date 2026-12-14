import type { QueueItem } from "ott-common/models/video";

/** Only the media request owns buffering, playback errors and the first-frame wait. */
export function mediaSourceKey(source: QueueItem | null | undefined): string {
	return JSON.stringify([
		source?.service,
		source?.id,
		source?.src_url,
		source?.hls_url,
		source?.dash_url,
		source?.mime,
		source?.mediaAccess?.referrerPolicy,
	]);
}

/**
 * The referrer policy a probed source requires, translated into the value the DOM and fetch
 * accept. Anything unrecognized (including a newer policy this client does not know) means
 * the default, so an old client simply keeps its current behavior.
 */
export function referrerPolicyValue(policy: string | undefined): ReferrerPolicy | undefined {
	return policy === "no-referrer" ? "no-referrer" : undefined;
}
