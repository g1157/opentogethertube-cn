export type SubtitleFormat = "vtt" | "ass";

/** Maps subtitle MIME content types to the internal format used to pick a renderer. */
export const SUBTITLE_CONTENT_TYPES: Record<string, SubtitleFormat> = {
	"text/vtt": "vtt",
	"text/x-ssa": "ass",
};

const SUBTITLE_EXTENSIONS: Record<string, SubtitleFormat> = {
	vtt: "vtt",
	ass: "ass",
	ssa: "ass",
};

export const MAX_SUBTITLE_URL_LENGTH = 2048;

const HTTP_PROTOCOL = /^https?:$/;
const NUMERIC_HOST = /^[\d.]+$/;
const LOCAL_HOST = /(^|\.)(localhost|local|internal|test|invalid)$/;
const UPLOADED_SUBTITLE_PATH =
	/^(?:\/[A-Za-z0-9._~-]+)*\/api\/subtitle\/[a-f0-9]{32}\.(?:vtt|ass)$/;
const BOM_PREFIX = /^\uFEFF/;
const NEWLINE_SEQUENCE = /\r\n?/g;
const VTT_HEADER = /^WEBVTT(?:[ \t\n]|$)/;
const SRT_HOUR_TIMESTAMP = /(\d{1,2}:\d{2}:\d{2}),(\d{3})/g;
const SRT_MINUTE_TIMESTAMP = /(\d{1,2}:\d{2}),(\d{3})/g;

/**
 * Uploaded subtitles are served by this server under a random, unguessable id. They are
 * intentionally relative paths so self-hosted deployments behind an IP or localhost do not
 * need a public DNS name just to attach a subtitle file.
 */
export function isUploadedSubtitleUrl(value: string): boolean {
	if (value.length > MAX_SUBTITLE_URL_LENGTH || !value.startsWith("/")) {
		return false;
	}
	if (value.startsWith("//") || value.includes("?") || value.includes("#")) {
		return false;
	}
	return UPLOADED_SUBTITLE_PATH.test(value);
}

/**
 * A subtitle URL that every viewer's browser may load: a public http(s) link. This mirrors
 * the ott-edge media guard — IP literals, localhost-style names and credentials are
 * rejected so a queue item cannot point viewers at their own network.
 */
export function isPublicSubtitleUrl(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	const host = url.hostname.toLowerCase();
	return (
		HTTP_PROTOCOL.test(url.protocol) &&
		!url.username &&
		!url.password &&
		value.length <= MAX_SUBTITLE_URL_LENGTH &&
		host.includes(".") &&
		!NUMERIC_HOST.test(host) &&
		!host.includes(":") &&
		!host.startsWith("[") &&
		!LOCAL_HOST.test(host)
	);
}

/** Determines the subtitle format from a URL's file extension, or null if unsupported/unparseable. */
export function getSubtitleFormatFromUrl(url: string): SubtitleFormat | null {
	let pathname: string;
	try {
		const base =
			url.startsWith("/") && !url.startsWith("//") ? "http://relative.invalid" : undefined;
		pathname = base ? new URL(url, base).pathname : new URL(url).pathname;
	} catch {
		return null;
	}
	const ext = pathname.split(".").pop()?.toLowerCase();
	if (!ext) {
		return null;
	}
	return SUBTITLE_EXTENSIONS[ext] ?? null;
}

/**
 * Convert a SubRip file into a WebVTT document that the browser's native track renderer
 * accepts. Cue identifiers are kept; only the header and millisecond separator change.
 */
export function srtToVtt(content: string): string {
	const normalized = content.replace(BOM_PREFIX, "").replace(NEWLINE_SEQUENCE, "\n").trim();
	const body = normalized
		.replace(SRT_HOUR_TIMESTAMP, "$1.$2")
		.replace(SRT_MINUTE_TIMESTAMP, "$1.$2");
	return `WEBVTT\n\n${body}\n`;
}

/** Ensure a WebVTT document has the required header without duplicating it. */
export function normalizeVtt(content: string): string {
	const normalized = content.replace(BOM_PREFIX, "").replace(NEWLINE_SEQUENCE, "\n").trimStart();
	if (VTT_HEADER.test(normalized)) {
		return normalized.endsWith("\n") ? normalized : `${normalized}\n`;
	}
	return `WEBVTT\n\n${normalized}${normalized.endsWith("\n") ? "" : "\n"}`;
}
