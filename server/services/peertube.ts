import { parseInstanceVideoId } from "./parsing/instance-video-id.js";
import { fetchPublicJson } from "./parsing/json-fetch.js";
import axios, { type AxiosResponse } from "axios";
import { ServiceAdapter } from "../serviceadapter.js";
import { conf } from "../ott-config.js";
import type { Video, VideoMetadata, VideoService } from "ott-common/models/video.js";

const PEERTUBE_WATCH_PATH_REGEX = /^\/w\/\w+/;

interface PeertubeApiVideo {
	uuid: string;
	shortUUID: string;
	name: string;
	truncatedDescription: string;
	description: string;
	duration: number;
	thumbnailPath: string;
	files: {
		id: number;
		resolution: {
			id: number;
			label: string;
		};
		fileUrl: string;
	}[];
	streamingPlaylists: {
		id: number;
		playlistUrl: string;
	}[];
}

export default class PeertubeAdapter extends ServiceAdapter {
	api = axios.create({
		headers: { "User-Agent": `OpenTogetherTube @ ${conf.get("hostname")}` },
	});

	allowedHosts: string[] = [];

	get serviceId(): VideoService {
		return "peertube";
	}

	get isCacheSafe(): boolean {
		return false;
	}

	async initialize(): Promise<void> {
		this.allowedHosts = conf.get("info_extractor.peertube.instances");
	}

	canHandleURL(link: string): boolean {
		const url = new URL(link);
		return this.allowedHosts.includes(url.host) && PEERTUBE_WATCH_PATH_REGEX.test(url.pathname);
	}

	isCollectionURL(link: string): boolean {
		return false;
	}

	getVideoId(link: string): string {
		const url = new URL(link);
		return `${url.host}:${url.pathname.split("/").slice(-1)[0].trim()}`;
	}

	async fetchVideoInfo(videoId: string, properties?: (keyof VideoMetadata)[]): Promise<Video> {
		const { host, id } = parseInstanceVideoId(this.serviceId, videoId, this.allowedHosts);
		const result: AxiosResponse<PeertubeApiVideo> = await fetchPublicJson(
			"https://" + host + "/api/v1/videos/" + encodeURIComponent(id),
			this.api,
		);

		if (conf.get("info_extractor.peertube.emit_as_direct")) {
			return this.parseAsDirect(result.data, host);
		} else {
			return this.parseVideoAsPeertube(result.data, host, id);
		}
	}

	parseVideoAsPeertube(peertubeVideo: PeertubeApiVideo, host: string, id: string): Video {
		const video: Video = {
			service: this.serviceId,
			id: `${host}:${id}`,
			title: peertubeVideo.name,
			description: peertubeVideo.description,
			length: peertubeVideo.duration,
			thumbnail: `https://${host}${peertubeVideo.thumbnailPath}`,
		};

		return video;
	}

	parseAsDirect(peertubeVideo: PeertubeApiVideo, host: string): Video {
		const isSafeHttpUrl = (raw: string | undefined): raw is string => {
			if (!raw) {
				return false;
			}
			try {
				const parsed = new URL(raw);
				return parsed.protocol === "http:" || parsed.protocol === "https:";
			} catch {
				return false;
			}
		};
		const safeThumb =
			peertubeVideo.thumbnailPath && peertubeVideo.thumbnailPath.startsWith("/")
				? `https://${host}${peertubeVideo.thumbnailPath}`
				: undefined;
		const base = {
			title: peertubeVideo.name,
			description: peertubeVideo.description,
			length: peertubeVideo.duration,
			...(safeThumb ? { thumbnail: safeThumb } : {}),
		};

		if (peertubeVideo.streamingPlaylists && peertubeVideo.streamingPlaylists.length > 0) {
			const playlist = peertubeVideo.streamingPlaylists[0];
			if (isSafeHttpUrl(playlist.playlistUrl)) {
				const video: Video = {
					service: "hls",
					id: playlist.playlistUrl,
					...base,
					hls_url: playlist.playlistUrl,
				};

				return video;
			}
		}
		if (peertubeVideo.files && peertubeVideo.files.length > 0) {
			const file =
				peertubeVideo.files.find(f => f.resolution.id === 1080) ?? peertubeVideo.files[0];
			if (isSafeHttpUrl(file.fileUrl)) {
				const video: Video = {
					service: "direct",
					id: file.fileUrl,
					...base,
				};
				return video;
			}
		}
		throw new Error("Unable to extract video URL from Peertube video");
	}
}
