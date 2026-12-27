import { Semaphore } from "@divine/synchronization";
import { readBoundedText } from "ott-common/response-body.js";
import {
	DANMAKU_CACHE_MAX_BYTES,
	DANMAKU_MAX_CONCURRENT_DOWNLOADS,
	DANMAKU_MAX_XML_BYTES,
	parseDanmakuXmlText,
	type DanmakuComment,
} from "ott-common/danmaku.js";
import {
	DANMAKU_SOA_MIME,
	decodeDanmakuSoaBinary,
	encodeDanmakuSoaBinary,
} from "ott-common/danmaku-soa.js";
import express from "express";
import { z } from "zod";
import { assertPublicMediaUrl } from "../ffprobe.js";
import { getLogger } from "../logger.js";
import { getNativeAddon } from "../native-bridge.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import { asyncHandler } from "../util/async-handler.js";

const log = getLogger("api/danmaku");

/**
 * The girigiri search and danmaku proxy. The site has no public API: the search is the
 * maccms suggest endpoint, and a track URL is derived from the video URL embedded in the
 * play page. Everything here is done server-side so a viewer whose network cannot reach
 * girigiri still gets comments through this origin, and a track is fetched upstream once
 * and then served from cache.
 */
/**
 * The site moved its data behind a PHP JSON API and renders the pages client-side. The old
 * maccms suggest endpoint and the `/playGV…/` pages now answer with the SPA shell, so every
 * lookup goes through this API; the media host still serves relative posters.
 */
const GIRIGIRI_API_BASE = "https://m3u8.girigirilove.com/api.php";
const GIRIGIRI_POSTER_ORIGIN = "https://ani.girigirilove.com";
const GIRIGIRI_TRACK_HOST = "danmu.girigirilove.com";
const GIRIGIRI_HOST_SUFFIX = "girigirilove.com";
/** The suggest endpoint was capped at ~10; one page of the new list keeps that shape. */
const SEARCH_LIMIT = 30;
const UPSTREAM_TIMEOUT_MS = 10_000;
const TRACK_TIMEOUT_MS = 15_000;
const METADATA_MAX_BYTES = 1024 * 1024;
const METADATA_CACHE_MAX_BYTES = 4 * 1024 * 1024;
const upstreamSlots = new Semaphore(DANMAKU_MAX_CONCURRENT_DOWNLOADS);
const SEARCH_TTL_MS = 10 * 60_000;
const EPISODES_TTL_MS = 60 * 60_000;
const TRACK_TTL_MS = 24 * 60 * 60_000;
/** Failures and empty results are remembered briefly so they cannot be replayed upstream. */
const NEGATIVE_TTL_MS = 60_000;
/** Each girigiri call costs upstream requests; charge a previewAdd-sized rate limit. */
const GIRIGIRI_POINTS = 5;
/** Both entry count and accounted UTF-16 payload bytes are bounded. */
const SEARCH_CACHE_MAX = 64;
const EPISODES_CACHE_MAX = 32;
const TRACK_CACHE_MAX = 64;

interface CacheEntry<T> {
	value: T;
	expiresAt: number;
	bytes: number;
}

interface CachedTrackPayload {
	count: number;
	jsonBuffer?: Buffer;
	soaBuffer?: Buffer;
}

function createCache<T>(
	ttlMs: number,
	maxEntries: number,
	maxBytes = METADATA_CACHE_MAX_BYTES,
	measureBytes?: (value: T) => number,
) {
	const entries = new Map<string, CacheEntry<T>>();
	let bytes = 0;
	function remove(key: string): void {
		const entry = entries.get(key);
		if (entry) {
			bytes -= entry.bytes;
			entries.delete(key);
		}
	}
	return {
		get(key: string): T | undefined {
			const entry = entries.get(key);
			if (!entry) {
				return undefined;
			}
			if (entry.expiresAt <= Date.now()) {
				remove(key);
				return undefined;
			}
			entries.delete(key);
			entries.set(key, entry);
			return entry.value;
		},
		set(key: string, value: T, ttlMsOverride: number = ttlMs) {
			remove(key);
			const payloadBytes =
				value === null
					? 0
					: measureBytes
						? measureBytes(value)
						: 2 *
							(typeof value === "string"
								? value.length
								: JSON.stringify(value).length);
			if (payloadBytes > maxBytes) {
				return;
			}
			entries.set(key, { value, expiresAt: Date.now() + ttlMsOverride, bytes: payloadBytes });
			bytes += payloadBytes;
			while (entries.size > maxEntries || bytes > maxBytes) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) {
					break;
				}
				remove(oldest);
			}
		},
	};
}

const searchCache = createCache<GirigiriSearchResult[] | null>(SEARCH_TTL_MS, SEARCH_CACHE_MAX);
const episodesCache = createCache<GirigiriLine[] | null>(EPISODES_TTL_MS, EPISODES_CACHE_MAX);
const trackCache = createCache<CachedTrackPayload | null>(
	TRACK_TTL_MS,
	TRACK_CACHE_MAX,
	DANMAKU_CACHE_MAX_BYTES,
	value => {
		if (!value) {
			return 0;
		}
		// Account 2x wire bytes to cover native buffer + V8 wrapper headroom conservatively.
		return 2 * ((value.jsonBuffer?.byteLength ?? 0) + (value.soaBuffer?.byteLength ?? 0));
	},
);

export interface GirigiriSearchResult {
	id: number;
	name: string;
	poster: string;
}

export interface GirigiriEpisode {
	number: number;
	/** The upstream video URL this episode plays; a stored binding resolves through it. */
	url: string;
	/** The `/playGV…/` page shape saved by existing bindings and sent back to this server. */
	page: string;
}

export interface GirigiriLine {
	line: number;
	episodes: GirigiriEpisode[];
}

/** Path rules for the girigiri layout, mirroring the client's `util/danmaku/girigiri.ts`. */
const M3U8_SUFFIX = /\.m3u8$/i;
const M3U8_FILENAME = /\/[^/]*\.m3u8$/i;
const FILE_EXTENSION = /\.[^/.]+$/;
const CHT_FOLDER = /CHT\//g;

/**
 * The danmaku file mirrors the video's own path: a direct file lives on the danmu host
 * with an `.xml` extension (CHT resource folders read their CHS sibling), and an HLS pack
 * keeps its track next to the episode folder on the same host.
 */
export function girigiriTrackPath(videoUrl: string): string | null {
	let url: URL;
	try {
		url = new URL(videoUrl);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443")) {
		return null;
	}
	const host = url.hostname.toLowerCase();
	if (host !== GIRIGIRI_HOST_SUFFIX && !host.endsWith(`.${GIRIGIRI_HOST_SUFFIX}`)) {
		return null;
	}
	if (M3U8_SUFFIX.test(url.pathname)) {
		return `https://${host}${url.pathname.replace(M3U8_FILENAME, ".xml")}`;
	}
	if (!FILE_EXTENSION.test(url.pathname)) {
		return null;
	}
	const path = url.pathname.replace(FILE_EXTENSION, ".xml").replace(CHT_FOLDER, "CHS/");
	return `https://${GIRIGIRI_TRACK_HOST}${path}`;
}

/**
 * Why a fetch produced nothing. `busy` means this server had no free upstream slot and
 * never reached girigiri at all — caching that as an upstream failure would keep telling
 * viewers "the track is unavailable" for a minute after a moment of local contention.
 */
type FetchFailure = "busy" | "upstream";

interface FetchOutcome {
	body: string | null;
	failure?: FetchFailure;
}

function isFetchMocked(): boolean {
	return typeof (fetch as unknown as { mock?: unknown })?.mock === "object";
}

async function fetchText(
	url: string,
	timeoutMs = UPSTREAM_TIMEOUT_MS,
	maxBytes = METADATA_MAX_BYTES,
): Promise<FetchOutcome> {
	// Reject excess work immediately: no unbounded upstream wait queue or body buffers.
	if (!upstreamSlots.take()) {
		return { body: null, failure: "busy" };
	}
	const native = isFetchMocked() ? null : getNativeAddon();
	if (native) {
		try {
			const resp = await native.fetchPublicBounded(
				url,
				maxBytes,
				timeoutMs,
				0,
				{ "User-Agent": "opentogethertube-cn/danmaku-proxy", Accept: "*/*" },
				process.env.NODE_ENV === "test",
			);
			if (resp.status < 200 || resp.status >= 300) {
				return { body: null, failure: "upstream" };
			}
			return { body: resp.body.toString("utf8") };
		} catch (err) {
			log.debug("girigiri native fetch failed: " + url, err);
			return { body: null, failure: "upstream" };
		} finally {
			upstreamSlots.signal();
		}
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	timer.unref();
	try {
		await assertPublicMediaUrl(url);
		const response = await fetch(url, {
			redirect: "error",
			signal: controller.signal,
			headers: { "User-Agent": "opentogethertube-cn/danmaku-proxy", Accept: "*/*" },
		});
		if (!response.ok) {
			// eslint-disable-next-line promise/prefer-await-to-then -- Do not wait on a failed response body.
			void response.body?.cancel().catch(() => {
				// Cancellation is best effort and must not mask the response failure.
			});
			return { body: null, failure: "upstream" };
		}
		return { body: await readBoundedText(response, maxBytes, controller.signal) };
	} catch (err) {
		log.debug("girigiri fetch failed: " + url, err);
		return { body: null, failure: "upstream" };
	} finally {
		clearTimeout(timer);
		upstreamSlots.signal();
	}
}

const searchSchema = z.object({
	code: z.literal(1),
	info: z
		.object({
			rows: z
				.array(
					z.object({
						vod_id: z.coerce.number().int().positive(),
						vod_name: z.string().min(1),
						vod_pic: z.string().catch(""),
					}),
				)
				.catch([]),
		})
		.catch({ rows: [] }),
});

function sanitizePosterUrl(raw: string): string {
	if (!raw) {
		return "";
	}
	if (raw.startsWith("/") && !raw.startsWith("//")) {
		return `${GIRIGIRI_POSTER_ORIGIN}${raw}`;
	}
	try {
		const parsed = new URL(raw);
		if (parsed.protocol === "https:" || parsed.protocol === "http:") {
			return parsed.href;
		}
	} catch {
		// Malformed or non-HTTP(S) poster URLs are dropped.
	}
	return "";
}

function parseSearch(body: string): GirigiriSearchResult[] {
	try {
		const parsed = searchSchema.safeParse(JSON.parse(body));
		if (!parsed.success) {
			return [];
		}
		return parsed.data.info.rows.map(item => ({
			id: item.vod_id,
			name: item.vod_name,
			poster: sanitizePosterUrl(item.vod_pic.trim()),
		}));
	} catch {
		return [];
	}
}

const detailSchema = z.object({
	code: z.literal(1),
	info: z.object({
		vod_play_from: z.string().catch(""),
		vod_play_url: z.string().catch(""),
	}),
});

const ABSOLUTE_URL = /^https?:\/\//;

/**
 * `vod_play_from` names each source line (`$$$`-separated) and `vod_play_url` carries the
 * same number of groups, each `#`-separated into `name$url` episodes. Line and episode
 * numbers are 1-based, matching the `/playGV…/` page shape stored in existing bindings.
 */
function parseEpisodeLines(body: string, id: string): GirigiriLine[] {
	let data: z.infer<typeof detailSchema>;
	try {
		const parsed = detailSchema.safeParse(JSON.parse(body));
		if (!parsed.success) {
			return [];
		}
		data = parsed.data;
	} catch {
		return [];
	}
	const lines: GirigiriLine[] = [];
	for (const [sourceIndex, group] of data.info.vod_play_url.split("$$$").entries()) {
		const line = sourceIndex + 1;
		const episodes: GirigiriEpisode[] = [];
		for (const [episodeIndex, entry] of group.split("#").entries()) {
			const url = entry.slice(entry.indexOf("$") + 1).trim();
			if (!ABSOLUTE_URL.test(url)) {
				continue;
			}
			const number = episodeIndex + 1;
			episodes.push({ number, url, page: `/playGV${id}-${line}-${number}/` });
		}
		if (episodes.length > 0) {
			lines.push({ line, episodes });
		}
	}
	return lines;
}

/** Resolve the episode a stored `/playGV…/` binding points at, without a second lookup. */
function findEpisode(
	lines: GirigiriLine[],
	line: number,
	episode: number,
): { line: GirigiriLine; episode: GirigiriEpisode } | null {
	const foundLine = lines.find(entry => entry.line === line);
	const foundEpisode = foundLine?.episodes.find(entry => entry.number === episode);
	return foundLine && foundEpisode ? { line: foundLine, episode: foundEpisode } : null;
}

const TRACK_PAGE = /^\/playGV(\d{1,10})-(\d{1,3})-(\d{1,4})\/$/;
const SHOW_ID = /^\d{1,10}$/;

/** One API call serves both the episode list and a stored binding's play URL. */
function detailUrl(id: string): string {
	const query = new URLSearchParams({ vod_id: id, format: "json" });
	return `${GIRIGIRI_API_BASE}/Vod/get_detail?${query.toString()}`;
}

const router = express.Router();

router.get(
	"/girigiri/search",
	asyncHandler(async (req, res) => {
		if (!(await consumeRateLimitPoints(res, req.ip, GIRIGIRI_POINTS))) {
			return;
		}
		const wd = typeof req.query.wd === "string" ? req.query.wd.trim() : "";
		if (wd.length === 0 || wd.length > 64) {
			res.status(400).json({ results: [] });
			return;
		}
		const cached = searchCache.get(wd);
		if (cached !== undefined) {
			if (cached === null) {
				res.status(502).json({ results: [] });
				return;
			}
			res.json({ results: cached });
			return;
		}
		const query = new URLSearchParams({
			vod_name: wd,
			offset: "0",
			limit: String(SEARCH_LIMIT),
			format: "json",
		});
		const { body, failure } = await fetchText(
			`${GIRIGIRI_API_BASE}/Vod/get_list?${query.toString()}`,
		);
		if (body === null) {
			// A short negative entry stops a failing upstream from being replayed on every hit.
			// Local slot contention is not an upstream failure: caching it would keep every
			// viewer reading "unavailable" for a minute because of one busy moment here.
			if (failure !== "busy") {
				searchCache.set(wd, null, NEGATIVE_TTL_MS);
			}
			res.status(502).json({ results: [] });
			return;
		}
		const results = parseSearch(body);
		// An empty result is as likely to be a hiccup as a real miss; remember it briefly.
		searchCache.set(wd, results, results.length === 0 ? NEGATIVE_TTL_MS : SEARCH_TTL_MS);
		res.json({ results });
	}),
);

router.get(
	"/girigiri/episodes",
	asyncHandler(async (req, res) => {
		if (!(await consumeRateLimitPoints(res, req.ip, GIRIGIRI_POINTS))) {
			return;
		}
		const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
		if (!SHOW_ID.test(id)) {
			res.status(400).json({ lines: [] });
			return;
		}
		const cached = episodesCache.get(id);
		if (cached !== undefined) {
			if (cached === null) {
				res.status(404).json({ lines: [] });
				return;
			}
			res.json({ lines: cached });
			return;
		}
		const { body, failure } = await fetchText(detailUrl(id));
		if (body === null) {
			if (failure !== "busy") {
				episodesCache.set(id, null, NEGATIVE_TTL_MS);
			}
			res.status(502).json({ lines: [] });
			return;
		}
		const lines = parseEpisodeLines(body, id);
		if (lines.length === 0) {
			episodesCache.set(id, null, NEGATIVE_TTL_MS);
			res.status(404).json({ lines: [] });
			return;
		}
		episodesCache.set(id, lines);
		res.json({ lines });
	}),
);

function clientWantsSoa(req: express.Request): boolean {
	if (req.query.format === "soa") {
		return true;
	}
	const accept = req.headers.accept;
	return typeof accept === "string" && accept.toLowerCase().includes(DANMAKU_SOA_MIME);
}

router.get(
	"/girigiri/track",
	asyncHandler(async (req, res) => {
		if (!(await consumeRateLimitPoints(res, req.ip, GIRIGIRI_POINTS))) {
			return;
		}
		const page = typeof req.query.page === "string" ? req.query.page : "";
		const match = TRACK_PAGE.exec(page);
		if (!match) {
			res.status(400).json({ error: "invalid page" });
			return;
		}
		const wantsSoa = clientWantsSoa(req);
		const cached = trackCache.get(page);
		if (cached !== undefined) {
			if (cached === null) {
				res.status(502).json({ error: "the track is unavailable" });
				return;
			}
			sendCachedTrack(res, cached, wantsSoa, page);
			return;
		}
		const [, showId, lineNumber, episodeNumber] = match;
		const detail = await fetchText(detailUrl(showId));
		const lines = detail.body === null ? [] : parseEpisodeLines(detail.body, showId);
		const resolved = findEpisode(lines, Number(lineNumber), Number(episodeNumber));
		const videoUrl = resolved?.episode.url ?? null;
		const trackUrl = videoUrl === null ? null : girigiriTrackPath(videoUrl);
		if (trackUrl === null) {
			// Only local slot contention says nothing about the track; a response that arrived but
			// named no resolvable episode (or an unreachable upstream) is worth remembering.
			if (detail.failure !== "busy") {
				trackCache.set(page, null, NEGATIVE_TTL_MS);
			}
			res.status(502).json({ error: "could not resolve the track" });
			return;
		}
		const track = await fetchText(trackUrl, TRACK_TIMEOUT_MS, DANMAKU_MAX_XML_BYTES);
		let payload: CachedTrackPayload | null = null;
		if (track.body !== null) {
			try {
				const native = getNativeAddon();
				if (native) {
					if (wantsSoa) {
						const soa = await native.parseDanmakuXmlSoaBinary(track.body);
						if (soa.count > 0) {
							payload = { count: soa.count, soaBuffer: soa.buffer };
						}
					} else {
						const jsonBuf = await native.parseDanmakuXmlJsonBuffer(track.body);
						if (jsonBuf.count > 0) {
							payload = { count: jsonBuf.count, jsonBuffer: jsonBuf.buffer };
						}
					}
				} else {
					const items = parseDanmakuXmlText(track.body);
					if (items.length > 0) {
						payload = wantsSoa
							? {
									count: items.length,
									soaBuffer: Buffer.from(encodeDanmakuSoaBinary(items)),
								}
							: {
									count: items.length,
									jsonBuffer: Buffer.from(JSON.stringify({ items }), "utf8"),
								};
					}
				}
			} catch {
				payload = null;
			}
		}
		// Fewer than one comment, a track that cannot be parsed or an unreachable download: all of them
		// are worth remembering, but not a request that never left this server.
		if (payload === null || payload.count === 0) {
			if (track.failure !== "busy") {
				trackCache.set(page, null, NEGATIVE_TTL_MS);
			}
			res.status(502).json({ error: "the track is unavailable" });
			return;
		}
		trackCache.set(page, payload);
		sendCachedTrack(res, payload, wantsSoa, page);
	}),
);

function sendCachedTrack(
	res: express.Response,
	entry: CachedTrackPayload,
	wantsSoa: boolean,
	cacheKey?: string,
) {
	// Parse upstream XML server-side and serve structured JSON or compact binary SoA so
	// third-party XML can never execute in this origin if opened directly in a browser tab.
	res.set("Cache-Control", "private, max-age=86400");
	res.set("X-Content-Type-Options", "nosniff");
	res.set("Vary", "Accept");
	if (wantsSoa) {
		if (!entry.soaBuffer && entry.jsonBuffer) {
			const parsed = JSON.parse(entry.jsonBuffer.toString("utf8")) as {
				items: DanmakuComment[];
			};
			entry.soaBuffer = Buffer.from(encodeDanmakuSoaBinary(parsed.items));
			if (cacheKey) {
				// Re-record byte accounting when materializing the second wire format.
				trackCache.set(cacheKey, entry);
			}
		}
		res.type(DANMAKU_SOA_MIME).send(entry.soaBuffer);
		return;
	}
	if (!entry.jsonBuffer && entry.soaBuffer) {
		const items = decodeDanmakuSoaBinary(entry.soaBuffer);
		entry.jsonBuffer = Buffer.from(JSON.stringify({ items }), "utf8");
		if (cacheKey) {
			trackCache.set(cacheKey, entry);
		}
	}
	res.type("application/json; charset=utf-8").send(entry.jsonBuffer);
}

export default router;
