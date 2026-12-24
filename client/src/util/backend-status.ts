import {
	DEFAULT_MAX_QUEUE_IMPORT_LINES,
	DEFAULT_MAX_QUEUE_ITEMS,
	HARD_MAX_QUEUE_IMPORT_LINES,
	HARD_MAX_QUEUE_ITEMS,
} from "ott-common/constants";

export interface QueueCapabilities {
	/** Maximum number of up-next videos the room queue can hold. */
	maxQueueItems: number;
	/** Maximum non-empty lines accepted by one multi-line import. */
	maxQueueImportLines: number;
}

interface BackendStatus {
	searchEnabled: boolean;
	queue: QueueCapabilities;
}

function defaultStatus(): BackendStatus {
	return {
		searchEnabled: true,
		queue: {
			maxQueueItems: DEFAULT_MAX_QUEUE_ITEMS,
			maxQueueImportLines: DEFAULT_MAX_QUEUE_IMPORT_LINES,
		},
	};
}

function clampLimit(value: unknown, fallback: number, max: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.min(max, Math.max(1, Math.trunc(value)));
}

let backendStatusPromise: Promise<BackendStatus> | null = null;

async function fetchBackendStatus(): Promise<BackendStatus> {
	const fallback = defaultStatus();
	try {
		const res = await fetch("/api/status", { cache: "no-store", credentials: "same-origin" });
		if (!res.ok) {
			// Retry on the next call instead of caching a degraded response.
			backendStatusPromise = null;
			return fallback;
		}
		const data = (await res.json()) as {
			searchEnabled?: unknown;
			maxQueueItems?: unknown;
			maxQueueImportLines?: unknown;
		};
		return {
			searchEnabled: typeof data.searchEnabled === "boolean" ? data.searchEnabled : true,
			queue: {
				maxQueueItems: clampLimit(
					data.maxQueueItems,
					DEFAULT_MAX_QUEUE_ITEMS,
					HARD_MAX_QUEUE_ITEMS,
				),
				maxQueueImportLines: clampLimit(
					data.maxQueueImportLines,
					DEFAULT_MAX_QUEUE_IMPORT_LINES,
					HARD_MAX_QUEUE_IMPORT_LINES,
				),
			},
		};
	} catch {
		// Keep the defaults so the input still accepts URLs and adding still works.
		backendStatusPromise = null;
		return fallback;
	}
}

async function getBackendStatus(): Promise<BackendStatus> {
	if (!backendStatusPromise) {
		backendStatusPromise = fetchBackendStatus();
	}
	return backendStatusPromise;
}

/** Fetches backend capabilities once per page load; defaults to enabled on any failure. */
export async function getSearchEnabled(): Promise<boolean> {
	const status = await getBackendStatus();
	return status.searchEnabled;
}

/**
 * Queue limits are global server configuration exposed by `/api/status`. Both helpers
 * share one request per page load; failures fall back to the documented defaults.
 */
export async function getQueueCapabilities(): Promise<QueueCapabilities> {
	const status = await getBackendStatus();
	return { ...status.queue };
}
