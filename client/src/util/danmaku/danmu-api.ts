import { shallowRef } from "vue";
import type { RoomDanmakuSource } from "ott-common/models/types";
import { timeoutSignal } from "@/util/timeout-signal";
import { loadDanmaku } from "./fetch";
import type { DanmakuItem } from "./parse";
import type { DanmakuProvider } from "./provider";

/**
 * Client for a self-hosted danmu_api deployment (the dandanplay-compatible aggregator:
 * /api/v2/search/anime, /api/v2/match, /api/v2/comment/{id}?format=xml, whose XML output
 * is Bilibili's format and therefore already understood by parseDanmakuXml).
 *
 * The API cannot be derived from the video URL alone — an episode has to be matched first —
 * so the provider resolves through a small local binding table (video URL -> episode). The
 * layer's best-effort matcher fills it automatically, and the danmaku settings offer a
 * manual search when the matcher is not confident.
 */

export type DanmakuBindingProvider = "danmu-api" | "girigiri";

export interface DanmakuBinding {
	/** Which upstream serves this binding; entries stored before girigiri support mean danmu-api. */
	provider: DanmakuBindingProvider;
	/** danmu-api: the matched episode id; absent for a girigiri binding. */
	episodeId?: number | string;
	/** girigiri: the play-page path (`/playGV…/`); absent for a danmu-api binding. */
	page?: string;
	/**
	 * girigiri: the track URL itself. A track the URL rules matched — the default for a
	 * girigiri source — gets no binding until the visitor adjusts something (its offset);
	 * this is what locates it then.
	 */
	url?: string;
	/** Shown to the user: the matched anime and episode. */
	label: string;
	/** Seconds to shift the track's timeline; positive shows comments later. */
	offset: number;
	/**
	 * True when the matcher wrote this entry without the viewer asking. A room's shared
	 * source outranks an automatic match; a binding the visitor picked outranks both.
	 */
	auto?: boolean;
}

export interface DanmakuSearchResult {
	animeId: number | string;
	title: string;
	source: string;
}

export interface DanmakuEpisode {
	episodeId: number | string;
	title: string;
}

const STORAGE_KEY = "danmaku-bindings";

/** Folders that never name a show when walking a path for a match query. */
const GENERIC_FOLDERS = new Set([
	"anime",
	"animes",
	"tv",
	"movie",
	"movies",
	"media",
	"video",
	"videos",
	"download",
	"downloads",
	"bd",
	"web",
	"web-dl",
	"hd",
	"fhd",
	"uhd",
	"1080p",
	"720p",
	"2160p",
	"4k",
	"zijian",
	"oldanime",
	"playlist",
	"index",
	"master",
]);
const GENERIC_EXTENSIONS = /\.(mp4|mkv|webm|avi|mov|m4v|flv|ts|m3u8|mpd)$/i;
const SEASON_FOLDER = /^(?:season|s)\s*(\d{1,2})$/i;
const PLAYLIST_NAME = /^(?:playlist|index|master|media|stream)\.(?:m3u8|mpd|mp4)$/i;
const YEAR_SEGMENT = /^(?:19|20)\d{2}$/;
const DATE_SEGMENT = /^\d{1,4}$/;
const TRAILING_SLASHES = /\/+$/;
const SEASON_EPISODE = /s(\d{1,2})\s*e(\d{1,3})/i;
const EPISODE_ONLY = /e(?:p)?\s*(\d{1,3})/i;
const EPISODE_CN = /第\s*(\d{1,3})\s*[话話集]/;
const STANDALONE_NUMBER = /(?:^|[\s._-])(\d{1,3})(?=[\s._-]|$)/g;
const BRACKETED = /\[[^\]]*\]/g;
const RELEASE_JUNK =
	/\b(?:1080p|720p|2160p|4k|hdr|web-?dl|bluray|bdrip|hevc|avc|x26[45]|aac|flac|dts)\b/gi;
const TRAILING_EPISODE_NUMBER = /[\s._-]*\d{1,3}\s*$/;
const TITLE_SEPARATORS = /[._]+/g;
const WHITESPACE = /\s+/g;

/** Reads one stored entry; entries from before girigiri support carry no provider. */
function normalizeBinding(value: unknown): DanmakuBinding | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	const entry = value as {
		provider?: unknown;
		episodeId?: unknown;
		page?: unknown;
		url?: unknown;
		label?: unknown;
		offset?: unknown;
		auto?: unknown;
	};
	if (typeof entry.label !== "string" || entry.label === "") {
		return null;
	}
	const offset =
		typeof entry.offset === "number" && Number.isFinite(entry.offset) ? entry.offset : 0;
	const auto = entry.auto === true ? { auto: true } : {};
	if (entry.provider === "girigiri") {
		const page = typeof entry.page === "string" && entry.page !== "" ? entry.page : undefined;
		const url = typeof entry.url === "string" && entry.url !== "" ? entry.url : undefined;
		if (!page && !url) {
			return null;
		}
		return {
			provider: "girigiri",
			...(page ? { page } : {}),
			...(url ? { url } : {}),
			label: entry.label,
			offset,
			...auto,
		};
	}
	if (typeof entry.episodeId === "number" || typeof entry.episodeId === "string") {
		return {
			provider: "danmu-api",
			episodeId: entry.episodeId,
			label: entry.label,
			offset,
			...auto,
		};
	}
	return null;
}

function loadBindings(): Record<string, DanmakuBinding> {
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const bindings: Record<string, DanmakuBinding> = {};
			for (const [url, value] of Object.entries(parsed)) {
				const binding = normalizeBinding(value);
				if (binding) {
					bindings[url] = binding;
				}
			}
			return bindings;
		}
	} catch {
		// Unreadable storage simply starts empty; the table rebuilds by matching.
	}
	return {};
}

/**
 * The binding table, reactive so the settings panel and the layer follow a rebind.
 */
const bindings = shallowRef<Record<string, DanmakuBinding>>(loadBindings());
export { bindings as bindingsState };

let apiBase = "";

/** Set by the player from the settings; every call below reads the current value. */
export function setDanmakuApiBase(value: string) {
	const next = value.trim().replace(TRAILING_SLASHES, "");
	if (next === apiBase) {
		return;
	}
	apiBase = next;
	// Match answers belong to one server: a base that changes (including the keystrokes
	// while it is being typed) must not leave earlier failures cached for the new one.
	autoMatches.clear();
}

export function getDanmakuApiBase(): string {
	return apiBase;
}

const MAX_STORED_BINDINGS = 256;
const SENSITIVE_QUERY_KEYS = new Set([
	"api_key",
	"apikey",
	"token",
	"x-emby-token",
	"access_token",
]);

/**
 * Strip transient authentication query parameters (such as Emby `api_key`) before using
 * a playback URL as a persistent localStorage key, so tokens never land on disk and
 * bindings still match across sessions.
 */
export function normalizeBindingKey(videoUrl: string): string {
	try {
		const parsed = new URL(videoUrl);
		let changed = false;
		for (const key of [...parsed.searchParams.keys()]) {
			if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
				parsed.searchParams.delete(key);
				changed = true;
			}
		}
		return changed ? parsed.toString() : videoUrl;
	} catch {
		return videoUrl;
	}
}

function persist() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings.value));
	} catch {
		// Private browsing or storage limits: bindings still work for this session.
	}
}

export function getBinding(videoUrl: string): DanmakuBinding | null {
	const key = normalizeBindingKey(videoUrl);
	return bindings.value[key] ?? bindings.value[videoUrl] ?? null;
}

/**
 * The room's shared source as a binding, or null when there is none or it names a
 * different video (a room keeps one source per video; another video ignores it as stale).
 */
export function roomSourceBinding(
	videoUrl: string,
	source: RoomDanmakuSource | null | undefined,
): DanmakuBinding | null {
	if (!source || normalizeBindingKey(source.videoUrl) !== normalizeBindingKey(videoUrl)) {
		return null;
	}
	return {
		provider: source.provider,
		page: source.page,
		episodeId: source.episodeId,
		label: source.label,
		offset: source.offset,
	};
}

export function rememberBinding(videoUrl: string, binding: DanmakuBinding) {
	const key = normalizeBindingKey(videoUrl);
	const current = bindings.value[key];
	if (
		current?.provider === binding.provider &&
		current?.episodeId === binding.episodeId &&
		current?.page === binding.page &&
		current?.url === binding.url &&
		current?.label === binding.label &&
		(current?.offset ?? 0) === (binding.offset ?? 0) &&
		(current?.auto ?? false) === (binding.auto ?? false)
	) {
		return;
	}
	const next = { ...bindings.value };
	// Remove any legacy raw-URL entry with embedded token when saving the sanitized key.
	if (key !== videoUrl) {
		delete next[videoUrl];
	}
	delete next[key];
	next[key] = binding;
	const keys = Object.keys(next);
	while (keys.length > MAX_STORED_BINDINGS) {
		const oldest = keys.shift();
		if (oldest !== undefined) {
			delete next[oldest];
		}
	}
	bindings.value = next;
	persist();
}

export function forgetBinding(videoUrl: string) {
	const key = normalizeBindingKey(videoUrl);
	if (!(key in bindings.value) && !(videoUrl in bindings.value)) {
		return;
	}
	const next = { ...bindings.value };
	delete next[key];
	delete next[videoUrl];
	bindings.value = next;
	persist();
}

/** Drops every stored binding; the settings panel offers this as a clean-slate escape. */
export function clearBindings() {
	bindings.value = {};
	try {
		localStorage.removeItem(STORAGE_KEY);
	} catch {
		// Nothing to clean when storage is unavailable.
	}
}

/** The comment track URL for a danmu-api binding; null for any other provider. */
export function trackUrl(binding: DanmakuBinding): string | null {
	if (!apiBase || binding.provider !== "danmu-api" || binding.episodeId === undefined) {
		return null;
	}
	return `${apiBase}/api/v2/comment/${encodeURIComponent(String(binding.episodeId))}?format=xml`;
}

/** Whether this URL is even a candidate for the aggregator (plain http(s) media links). */
export function looksLikeRemoteCandidate(videoUrl: string): boolean {
	try {
		const url = new URL(videoUrl);
		return (
			(url.protocol === "https:" || url.protocol === "http:") && url.pathname.includes(".")
		);
	} catch {
		return false;
	}
}

/**
 * Builds the query the aggregator's matcher understands from a media URL:
 * `.../SHIROBAKO/06.mp4` -> `SHIROBAKO S01E06`, `.../Show.S02E05.1080p.mkv` -> `Show S02E05`,
 * `.../PerfectBlue/playlist.m3u8` -> `PerfectBlue` (a movie has no episode).
 */
export function synthesizeMatchQuery(videoUrl: string): string | null {
	let url: URL;
	try {
		url = new URL(videoUrl);
	} catch {
		return null;
	}
	const segments = url.pathname
		.split("/")
		.filter(Boolean)
		.map(segment => {
			try {
				return decodeURIComponent(segment);
			} catch {
				return segment;
			}
		});
	if (segments.length === 0) {
		return null;
	}

	// A playlist URL names its own folder, and the real file name (if any) sits in front.
	let fileIndex = segments.length - 1;
	if (PLAYLIST_NAME.test(segments[fileIndex])) {
		fileIndex--;
	}
	if (fileIndex < 0) {
		return null;
	}
	const file = segments[fileIndex];

	let season: number | null = null;
	let episode: number | null = null;
	const seasonEpisode = file.match(SEASON_EPISODE);
	if (seasonEpisode) {
		season = Number.parseInt(seasonEpisode[1], 10);
		episode = Number.parseInt(seasonEpisode[2], 10);
	} else {
		const episodeOnly = file.match(EPISODE_ONLY) ?? file.match(EPISODE_CN);
		if (episodeOnly) {
			episode = Number.parseInt(episodeOnly[1], 10);
		} else {
			// A bare number names the episode: the file itself (`06.mp4`,
			// `[Group] SHIROBAKO 06 [1080p].mkv`) or the folder a playlist was unwrapped
			// from (`.../01/playlist.m3u8`). The last standalone number wins, so titles
			// that carry one themselves (`86 - 05.mkv`) still point at the episode.
			const numbers = [...file.matchAll(STANDALONE_NUMBER)];
			if (numbers.length > 0) {
				episode = Number.parseInt(numbers[numbers.length - 1][1], 10);
			}
		}
	}

	// The show's name is the first meaningful folder above the file, skipping years,
	// dates, season markers and generic media folders. Season markers are kept.
	let title: string | null = null;
	for (let index = fileIndex - 1; index >= 0; index--) {
		const segment = segments[index];
		const seasonMatch = segment.match(SEASON_FOLDER);
		if (seasonMatch) {
			if (season === null) {
				season = Number.parseInt(seasonMatch[1], 10);
			}
			continue;
		}
		if (
			DATE_SEGMENT.test(segment) ||
			YEAR_SEGMENT.test(segment) ||
			GENERIC_FOLDERS.has(segment.toLowerCase())
		) {
			continue;
		}
		title = segment;
		break;
	}
	if (!title) {
		title = file
			.replace(GENERIC_EXTENSIONS, "")
			.replace(BRACKETED, " ")
			.replace(SEASON_EPISODE, " ")
			.replace(RELEASE_JUNK, " ");
		if (episode !== null) {
			// The episode number is part of the query below, not of the title.
			title = title.replace(TRAILING_EPISODE_NUMBER, " ");
		}
	}
	title = title.replace(TITLE_SEPARATORS, " ").replace(WHITESPACE, " ").trim();
	if (!title) {
		return null;
	}

	if (episode === null) {
		return title;
	}
	return `${title} S${String(season ?? 1).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}

/**
 * One match request per video at a time. A success is remembered for the session; a miss
 * is dropped so the next load tries again (an outage or a slow first probe must not leave
 * the video unmatched until a page reload).
 */
const autoMatches = new Map<string, Promise<DanmakuBinding | null>>();
const AUTO_MATCH_CACHE_MAX = 64;
/** A matching service that hangs must not leave the layer waiting forever. */
const MATCH_TIMEOUT_MS = 8_000;

export function autoMatch(videoUrl: string): Promise<DanmakuBinding | null> {
	const cached = autoMatches.get(videoUrl);
	if (cached) {
		return cached;
	}
	const request = runAutoMatch(videoUrl).then(binding => {
		if (!binding) {
			autoMatches.delete(videoUrl);
		}
		return binding;
	});
	autoMatches.set(videoUrl, request);
	while (autoMatches.size > AUTO_MATCH_CACHE_MAX) {
		const oldest = autoMatches.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		autoMatches.delete(oldest);
	}
	return request;
}

async function runAutoMatch(videoUrl: string): Promise<DanmakuBinding | null> {
	const query = synthesizeMatchQuery(videoUrl);
	if (!query || !apiBase) {
		return null;
	}
	try {
		const response = await fetch(`${apiBase}/api/v2/match`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ fileName: query }),
			signal: timeoutSignal(MATCH_TIMEOUT_MS),
		});
		if (!response.ok) {
			return null;
		}
		const body = await response.json();
		if (!body?.isMatched || !Array.isArray(body.matches) || body.matches.length === 0) {
			return null;
		}
		const match = body.matches[0];
		if (match?.episodeId === undefined) {
			return null;
		}
		const label = [match.animeTitle, match.episodeTitle].filter(Boolean).join(" · ");
		return { provider: "danmu-api", episodeId: match.episodeId, label, offset: 0, auto: true };
	} catch {
		// A matching service that is down must not surface as an error.
		return null;
	}
}

export async function searchAnime(keyword: string): Promise<DanmakuSearchResult[]> {
	const query = keyword.trim();
	if (!apiBase || !query) {
		return [];
	}
	try {
		const response = await fetch(
			`${apiBase}/api/v2/search/anime?keyword=${encodeURIComponent(query)}`,
			{ signal: timeoutSignal(MATCH_TIMEOUT_MS) },
		);
		if (!response.ok) {
			return [];
		}
		const body = await response.json();
		const list = Array.isArray(body?.animes) ? body.animes : [];
		return list
			.filter((item: { animeId?: unknown }) => item?.animeId !== undefined)
			.map((item: { animeId: number | string; animeTitle?: string; source?: string }) => ({
				animeId: item.animeId,
				title: item.animeTitle ?? "",
				source: item.source ?? "",
			}));
	} catch {
		return [];
	}
}

export async function fetchEpisodes(animeId: number | string): Promise<DanmakuEpisode[]> {
	if (!apiBase) {
		return [];
	}
	try {
		const response = await fetch(
			`${apiBase}/api/v2/bangumi/${encodeURIComponent(String(animeId))}`,
			{ signal: timeoutSignal(MATCH_TIMEOUT_MS) },
		);
		if (!response.ok) {
			return [];
		}
		const body = await response.json();
		const list = Array.isArray(body?.bangumi?.episodes) ? body.bangumi.episodes : [];
		return list
			.filter((item: { episodeId?: unknown }) => item?.episodeId !== undefined)
			.map((item: { episodeId: number | string; episodeTitle?: string }) => ({
				episodeId: item.episodeId,
				title: item.episodeTitle ?? "",
			}));
	} catch {
		return [];
	}
}

export const danmuApiProvider: DanmakuProvider = {
	id: "danmu-api",
	resolve(videoUrl) {
		const binding = getBinding(videoUrl);
		return binding ? trackUrl(binding) : null;
	},
	load(url) {
		return loadDanmaku(url);
	},
};
