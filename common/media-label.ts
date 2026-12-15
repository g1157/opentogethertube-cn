import type { QueueItem } from "./models/video.js";

const QUERY_FRAGMENT_SEPARATOR = /[?#]/;
const HTTP_URL = /^https?:\/\//i;
const CHINESE_EPISODE = /第\s*([零〇一二两三四五六七八九十百\d]{1,6})\s*[集话期]/;
const SEASON_EPISODE = /(?:^|[^a-z\d])s(\d{1,2})[\s._-]*e(\d{1,4})(?!\d)/i;
const EPISODE = /(?:^|[^a-z\d])(?:ep(?:isode)?|e)[\s._-]*(\d{1,4})(?!\d)/i;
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

export function nowPlayingDetails(video: QueueItem | null) {
	if (!video?.id) {
		return { title: "", episode: null, season: null };
	}
	const file = filename(video.id);
	const title = HTTP_URL.test(video.title?.trim() ?? "")
		? filename(video.title!.trim())
		: video.title?.trim() || file;
	const candidates = [title, file];
	for (const text of candidates) {
		const chinese = text.match(CHINESE_EPISODE);
		if (chinese) {
			return { title, episode: chinese[1], season: null };
		}
		const season = text.match(SEASON_EPISODE);
		if (season) {
			return { title, episode: String(Number(season[2])), season: String(Number(season[1])) };
		}
		const episode = text.match(EPISODE);
		if (episode) {
			return { title, episode: String(Number(episode[1])), season: null };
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
const UNSAFE_TITLE =
	/[\\/?#=&%@]|https?:|(?:token|signature|api[_-]?key|authorization)\b|[a-z\d_-]{32,}/i;
const NUMBER_ONLY = /^\d{1,3}(?:\.(?:mp4|m4v|mkv|webm|m3u8|mpd))?$/i;
const MEDIA_EXTENSION = /\.(?:mp4|m4v|mkv|webm|m3u8|mpd)$/i;

export function mediaLabel(video: QueueItem | null): MediaLabel | undefined {
	if (!video?.id) {
		return;
	}
	const { episode, season } = nowPlayingDetails(video);
	let title = video.title?.trim() ?? "";
	if (title === video.id || title.length > 160 || UNSAFE_TITLE.test(title)) {
		title = "";
	}
	if (episode && title) {
		// Extract the episode once, even for a title like "Show S02E07".
		title = NUMBER_ONLY.test(title)
			? ""
			: title
					.replace(MEDIA_EXTENSION, "")
					.replace(CHINESE_EPISODE, " ")
					.replace(SEASON_EPISODE, " ")
					.replace(EPISODE, " ")
					.replace(/^[\s._-]+|[\s._-]+$/g, "")
					.replace(/\s{2,}/g, " ");
	}
	if (!episode && !title) {
		return;
	}
	return { ...(title && { title }), ...(episode && { episode }), ...(season && { season }) };
}
