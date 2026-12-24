import {
	DEFAULT_MAX_QUEUE_ITEMS,
	MAX_QUEUE_ADD_BATCH,
	MAX_VIDEO_ID_LENGTH,
} from "ott-common/constants.js";
import type { AddRequest } from "ott-common/models/messages.js";
import type { Video, VideoAdd, VideoId } from "ott-common/models/video.js";
import {
	getSubtitleFormatFromUrl,
	isPublicSubtitleUrl,
	isUploadedSubtitleUrl,
} from "ott-common/subtitles.js";
import { videoFromClientMetadata } from "./client-media-metadata.js";
import {
	BadApiArgumentException,
	UnsupportedSubtitleType,
	UnsupportedSubtitleUrl,
} from "./exceptions.js";
import { assertPublicMediaUrl } from "./ffprobe.js";
import InfoExtract from "./infoextractor.js";
import { assertQueueBatchSize, assertQueueCapacity } from "./queue-limits.js";

/**
 * Reject subtitle URLs that the viewers' browsers should not be told to load: the
 * extension picks the renderer, and the public-URL check keeps a queue item from
 * pointing every viewer at their own network.
 */
export async function assertUsableSubtitleUrl(subtitleUrl: string): Promise<void> {
	if (getSubtitleFormatFromUrl(subtitleUrl) === null) {
		throw new UnsupportedSubtitleType();
	}
	if (isUploadedSubtitleUrl(subtitleUrl)) {
		// Served by this server under a random id; it cannot point viewers at a LAN address.
		return;
	}
	if (!isPublicSubtitleUrl(subtitleUrl)) {
		throw new UnsupportedSubtitleUrl();
	}
	// The syntactic check cannot see a public-looking name that resolves to loopback or
	// a LAN address (nip.io and friends). Resolve it here, before every viewer's browser
	// is told to load it. The raw DNS error is not exposed to the room.
	try {
		await assertPublicMediaUrl(subtitleUrl);
	} catch {
		throw new UnsupportedSubtitleUrl();
	}
}

export function assertUsableVideoId(video: Partial<VideoId> | null | undefined): void {
	if (
		!video ||
		typeof video.service !== "string" ||
		typeof video.id !== "string" ||
		video.id.length === 0 ||
		video.id.length > MAX_VIDEO_ID_LENGTH
	) {
		throw new BadApiArgumentException("video", "Invalid video id");
	}
}

/**
 * Resolve a batch without losing the request order. Metadata-bearing items skip the
 * adapter entirely; everyone else still goes through the same admission path as before.
 */
export async function resolveAddedVideos(videos: VideoAdd[]): Promise<Video[]> {
	const supplied = videos.map(video => videoFromClientMetadata(video));
	if (supplied.every(video => video === undefined)) {
		// Strip arbitrary client-supplied fields before bulk extraction so WS/REST
		// callers cannot inject unvalidated metadata into non-cache-safe services.
		const sanitized = videos.map(video => ({
			service: video.service,
			id: video.id,
			...(typeof video.subtitleUrl === "string" ? { subtitleUrl: video.subtitleUrl } : {}),
		}));
		return InfoExtract.getManyVideoInfo(sanitized);
	}
	return Promise.all(
		videos.map(async (request, index) => {
			const video =
				supplied[index] ?? (await InfoExtract.getVideoInfo(request.service, request.id));
			if (supplied[index] && request.subtitleUrl) {
				video.subtitleUrl = request.subtitleUrl;
			}
			return video;
		}),
	);
}

/** Normalize URL adds in place so the room event and undo keep the resolved identity. */
export function prepareQueueRequest(
	request: AddRequest,
	queued: number,
	maxItems = DEFAULT_MAX_QUEUE_ITEMS,
): void {
	if (
		request.url !== undefined &&
		(typeof request.url !== "string" || request.url.length > MAX_VIDEO_ID_LENGTH)
	) {
		throw new BadApiArgumentException("url", "Invalid video URL");
	}
	if (request.video) {
		assertUsableVideoId(request.video);
	}
	if (request.videos !== undefined) {
		if (!Array.isArray(request.videos)) {
			throw new BadApiArgumentException("videos", "Expected an array");
		}
		if (request.videos.length > MAX_QUEUE_ADD_BATCH) {
			assertQueueBatchSize(request.videos.length);
		}
		for (const video of request.videos) {
			assertUsableVideoId(video);
		}
	}
	const requestedItems = Array.isArray(request.videos)
		? request.videos.length
		: request.video || request.url
			? 1
			: 0;
	assertQueueCapacity(maxItems, queued, requestedItems);

	if (request.url) {
		const adapter = InfoExtract.getServiceAdapterForURL(request.url);
		request.video = { service: adapter.serviceId, id: adapter.getVideoId(request.url) };
		assertUsableVideoId(request.video);
	}
}
