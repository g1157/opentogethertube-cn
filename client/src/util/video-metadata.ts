import {
	MAX_CLIENT_METADATA_DESCRIPTION_LENGTH,
	MAX_CLIENT_METADATA_LENGTH_SECONDS,
	MAX_CLIENT_METADATA_THUMBNAIL_LENGTH,
	MAX_CLIENT_METADATA_TITLE_LENGTH,
	MAX_VIDEO_ID_LENGTH,
} from "ott-common/constants";
import type { ClientVideoMetadata, Video, VideoAdd, VideoService } from "ott-common/models/video";

/** Only URL-addressed services may carry metadata from the browser. */
const URL_METADATA_SERVICES: ReadonlySet<VideoService> = new Set(["direct", "hls", "dash"]);

// Control characters are rejected by the server; strip them rather than letting a
// single odd title turn a whole queue add into a 400.
function cleanText(value: string, maxLength: number, keepNewlines: boolean): string {
	let cleaned = "";
	for (const char of value) {
		const code = char.charCodeAt(0);
		if (code > 0x1f && code !== 0x7f) {
			cleaned += char;
		} else if (keepNewlines && (code === 0x09 || code === 0x0a || code === 0x0d)) {
			cleaned += char;
		}
	}
	return cleaned.trim().slice(0, maxLength);
}

function safeHttpUrl(value: string, maxLength: number): string | undefined {
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > maxLength) {
		return undefined;
	}
	try {
		const parsed = new URL(trimmed);
		if (
			(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
			parsed.username !== "" ||
			parsed.password !== ""
		) {
			return undefined;
		}
		return trimmed;
	} catch {
		return undefined;
	}
}

/**
 * Turn a previewed URL-addressed source into the metadata payload the server accepts, so
 * adding it to the queue does not probe the media again (ffprobe is the slow part).
 */
export function buildClientVideoMetadata(source: Video): ClientVideoMetadata | undefined {
	if (!URL_METADATA_SERVICES.has(source.service)) {
		return undefined;
	}
	if (!safeHttpUrl(source.id, MAX_VIDEO_ID_LENGTH)) {
		return undefined;
	}
	if (typeof source.title !== "string" || typeof source.mime !== "string") {
		return undefined;
	}
	const title = cleanText(source.title, MAX_CLIENT_METADATA_TITLE_LENGTH, false);
	if (title.length === 0 || source.mime.length === 0 || source.mime.length > 100) {
		return undefined;
	}
	const metadata: ClientVideoMetadata = {
		title,
		mime: source.mime,
	};
	if (typeof source.description === "string") {
		metadata.description = cleanText(
			source.description,
			MAX_CLIENT_METADATA_DESCRIPTION_LENGTH,
			true,
		);
	}
	if (
		typeof source.length === "number" &&
		Number.isFinite(source.length) &&
		source.length >= 0 &&
		source.length <= MAX_CLIENT_METADATA_LENGTH_SECONDS
	) {
		const length = Math.ceil(source.length);
		if (length > 0) {
			metadata.length = length;
		}
	}
	if (typeof source.thumbnail === "string") {
		const thumbnail = safeHttpUrl(source.thumbnail, MAX_CLIENT_METADATA_THUMBNAIL_LENGTH);
		if (thumbnail !== undefined) {
			metadata.thumbnail = thumbnail;
		}
	}
	if (
		typeof source.width === "number" &&
		Number.isInteger(source.width) &&
		source.width >= 1 &&
		source.width <= 16384
	) {
		metadata.width = source.width;
	}
	if (
		typeof source.height === "number" &&
		Number.isInteger(source.height) &&
		source.height >= 1 &&
		source.height <= 16384
	) {
		metadata.height = source.height;
	}
	if (typeof source.isLive === "boolean") {
		metadata.isLive = source.isLive;
	}
	if (typeof source.cors === "boolean") {
		metadata.cors = source.cors;
	}
	if (source.mediaAccess) {
		metadata.mediaAccess = source.mediaAccess;
	}
	return metadata;
}

/** Queue payload for one previewed video; keeps only identity for service adapters. */
export function toQueueAddVideo(source: Video): VideoAdd {
	const metadata = buildClientVideoMetadata(source);
	return metadata
		? { service: source.service, id: source.id, metadata }
		: { service: source.service, id: source.id };
}
