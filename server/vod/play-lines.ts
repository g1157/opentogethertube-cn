import type { VodPlayEpisode, VodPlayEpisodeKind, VodPlayLine } from "./types.js";

const DIRECT_VIDEO_EXT = /\.(?:mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i;
const HLS_URL_PATTERN = /\.m3u8(?:[?#]|$)|\/m3u8(?:\/|[?#]|$)/i;
const UNSUPPORTED_SCHEME = /^(?:magnet|ed2k|thunder|ftp|clan):/i;
const HTTP_URL_RE = /^https?:\/\//i;
const PLAY_PAGE_RE = /^(https?:\/\/[^/?#]+)\/play\/([^/?#]+)\/?$/i;
const M3U8_FLAG_RE = /m3u8/i;
const SHARE_PATH_RE = /\/share\//i;
const HTML_EXT_RE = /\.html?(?:[?#]|$)/i;
const DRIVE_SHARE_HOSTS = [
	/(?:^|\.)pan\.quark\.cn$/i,
	/(?:^|\.)drive\.uc\.cn$/i,
	/(?:^|\.)(?:alipan|aliyundrive)\.com$/i,
	/(?:^|\.)pan\.baidu\.com$/i,
	/(?:^|\.)pan\.xunlei\.com$/i,
	/(?:^|\.)cloud\.189\.cn$/i,
	/(?:^|\.)115\.com$/i,
];

/** Clean common JSON escaping and entity artifacts from CMS play URLs. */
export function normalizePlayUrl(raw: unknown): string {
	let url = String(raw ?? "")
		.trim()
		.replace(/^["']+|["']+$/g, "")
		.replace(/\\\//g, "/")
		.replace(/\\u002f/gi, "/")
		.replace(/&amp;/gi, "&");
	if (url.startsWith("//")) {
		url = `https:${url}`;
	}
	return url;
}

/**
 * MacCMS "cloud playback" lines often point at an HTML player page (`/play/<token>`),
 * while the actual stream is the sibling `/play/<token>/index.m3u8`.
 *
 * Only `/play/<token>` shapes are derivable: `/share/<hash>` pages resolve to a
 * different CDN path and are intentionally left untouched.
 */
export function derivePlayPageMediaUrl(raw: string): string {
	const url = normalizePlayUrl(raw);
	if (!HTTP_URL_RE.test(url)) {
		return "";
	}
	const match = PLAY_PAGE_RE.exec(url);
	if (!match) {
		return "";
	}
	return `${match[1]}/play/${match[2]}/index.m3u8`;
}

function isDriveShareUrl(url: string): boolean {
	try {
		const host = new URL(url).hostname;
		return DRIVE_SHARE_HOSTS.some(pattern => pattern.test(host));
	} catch {
		return false;
	}
}

export function classifyEpisodeUrl(
	rawUrl: string,
	flag = "",
): { url: string; rawUrl?: string; kind: VodPlayEpisodeKind } {
	const url = normalizePlayUrl(rawUrl);
	if (!url || UNSUPPORTED_SCHEME.test(url) || !HTTP_URL_RE.test(url) || isDriveShareUrl(url)) {
		return { url, kind: "unsupported" };
	}
	if (HLS_URL_PATTERN.test(url)) {
		return { url, kind: "hls" };
	}
	if (DIRECT_VIDEO_EXT.test(url)) {
		return { url, kind: "direct" };
	}
	const derived = derivePlayPageMediaUrl(url);
	if (derived) {
		return { url: derived, rawUrl: url, kind: "derived-hls" };
	}
	// Some CMS lines omit `.m3u8` on dedicated m3u8 flags with query tokens.
	if (M3U8_FLAG_RE.test(flag) && !SHARE_PATH_RE.test(url) && !HTML_EXT_RE.test(url)) {
		return { url, kind: "hls" };
	}
	return { url, kind: "unsupported" };
}

function lineRank(line: VodPlayLine): number {
	const flagLower = line.flag.toLowerCase();
	const m3u8Bonus = flagLower.includes("m3u8") ? -1 : 0;
	switch (line.kind) {
		case "hls":
			return 0 + m3u8Bonus;
		case "direct":
			return 10;
		case "derived-hls":
			return 20;
		default:
			return 100;
	}
}

/**
 * Parse MacCMS `vod_play_from` + `vod_play_url` (`$$$` line groups, `#` episodes, `$` name/url),
 * classify every episode, deduplicate identical line payloads, and rank directly playable lines first.
 */
export function parseVodPlayLines(vodPlayFrom?: string, vodPlayUrl?: string): VodPlayLine[] {
	const flags = String(vodPlayFrom ?? "").split("$$$");
	const groups = String(vodPlayUrl ?? "").split("$$$");
	const count = Math.max(flags.length, groups.length);
	const lines: VodPlayLine[] = [];
	const seenBySignature = new Map<string, number>();

	for (let i = 0; i < count; i += 1) {
		const rawFlag = (flags[i] ?? "").trim() || `线路 ${i + 1}`;
		const rawGroup = (groups[i] ?? "").trim();
		if (!rawGroup) {
			continue;
		}
		const episodes: VodPlayEpisode[] = [];
		const entries = rawGroup.split("#");
		for (let epIdx = 0; epIdx < entries.length; epIdx += 1) {
			const entry = entries[epIdx].trim();
			if (!entry) {
				continue;
			}
			const cut = entry.indexOf("$");
			const rawName = cut >= 0 ? entry.slice(0, cut).trim() : "";
			const rawUrl = cut >= 0 ? entry.slice(cut + 1).trim() : entry;
			const classified = classifyEpisodeUrl(rawUrl, rawFlag);
			if (!classified.url) {
				continue;
			}
			episodes.push({
				name: rawName || (entries.length === 1 ? "正片" : `第${epIdx + 1}集`),
				url: classified.url,
				...(classified.rawUrl ? { rawUrl: classified.rawUrl } : {}),
				kind: classified.kind,
			});
		}
		if (episodes.length === 0) {
			continue;
		}

		const playableCount = episodes.filter(ep => ep.kind !== "unsupported").length;
		const dominantKind: VodPlayEpisodeKind =
			episodes.find(ep => ep.kind === "hls")?.kind ??
			episodes.find(ep => ep.kind === "direct")?.kind ??
			episodes.find(ep => ep.kind === "derived-hls")?.kind ??
			"unsupported";

		const candidate: VodPlayLine = {
			flag: rawFlag,
			kind: dominantKind,
			playable: playableCount > 0,
			episodes,
		};

		// Deduplicate lines whose resolved episode URLs are identical, preferring the
		// higher-ranked native line (e.g. native `hls` over earlier `derived-hls`).
		const sig = episodes.map(ep => ep.url).join("|");
		const existingIdx = seenBySignature.get(sig);
		if (existingIdx !== undefined) {
			if (lineRank(candidate) < lineRank(lines[existingIdx])) {
				lines[existingIdx] = candidate;
			}
			continue;
		}
		seenBySignature.set(sig, lines.length);
		lines.push(candidate);
	}

	lines.sort((a, b) => {
		const diff = lineRank(a) - lineRank(b);
		if (diff !== 0) {
			return diff;
		}
		return b.episodes.length - a.episodes.length;
	});

	return lines;
}

/** Pick the best fallback line skipping already-failed flags (bounded, never loops). */
export function pickFallbackVodLine(
	lines: VodPlayLine[],
	attemptedFlags: string[],
	episodeIndex: number,
): { line: VodPlayLine; episode: VodPlayEpisode } | null {
	const skip = new Set(attemptedFlags);
	const safeIndex = Number.isInteger(episodeIndex) && episodeIndex >= 0 ? episodeIndex : 0;
	for (const line of lines) {
		if (!line.playable || skip.has(line.flag) || line.episodes.length === 0) {
			continue;
		}
		const episode = line.episodes[safeIndex] ?? line.episodes[0];
		if (episode && episode.kind !== "unsupported") {
			return { line, episode };
		}
	}
	return null;
}
