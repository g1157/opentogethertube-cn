import { readBoundedBytes, readBoundedText } from "ott-common/response-body";
import {
	DANMAKU_CACHE_MAX_BYTES,
	DANMAKU_MAX_COMMENTS,
	DANMAKU_MAX_CONCURRENT_DOWNLOADS,
	DANMAKU_MAX_TEXT_LENGTH,
	DANMAKU_MAX_XML_BYTES,
} from "ott-common/danmaku";
import { DANMAKU_SOA_MIME, isDanmakuSoaView, parseDanmakuSoaView } from "ott-common/danmaku-soa";
import { API_BASE_URL } from "@/common-http";
import { type DanmakuItem, type DanmakuMode, type DanmakuTrack } from "./parse";
import { parseDanmakuOffThread } from "./parse-async";

const VALID_MODES = new Set<DanmakuMode>(["scroll", "top", "bottom"]);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function parseDanmakuJson(text: string): DanmakuItem[] | null {
	const parsed = JSON.parse(text) as { items?: unknown };
	if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
		return null;
	}
	if (parsed.items.length > DANMAKU_MAX_COMMENTS) {
		throw new Error("Danmaku JSON exceeds comment limit");
	}
	const items: DanmakuItem[] = [];
	for (const entry of parsed.items) {
		if (!entry || typeof entry !== "object") {
			continue;
		}
		const record = entry as Record<string, unknown>;
		const time = typeof record.time === "number" ? record.time : Number.NaN;
		const mode = record.mode as DanmakuMode;
		const color =
			typeof record.color === "string" && HEX_COLOR.test(record.color)
				? record.color
				: "#ffffff";
		const body = typeof record.text === "string" ? record.text : "";
		if (
			!Number.isFinite(time) ||
			!VALID_MODES.has(mode) ||
			body.length === 0 ||
			body.length > DANMAKU_MAX_TEXT_LENGTH
		) {
			continue;
		}
		items.push({ time, mode, color, text: body });
	}
	items.sort((a, b) => a.time - b.time);
	return items;
}

const FETCH_TIMEOUT_MS = 10_000;
const TRACK_CACHE_MAX = 64;

interface TrackEntry {
	request: Promise<DanmakuTrack | null>;
	controller: AbortController;
	pending: boolean;
	bytes: number;
}

const tracks = new Map<string, TrackEntry>();
let cacheBytes = 0;
let activeDownloads = 0;

function evictTrack(url: string): void {
	const entry = tracks.get(url);
	if (!entry) {
		return;
	}
	tracks.delete(url);
	cacheBytes -= entry.bytes;
	if (entry.pending) {
		entry.controller.abort();
	}
}

function trimCache(): void {
	while (tracks.size > TRACK_CACHE_MAX || cacheBytes > DANMAKU_CACHE_MAX_BYTES) {
		const oldest = tracks.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		evictTrack(oldest);
	}
}

/**
 * Loads a danmaku track, preserving binary `application/x-ott-danmaku-soa` payloads as
 * zero-copy TypedArray views (`DanmakuSoaView`) so 100k-comment tracks allocate zero JS objects.
 */
export function loadDanmakuTrack(url: string): Promise<DanmakuTrack | null> {
	const cached = tracks.get(url);
	if (cached) {
		tracks.delete(url);
		tracks.set(url, cached);
		return cached.request;
	}
	const entry: TrackEntry = {
		request: Promise.resolve(null),
		controller: new AbortController(),
		pending: true,
		bytes: 0,
	};
	entry.request = fetchDanmaku(url, entry.controller).then(track => {
		entry.pending = false;
		if (tracks.get(url) !== entry) {
			return track;
		}
		if (track === null) {
			evictTrack(url);
			return null;
		}
		if (isDanmakuSoaView(track)) {
			entry.bytes = track.byteLength;
		} else {
			// UTF-16 text plus a fixed per-item allowance: accounting, not measured JS heap.
			entry.bytes = track.reduce(
				(bytes, item) => bytes + 96 + 2 * (item.text.length + item.color.length),
				0,
			);
		}
		cacheBytes += entry.bytes;
		trimCache();
		return track;
	});
	tracks.set(url, entry);
	trimCache();
	return entry.request;
}

export function loadDanmaku(url: string): Promise<DanmakuTrack | null> {
	return loadDanmakuTrack(url);
}

async function fetchDanmaku(
	url: string,
	controller: AbortController,
): Promise<DanmakuTrack | null> {
	if (activeDownloads >= DANMAKU_MAX_CONCURRENT_DOWNLOADS) {
		return null;
	}
	activeDownloads++;
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const isSameOriginProxy =
			url.startsWith("/api/danmaku/") || url.startsWith(`${API_BASE_URL}/danmaku/`);
		const response = await fetch(url, {
			signal: controller.signal,
			...(isSameOriginProxy
				? { headers: { Accept: `${DANMAKU_SOA_MIME}, application/json;q=0.9, */*;q=0.8` } }
				: {}),
		});
		if (!response.ok) {
			void response.body?.cancel().catch(() => {
				// Cancellation is best effort and must not mask the response failure.
			});
			return null;
		}
		const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
		if (contentType.includes(DANMAKU_SOA_MIME)) {
			const bytes = await readBoundedBytes(
				response,
				DANMAKU_MAX_XML_BYTES,
				controller.signal,
			);
			return parseDanmakuSoaView(bytes);
		}
		const body = await readBoundedText(response, DANMAKU_MAX_XML_BYTES, controller.signal);
		if (contentType.includes("application/json") || body.trimStart().startsWith("{")) {
			return await parseDanmakuOffThread("json", body, parseDanmakuJson, controller.signal);
		}
		return await parseDanmakuOffThread("xml", body, parseDanmakuJson, controller.signal);
	} catch {
		// Failure or admission pressure leaves the layer empty and may be retried later.
		return null;
	} finally {
		clearTimeout(timer);
		activeDownloads--;
	}
}
