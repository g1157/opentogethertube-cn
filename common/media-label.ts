import type { QueueItem } from "./models/video.js";

const QUERY_FRAGMENT_SEPARATOR = /[?#]/;
const HTTP_URL = /^https?:\/\//i;
const CHINESE_EPISODE = /第\s*([零〇一二两三四五六七八九十百\d]{1,6})\s*[集话期]/;
const SEASON_EPISODE = /(^|[^a-z\d])s(\d{1,2})[\s._-]*e(\d{1,4})(?!\d)/i;
const EPISODE = /(^|[^a-z\d])(?:ep(?:isode)?|e)[\s._-]*(\d{1,4})(?!\d)/i;
const NUMBERED_MEDIA_FILE = /^(\d{1,3})\.(?:mp4|m4v|mkv|webm|m3u8|mpd)$/i;

/** Use the filename, never query parameters or signed credentials, as a missing-title fallback. */
function filename(value: string): string {
	let path = value.split(QUERY_FRAGMENT_SEPARATOR, 1)[0];
	try {
		path = new URL(value).pathname;
	} catch {
		/* Provider IDs need not be URLs. */
	}
	const name = path.split("/").pop() ?? "";
	try {
		return decodeURIComponent(name);
	} catch {
		return name;
	}
}

// Detect address and credential syntax, not punctuation in names like AC/DC or Q&A.
const ADDRESS =
	/https?:|:\/\/|^Full Link:|\\|^(?:\.{0,2}|~)\/|\/\/|\.[a-z\d]{1,63}(?::\d{1,5})?\/|\/\S+\.(?:mp4|m4v|webm|mkv|m3u8|mpd)\b/i;
const CREDENTIAL =
	/[^\s@]@[^\s@]|[?&#][\w.%-]+=|\b(?:access_token|token|sig|signature|api[_-]?key|auth(?:orization)?|password)\s*[:=]|%(?:2f|3a|3d|3f|40|5c)/i;
const LONG_WORD = /[\w-]{32,}/g;
const OPAQUE_ID = /[\d_-]|[a-f]{32,}/i;

export function safeMediaText(text?: string): string {
	const value = text?.trim() ?? "";
	return ADDRESS.test(value) ||
		CREDENTIAL.test(value) ||
		value.match(LONG_WORD)?.some(word => OPAQUE_ID.test(word))
		? ""
		: value;
}

export function nowPlayingDetails(video: QueueItem | null) {
	if (!video?.id) {
		return { title: "", episode: null, season: null };
	}
	const file = filename(video.id);
	const raw = video.title?.trim() ?? "";
	const title = safeMediaText(HTTP_URL.test(raw) ? filename(raw) : raw || file);
	const candidates = [title, file];
	for (const text of candidates) {
		const chinese = text.match(CHINESE_EPISODE);
		if (chinese) {
			return { title, episode: chinese[1], season: null };
		}
		const season = text.match(SEASON_EPISODE);
		if (season) {
			return { title, episode: String(Number(season[3])), season: String(Number(season[2])) };
		}
		const episode = text.match(EPISODE);
		if (episode) {
			return { title, episode: String(Number(episode[2])), season: null };
		}
	}
	// A bare numbered media filename is unambiguous; years, resolutions and arbitrary trailing IDs are not.
	const numbered = file.match(NUMBERED_MEDIA_FILE);
	return { title, episode: numbered ? String(Number(numbered[1])) : null, season: null };
}

export interface MediaLabel {
	title?: string;
	episode?: string;
	season?: string;
}

// A label outlives the source. Keep only explicit display metadata and parsed numbers.
// Never copy a path, raw provider ID, signed URL or query into note storage.
const NUMBER_ONLY = /^\d{1,3}(?:\.(?:mp4|m4v|mkv|webm|m3u8|mpd))?$/i;
const MEDIA_EXTENSION = /\.(?:mp4|m4v|mkv|webm|m3u8|mpd)$/i;

export function mediaLabel(video: QueueItem | null): MediaLabel | undefined {
	if (!video?.id) {
		return;
	}
	const { episode, season } = nowPlayingDetails(video);
	let title = safeMediaText(video.title);
	if (title === video.id || title.length > 160) {
		title = "";
	}
	if (episode && title) {
		// Extract the episode once, even for a title like "Show S02E07".
		title = NUMBER_ONLY.test(title)
			? ""
			: title
					.replace(MEDIA_EXTENSION, "")
					.replace(CHINESE_EPISODE, " ")
					.replace(SEASON_EPISODE, "$1 ")
					.replace(EPISODE, "$1 ")
					.replace(/^[\s._-]+|[\s._-]+$/g, "")
					.replace(/\s{2,}/g, " ");
	}
	if (!episode && !title) {
		return;
	}
	return { ...(title && { title }), ...(episode && { episode }), ...(season && { season }) };
}
