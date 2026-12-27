import { fetchManifestText } from "./parsing/manifest-fetch.js";
import { parseHlsManifestAsync } from "./parsing/hls-metadata.js";
import URL from "node:url";
import { assertPublicMediaUrl } from "../ffprobe.js";
import { corsFromHeaders } from "./cors-probe.js";
import { appOriginFromHostname, probeMediaAccess, type MediaAccessProbe } from "./media-access.js";
import { OttException } from "ott-common/exceptions.js";
import type { Video } from "ott-common/models/video.js";
import { LocalFileException, UnsupportedMimeTypeException } from "../exceptions.js";
import { getLogger } from "../logger.js";
import { getMimeType, isSupportedMimeType } from "../mime.js";
import { conf } from "../ott-config.js";
import { ServiceAdapter } from "../serviceadapter.js";

const log = getLogger("hls");
const HLS_MANIFEST_ACCEPT =
	"application/vnd.apple.mpegurl,application/x-mpegURL,text/plain;q=0.9,*/*;q=0.8";
const HLS_URL_REGEX = /\/*\.(m3u8?)$/;

export default class HlsVideoAdapter extends ServiceAdapter {
	get serviceId(): "hls" {
		return "hls";
	}

	get isCacheSafe(): boolean {
		return false;
	}

	isCollectionURL(link: string): boolean {
		return false;
	}

	getVideoId(link: string): string {
		return link;
	}

	canHandleURL(link: string): boolean {
		const url = URL.parse(link);
		return HLS_URL_REGEX.test((url.path ?? "/").split("?")[0]);
	}

	async fetchVideoInfo(link: string): Promise<Video> {
		const url = URL.parse(link);
		if (url.protocol === "file:") {
			throw new LocalFileException();
		}
		const fileName = (url.pathname ?? "").split("/").slice(-1)[0].trim();
		const extension = fileName.split(".").slice(-1)[0];
		const mime = getMimeType(extension) ?? "unknown";
		if (!isSupportedMimeType(mime)) {
			throw new UnsupportedMimeTypeException(mime);
		}
		return await this.handleM3u8(url);
	}

	async handleM3u8(url: URL.UrlWithStringQuery): Promise<Video> {
		const appOrigin = appOriginFromHostname(conf.get("hostname"));
		// Manifest URLs are user supplied; never follow redirects that could land on an
		// intranet address and only fetch hosts that resolve publicly.
		await assertPublicMediaUrl(url.href);
		const resp = await fetchManifestText(url.href, {
			accept: HLS_MANIFEST_ACCEPT,
			origin: appOrigin,
		});
		const cors = corsFromHeaders(resp.headers as Record<string, unknown>, appOrigin);
		const manifest = await parseHlsManifestAsync(String(resp.data ?? ""));

		let duration = 0;
		let title: string | undefined;
		let width: number | undefined;
		let height: number | undefined;
		let isLive = false;
		// The media playlist lists the segments the browser will actually fetch; remember
		// where it lives so relative segment URLs can be resolved against it.
		const mediaPlaylist = { url: url.href, segments: manifest.segments };

		// The m3u8 manifest can be a master playlist containing other playlists or a media playlist containing segments.
		// If it has variants, we find the lowest bitrate one and extract the duration from it.
		// Otherwise, we assume it's a media playlist and calculate the duration from its segments.
		if (manifest.variants.length > 0) {
			for (const variant of manifest.variants) {
				if (
					variant.width &&
					variant.height &&
					variant.width > 0 &&
					variant.height > 0 &&
					(!width || variant.width > width)
				) {
					width = variant.width;
					height = variant.height;
				}
			}
			const lowestBitrateVariant = manifest.variants.reduce((acc, cur) =>
				cur.bandwidth < acc.bandwidth ? cur : acc,
			);
			const playlistUrl = URL.resolve(url.href, lowestBitrateVariant.uri);
			log.silly(`new playlist path ${playlistUrl}`);
			await assertPublicMediaUrl(playlistUrl);
			const respStreams = await fetchManifestText(playlistUrl, {
				accept: HLS_MANIFEST_ACCEPT,
				origin: appOrigin,
			});
			const manifest2 = await parseHlsManifestAsync(String(respStreams.data ?? ""));
			duration = manifest2.totalDuration;
			title = manifest2.segments[0]?.title;
			isLive = manifest2.isLive;
			mediaPlaylist.url = playlistUrl;
			mediaPlaylist.segments = manifest2.segments;
		} else {
			duration = manifest.totalDuration;
			title = manifest.segments[0]?.title;
			isLive = manifest.isLive;
		}

		if (duration === 0) {
			throw new M3u8ParseError("Duration of the selected playlist is 0");
		}

		const access = await this.probeSegmentAccess(
			mediaPlaylist.url,
			mediaPlaylist.segments,
			appOrigin,
		);

		return {
			service: "hls",
			id: url.href,
			title: title ?? url.href,
			description: `Full Link: ${url.href}`,
			mime: "application/x-mpegURL",
			length: isLive ? undefined : duration,
			...(isLive ? { isLive: true } : {}),
			width,
			height,
			// A segment is what the browser actually downloads, so its answer beats the
			// playlist's when the two disagree.
			cors: access.cors ?? cors,
			...(access.mediaAccess ? { mediaAccess: access.mediaAccess } : {}),
			hls_url: url.href,
		};
	}

	/**
	 * Probe the first segment from an origin other than the host's own, which is what the
	 * player does. A playlist can be wide open while its segments are hotlink protected, so
	 * this is the only request whose answer predicts whether playback will work.
	 */
	private async probeSegmentAccess(
		playlistUrl: string,
		segments: { uri: string }[],
		appOrigin: string,
	): Promise<MediaAccessProbe> {
		const firstSegment = segments[0]?.uri;
		if (!firstSegment) {
			return {};
		}
		const segmentUrl = URL.resolve(playlistUrl, firstSegment);
		return await probeMediaAccess(segmentUrl, appOrigin);
	}
}

export class M3u8ParseError extends OttException {
	constructor(public readonly message: string) {
		super(message);
		this.name = "M3u8ParseError";
	}
}
