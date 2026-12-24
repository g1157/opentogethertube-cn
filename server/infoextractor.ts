import { mapConcurrent } from "./map-concurrent.js";
import { URL } from "node:url";
import _ from "lodash";
import GoogleDriveAdapter from "./services/googledrive.js";
import VimeoAdapter from "./services/vimeo.js";
import YouTubeAdapter from "./services/youtube.js";
import DirectVideoAdapter from "./services/direct.js";
import RedditAdapter from "./services/reddit.js";
import HlsVideoAdapter from "./services/hls.js";
import storage from "./storage.js";
import {
	UnsupportedMimeTypeException,
	OutOfQuotaException,
	UnsupportedServiceException,
	InvalidAddPreviewInputException,
	FeatureDisabledException,
	BadApiArgumentException,
} from "./exceptions.js";
import { MAX_PREVIEW_LINES } from "ott-common/constants.js";
import { getLogger } from "./logger.js";
import { redisClient } from "./redisclient.js";
import { isSupportedMimeType } from "./mime.js";
import type { Video, VideoId, VideoMetadata, VideoService } from "ott-common/models/video.js";
import type { AddPreviewFailure } from "ott-common/models/rest-api.js";
import type { ServiceAdapter } from "./serviceadapter.js";
import { OttException } from "ott-common/exceptions.js";
import { parseQueueImportInput } from "ott-common/queueexport.js";
import TubiAdapter from "./services/tubi.js";
import { Counter } from "prom-client";
import { conf, getRoomQueueLimits } from "./ott-config.js";
import PeertubeAdapter from "./services/peertube.js";
import PlutoAdapter from "./services/pluto.js";
import DashVideoAdapter from "./services/dash.js";
import InvidiousAdapter from "./services/invidious.js";
import OdyseeAdapter from "./services/odysee.js";
import BilibiliAdapter from "./services/bilibili.js";

const log = getLogger("infoextract");

const ADD_PREVIEW_SEARCH_MIN_LENGTH = conf.get("add_preview.search.min_query_length");

/**
 * Exported for the regression tests: which values survive a merge is the contract they pin.
 * Falsy is not the same as absent — `cors: false` and `length: 0` are real verdicts, while
 * `undefined`, `null` and `""` mean "the adapter did not report this".
 */
export function mergeVideo(a: Video, b: Video): Video {
	return Object.assign(
		a,
		_.pickBy(b, x => !!x || x === false || x === 0),
	);
}

const adapters: ServiceAdapter[] = [];

/**
 * How long one adapter may spend in `initialize()` before startup gives up on it.
 * Several adapters (invidious, peertube, odysee) fetch instance lists over the network, so a
 * hung request used to keep the entire server from ever becoming ready.
 */
const ADAPTER_INIT_TIMEOUT_MS = 15_000;

async function withInitTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(
			() => reject(new Error(`initialize() timed out after ${timeoutMs}ms`)),
			timeoutMs,
		);
		timer.unref?.();
	});
	try {
		await Promise.race([promise, timeout]);
	} finally {
		if (timer) {
			clearTimeout(timer);
		}
	}
}

/**
 * Exported for the regression tests: startup is fail-soft.
 *
 * One adapter that throws or hangs is logged and left registered instead of rejecting
 * `initExtractor()` — otherwise a single flaky third-party service crash-loops the whole site
 * instead of degrading that one service.
 */
export async function initializeAdapters(
	toInitialize: ServiceAdapter[],
	timeoutMs: number = ADAPTER_INIT_TIMEOUT_MS,
): Promise<void> {
	const results = await Promise.allSettled(
		toInitialize.map(adapter => withInitTimeout(adapter.initialize(), timeoutMs)),
	);
	results.forEach((result, index) => {
		if (result.status === "rejected") {
			const adapter = toInitialize[index];
			log.warn(
				`Adapter ${adapter.constructor.name} failed to initialize, continuing without it being ready: ${result.reason}`,
			);
		}
	});
}

export async function initExtractor() {
	const enabled = conf.get("info_extractor.services");
	log.info(`Enabled video services: ${enabled.join(", ")}`);

	if (enabled.includes("youtube")) {
		const apiKey = conf.get("info_extractor.youtube.api_key");
		if (!apiKey) {
			log.warn("YouTube API key is not set, disabling YouTube service");
		} else {
			adapters.push(new YouTubeAdapter(apiKey, redisClient));
		}
	}

	if (enabled.includes("vimeo")) {
		adapters.push(new VimeoAdapter());
	}
	if (enabled.includes("googledrive")) {
		const apiKey = conf.get("info_extractor.google_drive.api_key");
		if (!apiKey) {
			log.warn("Google Drive API key is not set, disabling Google Drive service");
		} else {
			adapters.push(new GoogleDriveAdapter(apiKey));
		}
	}
	if (enabled.includes("reddit")) {
		adapters.push(new RedditAdapter());
	}
	if (enabled.includes("tubi")) {
		adapters.push(new TubiAdapter());
	}
	if (enabled.includes("peertube")) {
		adapters.push(new PeertubeAdapter());
	}
	if (enabled.includes("direct")) {
		adapters.push(new DirectVideoAdapter());
	}
	if (enabled.includes("hls")) {
		adapters.push(new HlsVideoAdapter());
	}
	if (enabled.includes("dash")) {
		adapters.push(new DashVideoAdapter());
	}
	if (enabled.includes("pluto")) {
		adapters.push(new PlutoAdapter());
	}
	if (enabled.includes("invidious")) {
		adapters.push(new InvidiousAdapter());
	}
	if (enabled.includes("odysee")) {
		adapters.push(new OdyseeAdapter());
	}
	if (enabled.includes("bilibili")) {
		adapters.push(new BilibiliAdapter());
	}
	await initializeAdapters(adapters);
}

export default {
	isURL(str: string): boolean {
		try {
			return !!new URL(str).host;
		} catch {
			return false;
		}
	},

	/**
	 * Returns a cached video and an array with property names. The property names indicate which
	 * properties are still missing from the cache. On a cache miss, this function will return an empty
	 * video object.
	 */
	async getCachedVideo(
		service: VideoService,
		videoId: string,
	): Promise<[Video, (keyof VideoMetadata)[]]> {
		try {
			const result = await storage.getVideoInfo(service, videoId);
			const video = result;
			const missingInfo = storage.getVideoInfoFields(video.service).filter(p => !video[p]);

			if (video.mime && !isSupportedMimeType(video.mime)) {
				throw new UnsupportedMimeTypeException(video.mime);
			}

			return [video, missingInfo];
		} catch (e) {
			if (e instanceof Error) {
				log.error(`Failed to get video metadata: ${e.message} ${e.stack}`);
			} else {
				log.error(`Failed to get video metadata`);
			}
			throw e;
		}
	},

	/**
	 * Writes video info objects to the database.
	 */
	async updateCache(videos: Video[] | Video): Promise<void> {
		if (Array.isArray(videos)) {
			await storage.updateManyVideoInfo(videos);
		} else {
			await storage.updateVideoInfo(videos);
		}
	},

	async getCachedSearchResults(service: string, query: string): Promise<Video[]> {
		const value = await redisClient.get(`search:${service}:${query}`);
		try {
			return value ? JSON.parse(value) : [];
		} catch (e) {
			log.error(`Failed to parse cached search results: ${e.message}, deleting`);
			await redisClient.del(`search:${service}:${query}`);
			return [];
		}
	},

	async cacheSearchResults(service: string, query: string, results: Video[]): Promise<void> {
		await redisClient.setEx(
			`search:${service}:${query}`,
			60 * 60 * 24,
			JSON.stringify(results),
		);
	},

	/**
	 * Returns the adapter instance for a given service name.
	 */
	getServiceAdapter(service: string): ServiceAdapter {
		const adapter = adapters.find(adapter => adapter.serviceId === service);
		if (!adapter) {
			throw new OttException(`Unknown service: ${service}`);
		}
		return adapter;
	},

	/**
	 * Returns the adapter that can handle a given URL.
	 */
	getServiceAdapterForURL(url: string): ServiceAdapter {
		const adapter = adapters.find(adapter => adapter.canHandleURL(url));
		if (!adapter) {
			throw new UnsupportedServiceException(url);
		}
		return adapter;
	},

	/**
	 * Returns metadata for a single video. Uses cached info if possible and writes newly fetched info
	 * to the cache.
	 */
	async getVideoInfo(service: VideoService, videoId: string): Promise<Video> {
		counterMethodsInvoked.labels({ method: "getVideoInfo" }).inc();

		const adapter = this.getServiceAdapter(service);
		const [cachedVideo, missingInfo] = await this.getCachedVideo(service, videoId);

		if (missingInfo.length === 0) {
			return adapter.postProcessVideo(cachedVideo);
		} else {
			log.warn(
				`MISSING INFO for ${cachedVideo.service}:${
					cachedVideo.id
				}: ${missingInfo.toString()}`,
			);

			try {
				const fetchedVideo = await adapter.fetchVideoInfo(cachedVideo.id, missingInfo);
				if (fetchedVideo.service === cachedVideo.service) {
					const video = mergeVideo(cachedVideo, fetchedVideo);
					if (adapter.isCacheSafe) {
						void (async () => {
							try {
								await this.updateCache(video);
							} catch (err) {
								log.warn(
									`Failed to update video cache for ${video.service}:${video.id}: ${String(err)}`,
								);
							}
						})();
					}
					return video;
				} else {
					log.info("video services don't match, must be an alias");
					const video = fetchedVideo;
					const newadapter = this.getServiceAdapter(video.service);
					if (newadapter.isCacheSafe) {
						void (async () => {
							try {
								await this.updateCache(video);
							} catch (err) {
								log.warn(
									`Failed to update video cache for ${video.service}:${video.id}: ${String(err)}`,
								);
							}
						})();
					}
					return video;
				}
			} catch (e) {
				if (e instanceof OutOfQuotaException) {
					log.error("Failed to get video info: Out of quota");
					if (
						missingInfo.length < storage.getVideoInfoFields(cachedVideo.service).length
					) {
						log.warn(
							`Returning incomplete cached result for ${cachedVideo.service}:${cachedVideo.id}`,
						);
						return cachedVideo;
					} else {
						throw e;
					}
				} else {
					if (e instanceof Error) {
						log.error(
							`Failed to get video info for ${cachedVideo.service}:${cachedVideo.id}: ${e.message} ${e.stack}`,
						);
					} else {
						log.error(
							`Failed to get video info for ${cachedVideo.service}:${cachedVideo.id}`,
						);
					}
					throw e;
				}
			}
		}
	},

	async getManyVideoInfo(
		videoIds: VideoId[],
		onMissing?: (videoId: VideoId) => void,
		signal?: AbortSignal,
	): Promise<Video[]> {
		counterMethodsInvoked.labels({ method: "getManyVideoInfo" }).inc();

		const grouped = _.groupBy(videoIds, "service");
		const results = await Promise.all(
			Object.entries(grouped).map(async ([service, serviceVideos]) => {
				// Handle each service separately; cache misses must not inherit client metadata.
				const adapter = this.getServiceAdapter(service);
				const cachedVideos: Video[] = (
					adapter.isCacheSafe
						? await storage.getManyVideoInfo(
								serviceVideos.map(video => ({
									service: video.service,
									id: video.id,
								})),
							)
						: serviceVideos
				).map(video => ({ ...video }));
				const requests = cachedVideos
					.map(video => {
						const fields = storage.getVideoInfoFields(video.service);
						return {
							id: video.id,
							missingInfo: adapter.isCacheSafe
								? fields.filter(p => !video[p])
								: fields,
						};
					})
					.filter(request => !adapter.isCacheSafe || request.missingInfo.length > 0);

				if (requests.length === 0 && adapter.isCacheSafe) {
					return {
						service,
						videos: new Map<string, Video>(
							cachedVideos.map(video => [video.id, video]),
						),
						fetchedIds: new Set<string>(),
					};
				}

				const requestedIds = new Set(requests.map(request => request.id));
				const fetchedByRequest = new Map<string, Video>();
				const fetchedVideos = await adapter.fetchManyVideoInfo(
					requests,
					(id, video) => {
						fetchedByRequest.set(id, video);
					},
					signal,
				);
				const finalResults = new Map<string, Video>();
				const fetchedIds = new Set<string>();
				for (const video of cachedVideos) {
					const requestedId = video.id;
					// Specialized bulk adapters retain IDs; base adapters also report alias origins.
					const fetchedVideo =
						fetchedByRequest.get(requestedId) ??
						fetchedVideos.find(v => v.id === requestedId);
					if (fetchedVideo) {
						finalResults.set(requestedId, mergeVideo(video, fetchedVideo));
						fetchedIds.add(requestedId);
					} else if (!requestedIds.has(requestedId)) {
						// Only complete trusted cache hits can survive without an admitted fetch.
						finalResults.set(requestedId, video);
					}
				}
				return { service, videos: finalResults, fetchedIds };
			}),
		);

		const result: Video[] = [];
		const videosToCache: Video[] = [];
		for (const requested of videoIds) {
			const group = results.find(g => g.service === requested.service);
			const resolved = group?.videos.get(requested.id);
			if (!resolved) {
				onMissing?.(requested);
				continue;
			}
			result.push(resolved);
			if (!group?.fetchedIds.has(requested.id)) {
				continue;
			}
			const adapter = this.getServiceAdapter(resolved.service);
			if (!adapter.isCacheSafe) {
				continue;
			}
			// Never persist completely empty stubs returned by a failed or partial bulk fetch.
			if (
				storage
					.getVideoInfoFields(resolved.service)
					.some(
						field =>
							resolved[field] !== undefined &&
							resolved[field] !== null &&
							resolved[field] !== "",
					)
			) {
				videosToCache.push(resolved);
			}
		}
		if (videosToCache.length > 0) {
			void (async () => {
				try {
					await this.updateCache(videosToCache);
				} catch (err) {
					log.warn(`Failed to update batch video cache: ${String(err)}`);
				}
			})();
		}
		return result;
	},

	/**
	 * Turns a search query into a list of videos, regardless of whether it contains a link to a single
	 * video or a video collection, or search terms to run against an API. If query is a URL, a service
	 * adapter will automatically be selected to handle it. If it is not a URL, searchService will be
	 * used to perform a search.
	 * @param query The query string (URL or search terms)
	 * @param searchService The service to use for search queries
	 * @param forceAdapter Optional service ID to force a specific adapter to handle the URL
	 */
	async resolveVideoQuery(
		query: string,
		searchService: string,
		forceAdapter?: string,
		signal?: AbortSignal,
	): Promise<AddPreview> {
		counterAddPreviewsRequested.inc();
		counterMethodsInvoked.labels({ method: "resolveVideoQuery" }).inc();
		try {
			const result = await this.resolveVideoQueryImpl(
				query,
				searchService,
				forceAdapter,
				signal,
			);
			counterAddPreviewsCompleted.labels({ result: "success" }).inc();
			return result;
		} catch (e: unknown) {
			if (e instanceof Error) {
				counterAddPreviewsCompleted.labels({ result: "failure", error: e.name }).inc();
			}
			throw e;
		}
	},

	async resolveVideoQueryImpl(
		query: string,
		searchService: string,
		forceAdapter?: string,
		signal?: AbortSignal,
	): Promise<AddPreview> {
		let results: Video[] = [];
		let cacheDuration = 60 * 60;

		const parsedImport = parseQueueImportInput(query);
		if (query.includes("\n") && parsedImport.urls.length > 0) {
			const maxPreviewLinks = Math.min(
				MAX_PREVIEW_LINES,
				getRoomQueueLimits().maxQueueImportLines,
			);
			if (parsedImport.urls.length > maxPreviewLinks) {
				throw new BadApiArgumentException(
					"input",
					`At most ${maxPreviewLinks} links can be resolved at once`,
				);
			}

			const failures: AddPreviewFailure[] = parsedImport.invalid.map(entry => ({
				line: entry.line,
				error: {
					name: "InvalidVideoIdException",
					message: "Invalid video URL",
				},
			}));
			const lineByKey = new Map<string, number>();
			const videoIds: VideoId[] = [];
			const entries = await mapConcurrent(
				parsedImport.urls,
				2,
				async entry => {
					try {
						const adapter = forceAdapter
							? this.getServiceAdapter(forceAdapter)
							: this.getServiceAdapterForURL(entry.value);
						if (!adapter) {
							throw new UnsupportedServiceException(entry.value);
						}
						// Short links (b23.tv) carry no id; the adapter has to follow them first.
						const canonical = await adapter.resolveShortLink(entry.value);
						const videoId: VideoId = {
							service: adapter.serviceId,
							id: adapter.getVideoId(canonical),
						};
						return { line: entry.line, videoId };
					} catch (error) {
						return { line: entry.line, error: addPreviewFailureFromError(error) };
					}
				},
				signal,
			);
			for (const entry of entries) {
				if (!entry.videoId) {
					failures.push({ line: entry.line, error: entry.error });
					continue;
				}
				const key = entry.videoId.service + ":" + entry.videoId.id;
				if (!lineByKey.has(key)) {
					lineByKey.set(key, entry.line);
					videoIds.push(entry.videoId);
				}
			}

			if (videoIds.length > 0) {
				try {
					results = await this.getManyVideoInfo(
						videoIds,
						missing => {
							const line = lineByKey.get(`${missing.service}:${missing.id}`);
							if (line !== undefined) {
								failures.push({
									line,
									error: {
										name: "VideoNotFoundException",
										message: "Video metadata could not be loaded",
									},
								});
							}
						},
						signal,
					);
				} catch (error) {
					signal?.throwIfAborted();
					log.error(
						`Failed to get video info for add preview batch: ${
							error instanceof Error ? error.message : error
						}`,
					);
					const errorInfo = addPreviewFailureFromError(error);
					for (const line of lineByKey.values()) {
						if (!failures.some(failure => failure.line === line)) {
							failures.push({ line, error: errorInfo });
						}
					}
					results = [];
				}
			}
			if (results.length < videoIds.length || failures.length > 0) {
				cacheDuration = 0;
			}
			failures.sort((a, b) => a.line - b.line);
			return new AddPreview(results, cacheDuration, failures);
		} else if (!query.includes("\n") && this.isURL(query)) {
			const adapter = forceAdapter
				? this.getServiceAdapter(forceAdapter)
				: this.getServiceAdapterForURL(query);

			if (!adapter) {
				throw new UnsupportedServiceException(query);
			}

			if (adapter.isCacheSafe) {
				cacheDuration = 60 * 60 * 24 * 7;
			}

			if (!adapter.isCollectionURL(query)) {
				const canonical = await adapter.resolveShortLink(query);
				const videos = [
					await this.getVideoInfo(adapter.serviceId, adapter.getVideoId(canonical)),
				];
				return new AddPreview(videos, cacheDuration);
			}

			const fetchResults = await adapter.resolveURL(query);
			const resolvedResults: VideoId[] = [];
			if (Array.isArray(fetchResults)) {
				for (const video of fetchResults) {
					if ("url" in video) {
						try {
							const adapter = this.getServiceAdapterForURL(video.url);
							if (!adapter) {
								continue;
							}
							if (adapter.isCollectionURL(video.url)) {
								continue;
							}
							const canonical = await adapter.resolveShortLink(video.url);
							resolvedResults.push({
								service: adapter.serviceId,
								id: adapter.getVideoId(canonical),
							});
						} catch (e) {
							log.warn(`Failed to resolve video URL ${video.url}: ${e.message}`);
						}
					} else {
						resolvedResults.push(video);
					}
				}
				const completeResults = await this.getManyVideoInfo(resolvedResults);
				if (completeResults.length < resolvedResults.length) {
					cacheDuration = 0;
				}
				return new AddPreview(completeResults, cacheDuration);
			} else {
				const videos = fetchResults.videos;
				const completeVideos = await this.getManyVideoInfo(videos);
				if (completeVideos.length < videos.length) {
					cacheDuration = 0;
				}
				const completeResults: BulkVideoResult = {
					videos: completeVideos,
					highlighted: fetchResults.highlighted
						? await this.getVideoInfo(
								fetchResults.highlighted.service,
								fetchResults.highlighted.id,
							)
						: undefined,
				};
				return new AddPreview(completeResults, cacheDuration);
			}
		} else {
			if (query.length < ADD_PREVIEW_SEARCH_MIN_LENGTH) {
				throw new InvalidAddPreviewInputException(ADD_PREVIEW_SEARCH_MIN_LENGTH);
			}

			const searchResults = await this.searchVideos(searchService, query);
			results.push(...searchResults);

			cacheDuration = 60 * 60 * 24 * 7;
		}
		return new AddPreview(results, cacheDuration);
	},

	/**
	 * Whether keyword search is genuinely usable on this server: both enabled in config
	 * and backed by a registered search adapter (e.g. YouTube with an API key).
	 */
	isSearchAvailable(service = "youtube"): boolean {
		return (
			Boolean(conf.get("add_preview.search.enabled")) &&
			adapters.some(adapter => adapter.serviceId === service)
		);
	},

	/**
	 * Performs a search on a given video service.
	 */
	async searchVideos(service: string, query: string): Promise<Video[]> {
		if (!conf.get("add_preview.search.enabled")) {
			throw new FeatureDisabledException("Searching has been disabled by an administrator.");
		}

		const cachedResults = await this.getCachedSearchResults(service, query);
		if (cachedResults.length > 0) {
			log.info("Using cached results for search");
			const completeResults = await this.getManyVideoInfo(cachedResults);
			counterMediaSearches.labels({ cached: "cached" }).inc();
			return completeResults;
		}

		let adapter: ServiceAdapter;
		try {
			adapter = this.getServiceAdapter(service);
		} catch {
			throw new FeatureDisabledException("Searching is not available on this server.");
		}
		const searchResults = await adapter.searchVideos(query);
		const completeResults = await this.getManyVideoInfo(searchResults);
		if (completeResults.length === searchResults.length) {
			this.cacheSearchResults(service, query, searchResults);
		}
		counterMediaSearches.labels({ cached: "uncached" }).inc();
		return completeResults;
	},
};

/**
 * A completed add preview.
 */
export class AddPreview {
	videos: Video[];
	/** The number of seconds to allow downstream caches to cache the response. Affects caching HTTP headers. */
	cacheDuration: number;
	highlighted?: Video;
	failures: AddPreviewFailure[];

	constructor(
		videos: Video[] | BulkVideoResult,
		cacheDuration: number,
		failures: AddPreviewFailure[] = [],
	) {
		if (Array.isArray(videos)) {
			this.videos = videos;
		} else {
			this.videos = videos.videos;
			this.highlighted = videos.highlighted;
		}
		this.failures = failures;
		this.cacheDuration = failures.length > 0 ? 0 : cacheDuration;
	}
}

function addPreviewFailureFromError(error: unknown): AddPreviewFailure["error"] {
	if (error instanceof Error) {
		return { name: error.name || "Unknown", message: error.message };
	}
	if (error && typeof error === "object") {
		const candidate = error as { name?: unknown; message?: unknown };
		return {
			name: typeof candidate.name === "string" && candidate.name ? candidate.name : "Unknown",
			message: typeof candidate.message === "string" ? candidate.message : String(error),
		};
	}
	return { name: "Unknown", message: String(error) };
}

export interface BulkVideoResult {
	videos: Video[];
	highlighted?: Video;
}

const counterAddPreviewsRequested = new Counter({
	name: "ott_infoextractor_add_previews_requested",
	help: "The number of add previews that have been requested",
});

const counterAddPreviewsCompleted = new Counter({
	name: "ott_infoextractor_add_previews_completed_total",
	help: "The number of add previews that have been completed",
	labelNames: ["result", "error"],
});

const counterMethodsInvoked = new Counter({
	name: "ott_infoextractor_methods_invoked_total",
	help: "The number of times different info extractor methods were called.",
	labelNames: ["method"],
});

const counterMediaSearches = new Counter({
	name: "ott_infoextractor_search",
	help: "The number of media searches that the info extractor has performed.",
	labelNames: ["cached"],
});
