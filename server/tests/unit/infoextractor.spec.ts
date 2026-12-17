import {
	describe,
	it,
	expect,
	beforeAll,
	beforeEach,
	afterAll,
	afterEach,
	vi,
	type MockInstance,
} from "vitest";
import InfoExtractor, { initExtractor, initializeAdapters } from "../../infoextractor.js";
import storage from "../../storage.js";
import { getMimeType } from "../../mime.js";
import YouTubeAdapter from "../../services/youtube.js";
import {
	UnsupportedMimeTypeException,
	OutOfQuotaException,
	FeatureDisabledException,
} from "../../exceptions.js";
import { ServiceAdapter } from "../../serviceadapter.js";
import { buildClients, redisClient } from "../../redisclient.js";
import _ from "lodash";
import { loadModels } from "../../models/index.js";
import { loadConfigFile, conf } from "../../ott-config.js";
import type { Video, VideoMetadata, VideoService } from "ott-common/models/video.js";

class TestAdapter extends ServiceAdapter {
	get serviceId(): VideoService {
		return "fakeservice" as VideoService;
	}
}

describe("InfoExtractor", () => {
	beforeAll(async () => {
		loadConfigFile();
		conf.set("info_extractor.youtube.api_key", "fake");
		loadModels();
		await buildClients();
		await initExtractor();
	});

	describe("isURL", () => {
		const validUrls = [
			"https://example.com",
			"https://example.com/",
			"https://youtube.com",
			"http://vimeo.com/98239832",
			"http://youtu.be/98239832",
			"http://example.com/video.mp4",
			"ott://video/youtube/1",
		];

		it.each(validUrls)("Should be valid URL: %s", link => {
			expect(InfoExtractor.isURL(link)).toBe(true);
		});
	});

	describe("getServiceAdapter", () => {
		it("should get the correct adapter", () => {
			expect(InfoExtractor.getServiceAdapter("youtube")).toBeInstanceOf(YouTubeAdapter);
		});
	});

	describe("getServiceAdapterForURL", () => {
		const cases: [string, unknown][] = [
			["https://youtube.com/watch?v=3kw2_89ym31W", YouTubeAdapter],
			["https://www.youtube.com/watch?v=3kw2_89ym31W", YouTubeAdapter],
			["https://youtube.com/watch?v=3kw2_89ym31W", YouTubeAdapter],
		];

		it.each(cases)("should get the correct adapter: %s", (link, adapterType) => {
			expect(InfoExtractor.getServiceAdapterForURL(link)).toBeInstanceOf(adapterType);
		});
	});

	describe("getMimeType", () => {
		it("should get the correct mime type, or return undefined", () => {
			expect(getMimeType("mp4")).toBe("video/mp4");
			expect(getMimeType("invalid")).toBeUndefined();
		});
	});

	describe("searchVideos", () => {
		const vid: Video = {
			service: "direct",
			id: "asdf1234",
			title: "asdf",
			description: "desc",
			length: 10,
		};

		it("should use cached search results", async () => {
			await redisClient.set("search:fakeservice:asdf", JSON.stringify([vid]));
			const adapter = new TestAdapter();
			const getAdapterSpy = vi
				.spyOn(InfoExtractor, "getServiceAdapter")
				.mockReturnValue(adapter);
			const getCacheSpy = vi
				.spyOn(InfoExtractor, "getCachedSearchResults")
				.mockResolvedValue([vid]);
			const getManyVideoInfoSpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockResolvedValue([vid]);
			const results = await InfoExtractor.searchVideos(adapter.serviceId, "asdf");
			expect(getAdapterSpy).toBeCalledTimes(0);
			expect(getCacheSpy).toBeCalledTimes(1);
			expect(getManyVideoInfoSpy).toBeCalledTimes(1);
			expect(results).toEqual([vid]);

			getManyVideoInfoSpy.mockRestore();
			getCacheSpy.mockRestore();
			getAdapterSpy.mockRestore();

			await redisClient.del("search:fakeservice:asdf");
		});

		it("should cache fresh search results", async () => {
			const adapter = new TestAdapter();
			const getAdapterSpy = vi
				.spyOn(InfoExtractor, "getServiceAdapter")
				.mockReturnValue(adapter);
			const getCacheSpy = vi
				.spyOn(InfoExtractor, "getCachedSearchResults")
				.mockResolvedValue([]);
			const searchSpy = vi.spyOn(adapter, "searchVideos").mockResolvedValue([
				{
					service: "direct",
					id: "asdf1234",
				},
			]);
			const getManyVideoInfoSpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockResolvedValue([vid]);

			const results = await InfoExtractor.searchVideos(adapter.serviceId, "asdf");

			expect(results).toEqual([vid]);

			// expect(getAdapterSpy).toBeCalledTimes(1);
			expect(getManyVideoInfoSpy).toBeCalledTimes(1);
			expect(searchSpy).toBeCalledTimes(1);
			expect(
				(await redisClient.get(`search:${adapter.serviceId}:asdf`))!.length,
			).toBeGreaterThan(0);

			getManyVideoInfoSpy.mockRestore();
			searchSpy.mockRestore();
			getCacheSpy.mockRestore();
			getAdapterSpy.mockRestore();

			await redisClient.del("search:fakeservice:asdf");
		});

		it("should report search unavailable and throw FeatureDisabledException when adapter is missing", async () => {
			expect(InfoExtractor.isSearchAvailable("nonexistent-service")).toBe(false);
			await expect(
				InfoExtractor.searchVideos("nonexistent-service", "some query"),
			).rejects.toThrow(FeatureDisabledException);
		});
	});

	describe("getVideoInfo", () => {
		let getAdapter: MockInstance<(service: string) => ServiceAdapter>;
		let getCachedVideo: MockInstance<
			(service: VideoService, id: string) => Promise<[Video, (keyof VideoMetadata)[]]>
		>;
		let updateCache: MockInstance<(videos: Video[] | Video) => Promise<void>>;
		let adapterFetchVideoInfo: MockInstance;
		beforeAll(() => {
			const adapter = new TestAdapter();
			getAdapter = vi.spyOn(InfoExtractor, "getServiceAdapter").mockReturnValue(adapter);
			getCachedVideo = vi
				.spyOn(InfoExtractor, "getCachedVideo")
				.mockImplementation((service, id) => {
					return Promise.resolve([
						{
							service,
							id,
						},
						["title", "description", "length", "thumbnail"],
					]);
				});
			updateCache = vi.spyOn(InfoExtractor, "updateCache").mockResolvedValue();
			adapterFetchVideoInfo = vi.spyOn(adapter, "fetchVideoInfo");
		});
		afterEach(() => {
			updateCache.mockClear();
			getCachedVideo.mockReset();
			adapterFetchVideoInfo.mockReset();
		});
		afterAll(() => {
			getAdapter.mockRestore();
			getCachedVideo.mockRestore();
			updateCache.mockRestore();
			adapterFetchVideoInfo.mockRestore();
		});

		const vid: Video = {
			service: "direct",
			id: "asdf",
			title: "title",
			description: "desc",
			length: 10,
			thumbnail: "https://example.com/asdf",
		};
		delete vid.mime;

		it("should get video info from adapter", async () => {
			getCachedVideo.mockResolvedValue([
				_.pick(vid, "service", "id"),
				// eslint-disable-next-line array-bracket-newline
				["title", "description", "length", "thumbnail"],
			]);
			adapterFetchVideoInfo.mockResolvedValue(vid);
			expect(await InfoExtractor.getVideoInfo("youtube", "asdf")).toEqual(vid);
			expect(adapterFetchVideoInfo).toBeCalledTimes(1);
			expect(getCachedVideo).toBeCalledTimes(1);
		});

		it("should update the video in the cache", async () => {
			getCachedVideo.mockResolvedValue([
				_.pick(vid, "service", "id"),
				// eslint-disable-next-line array-bracket-newline
				["title", "description", "length", "thumbnail"],
			]);
			adapterFetchVideoInfo.mockResolvedValue(vid);
			await InfoExtractor.getVideoInfo("youtube", "asdf");
			expect(updateCache).toBeCalledTimes(1);
			expect(updateCache).toBeCalledWith(vid);
		});

		it("should get video from the cache", async () => {
			getCachedVideo.mockResolvedValue([
				vid,
				// eslint-disable-next-line array-bracket-newline
				[],
			]);
			adapterFetchVideoInfo.mockResolvedValue(vid);
			expect(await InfoExtractor.getVideoInfo("youtube", "asdf")).toEqual(vid);
			expect(adapterFetchVideoInfo).toBeCalledTimes(0);
			expect(getCachedVideo).toBeCalledTimes(1);
		});

		it("should return what's available in the cache if out of quota", async () => {
			getCachedVideo.mockResolvedValue([
				_.pick(vid, "service", "id", "length"),
				// eslint-disable-next-line array-bracket-newline
				["title", "description", "thumbnail"],
			]);
			adapterFetchVideoInfo.mockRejectedValue(new OutOfQuotaException("fake"));
			expect(await InfoExtractor.getVideoInfo("youtube", "asdf")).toEqual(
				_.pick(vid, "service", "id", "length"),
			);
			expect(adapterFetchVideoInfo).toBeCalledTimes(1);
		});

		it("should fail with OutOfQuotaException if the video is not in the cache and out of quota", async () => {
			getCachedVideo.mockResolvedValue([
				_.pick(vid, "service", "id"),
				// eslint-disable-next-line array-bracket-newline
				["title", "description", "thumbnail", "length", "mime"],
			]);
			adapterFetchVideoInfo.mockRejectedValue(new OutOfQuotaException("fake"));
			await expect(InfoExtractor.getVideoInfo("youtube", "asdf")).rejects.toThrowError(
				OutOfQuotaException,
			);
			expect(adapterFetchVideoInfo).toBeCalledTimes(1);
		});

		it("should fail with other errors", async () => {
			getCachedVideo.mockResolvedValue([
				_.pick(vid, "service", "id", "length"),
				// eslint-disable-next-line array-bracket-newline
				["title", "description", "thumbnail"],
			]);
			adapterFetchVideoInfo.mockRejectedValue(new Error("fake"));
			await expect(InfoExtractor.getVideoInfo("youtube", "asdf")).rejects.toThrow(
				new Error("fake"),
			);
			expect(adapterFetchVideoInfo).toBeCalledTimes(1);
		});
	});

	describe("getManyVideoInfo", () => {
		let getAdapter: MockInstance<(service: string) => ServiceAdapter>;
		let getCachedVideo: MockInstance<
			(service: VideoService, id: string) => Promise<[Video, (keyof VideoMetadata)[]]>
		>;
		let updateCache: MockInstance<(videos: Video[] | Video) => Promise<void>>;
		let adapterFetchManyVideoInfo: MockInstance;
		let storageGetManyVideoInfo: MockInstance;
		beforeAll(() => {
			const adapter = new TestAdapter();
			getAdapter = vi.spyOn(InfoExtractor, "getServiceAdapter").mockReturnValue(adapter);
			getCachedVideo = vi
				.spyOn(InfoExtractor, "getCachedVideo")
				.mockImplementation((service, id) => {
					return Promise.resolve([
						{
							service,
							id,
						},
						["title", "description", "length", "thumbnail"],
					]);
				});
			updateCache = vi.spyOn(InfoExtractor, "updateCache").mockResolvedValue();
			adapterFetchManyVideoInfo = vi.spyOn(adapter, "fetchManyVideoInfo");
			storageGetManyVideoInfo = vi.spyOn(storage, "getManyVideoInfo");
		});
		afterEach(() => {
			updateCache.mockClear();
			getCachedVideo.mockReset();
			adapterFetchManyVideoInfo.mockReset();
			storageGetManyVideoInfo.mockReset();
		});
		afterAll(() => {
			getAdapter.mockRestore();
			getCachedVideo.mockRestore();
			updateCache.mockRestore();
			storageGetManyVideoInfo.mockRestore();
		});

		const vids: Video[] = [
			{
				service: "direct",
				id: "asdf",
				title: "title",
				description: "desc",
				length: 10,
				thumbnail: "https://example.com/asdf",
				mime: "asdf",
			},
			{
				service: "direct",
				id: "jklp",
				title: "title",
				description: "desc",
				length: 10,
				thumbnail: "https://example.com/asdf",
				mime: "asdf",
			},
		];

		it("should get videos from cache without fetching from adapter", async () => {
			storageGetManyVideoInfo.mockResolvedValue(vids);
			expect(
				await InfoExtractor.getManyVideoInfo(vids.map(vid => _.pick(vid, "service", "id"))),
			).toEqual(vids);
			expect(adapterFetchManyVideoInfo).not.toBeCalled();
		});

		it("should get videos fetching from adapter", async () => {
			storageGetManyVideoInfo.mockResolvedValue(
				vids.map(vid => _.pick(vid, "service", "id")),
			);
			adapterFetchManyVideoInfo.mockResolvedValue(vids);
			updateCache.mockResolvedValue();
			expect(
				await InfoExtractor.getManyVideoInfo(vids.map(vid => _.pick(vid, "service", "id"))),
			).toEqual(vids);
			expect(adapterFetchManyVideoInfo).toBeCalledTimes(1);
			expect(updateCache).toBeCalledTimes(1);
		});

		it("should get some videos from cache, and the rest fetching from adapter", async () => {
			storageGetManyVideoInfo.mockResolvedValue([vids[0], _.pick(vids[1], "service", "id")]);
			adapterFetchManyVideoInfo.mockResolvedValue(vids);
			updateCache.mockResolvedValue();
			expect(
				await InfoExtractor.getManyVideoInfo(vids.map(vid => _.pick(vid, "service", "id"))),
			).toEqual(vids);
			expect(adapterFetchManyVideoInfo).toBeCalledTimes(1);
			expect(updateCache).toBeCalledTimes(1);
		});

		it("should skip writing untouched cache hits or empty stubs back to the cache", async () => {
			storageGetManyVideoInfo.mockResolvedValue(vids);
			await InfoExtractor.getManyVideoInfo(vids.map(vid => _.pick(vid, "service", "id")));
			expect(updateCache).not.toBeCalled();

			storageGetManyVideoInfo.mockResolvedValue([_.pick(vids[0], "service", "id")]);
			adapterFetchManyVideoInfo.mockResolvedValue([_.pick(vids[0], "service", "id")]);
			await InfoExtractor.getManyVideoInfo([_.pick(vids[0], "service", "id")]);
			expect(updateCache).not.toBeCalled();
		});

		it("should not cache incomplete search results in redis", async () => {
			const adapter = new TestAdapter();
			const getAdapterSpy = vi
				.spyOn(InfoExtractor, "getServiceAdapter")
				.mockReturnValue(adapter);
			const getCacheSpy = vi
				.spyOn(InfoExtractor, "getCachedSearchResults")
				.mockResolvedValue([]);
			const searchSpy = vi.spyOn(adapter, "searchVideos").mockResolvedValue([
				{ service: "direct", id: "item-1" },
				{ service: "direct", id: "item-2" },
			]);
			const getManySpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockResolvedValue([vids[0]]);
			const cacheSearchSpy = vi
				.spyOn(InfoExtractor, "cacheSearchResults")
				.mockResolvedValue();

			const results = await InfoExtractor.searchVideos(adapter.serviceId, "partial-query");
			expect(results).toEqual([vids[0]]);
			expect(cacheSearchSpy).not.toHaveBeenCalled();

			cacheSearchSpy.mockRestore();
			getManySpy.mockRestore();
			searchSpy.mockRestore();
			getCacheSpy.mockRestore();
			getAdapterSpy.mockRestore();
		});
	});

	describe("resolveVideoQueryImpl multi-line import", () => {
		it("deduplicates links, skips blanks, and reports invalid and missing lines with original numbers", async () => {
			const video: Video = {
				service: "direct",
				id: "https://example.com/a.mp4",
				title: "A",
				mime: "video/mp4",
			};
			const getManySpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockImplementation(async (videoIds, onMissing) => {
					const found: Video[] = [];
					for (const videoId of videoIds) {
						if (videoId.id === video.id) {
							found.push(video);
						} else {
							onMissing?.(videoId);
						}
					}
					return found;
				});

			const result = await InfoExtractor.resolveVideoQueryImpl(
				[
					"https://example.com/a.mp4",
					"",
					"not a url",
					"https://example.com/a.mp4",
					"https://example.com/missing.mp4",
				].join("\r\n"),
				"youtube",
			);

			expect(getManySpy).toHaveBeenCalledWith(
				[
					{ service: "direct", id: "https://example.com/a.mp4" },
					{ service: "direct", id: "https://example.com/missing.mp4" },
				],
				expect.any(Function),
				undefined,
			);
			expect(result.videos).toEqual([video]);
			expect(result.failures).toEqual([
				{
					line: 3,
					error: { name: "InvalidVideoIdException", message: "Invalid video URL" },
				},
				{
					line: 5,
					error: {
						name: "VideoNotFoundException",
						message: "Video metadata could not be loaded",
					},
				},
			]);
			expect(result.cacheDuration).toBe(0);
			getManySpy.mockRestore();
		});

		it("reports an unsupported line without dropping the valid lines around it", async () => {
			const video: Video = {
				service: "direct",
				id: "https://example.com/a.mp4",
				title: "A",
				mime: "video/mp4",
			};
			const getManySpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockResolvedValue([video]);

			const result = await InfoExtractor.resolveVideoQueryImpl(
				["https://unsupported.invalid/foo", "https://example.com/a.mp4"].join("\n"),
				"youtube",
			);

			expect(result.videos).toEqual([video]);
			expect(result.failures).toHaveLength(1);
			expect(result.failures[0].line).toBe(1);
			expect(result.failures[0].error.name).toBe("UnsupportedServiceException");
			getManySpy.mockRestore();
		});

		it("turns a batch metadata failure into per-line failures", async () => {
			const getManySpy = vi
				.spyOn(InfoExtractor, "getManyVideoInfo")
				.mockRejectedValue(new OutOfQuotaException("direct"));

			const result = await InfoExtractor.resolveVideoQueryImpl(
				["https://example.com/a.mp4", "https://example.com/b.mp4"].join("\n"),
				"youtube",
			);

			expect(result.videos).toEqual([]);
			expect(result.failures.map(failure => failure.line)).toEqual([1, 2]);
			expect(
				result.failures.every(failure => failure.error.name === "OutOfQuotaException"),
			).toBe(true);
			expect(result.cacheDuration).toBe(0);
			getManySpy.mockRestore();
		});
	});
});

describe("InfoExtractor: Cache", () => {
	describe("getCachedVideo", () => {
		it("should get video from cache", async () => {
			let getVideoInfoSpy = vi.spyOn(storage, "getVideoInfo").mockResolvedValue({
				service: "youtube",
				id: "94L1GMA2wjk4",
				title: "example",
			});
			expect(await InfoExtractor.getCachedVideo("youtube", "94L1GMA2wjk4")).toEqual([
				{
					service: "youtube",
					id: "94L1GMA2wjk4",
					title: "example",
				},
				["description", "thumbnail", "length"],
			]);
			expect(storage.getVideoInfo).toBeCalledTimes(1);
			getVideoInfoSpy.mockReset();

			getVideoInfoSpy = vi.spyOn(storage, "getVideoInfo").mockResolvedValue({
				service: "direct",
				id: "https://example.com/asdf.mp4",
				title: "asdf.mp4",
			});
			expect(
				await InfoExtractor.getCachedVideo("direct", "https://example.com/asdf.mp4"),
			).toEqual([
				{
					service: "direct",
					id: "https://example.com/asdf.mp4",
					title: "asdf.mp4",
				},
				["description", "thumbnail", "length", "mime"],
			]);
			expect(storage.getVideoInfo).toBeCalledTimes(1);
			getVideoInfoSpy.mockReset();

			vi.spyOn(storage, "getVideoInfo").mockResolvedValue({
				service: "direct",
				id: "https://example.com/asdf.mp4",
				title: "asdf.mp4",
				mime: "video/mp4",
			});
			expect(
				await InfoExtractor.getCachedVideo("direct", "https://example.com/asdf.mp4"),
			).toEqual([
				{
					service: "direct",
					id: "https://example.com/asdf.mp4",
					title: "asdf.mp4",
					mime: "video/mp4",
				},
				["description", "thumbnail", "length"],
			]);
			expect(storage.getVideoInfo).toBeCalledTimes(1);
			getVideoInfoSpy.mockReset();

			vi.spyOn(storage, "getVideoInfo").mockResolvedValue({
				service: "direct",
				id: "https://example.com/asdf",
				title: "asdf",
				mime: "invalid",
			});
			await expect(
				InfoExtractor.getCachedVideo("direct", "https://example.com/asdf"),
			).rejects.toThrow(UnsupportedMimeTypeException);
			expect(storage.getVideoInfo).toBeCalledTimes(1);
			getVideoInfoSpy.mockReset();
		});
	});

	describe("updateCache", () => {
		let updateVideoInfoSpy;
		let updateManyVideoInfoSpy;
		beforeEach(() => {
			updateVideoInfoSpy = vi.spyOn(storage, "updateVideoInfo").mockResolvedValue(true);
			updateManyVideoInfoSpy = vi
				.spyOn(storage, "updateManyVideoInfo")
				.mockResolvedValue(true);
		});

		afterAll(() => {
			updateVideoInfoSpy.mockRestore();
			updateManyVideoInfoSpy.mockRestore();
		});

		it("should call the correct method to update the cache", () => {
			InfoExtractor.updateCache({} as Video);
			expect(storage.updateVideoInfo).toBeCalledTimes(1);
			expect(storage.updateManyVideoInfo).not.toBeCalled();

			updateVideoInfoSpy.mockClear();
			updateManyVideoInfoSpy.mockClear();

			InfoExtractor.updateCache([{}] as Video[]);
			expect(storage.updateVideoInfo).not.toBeCalled();
			expect(storage.updateManyVideoInfo).toBeCalledTimes(1);

			updateVideoInfoSpy.mockClear();
			updateManyVideoInfoSpy.mockClear();
		});
	});
});

describe("initializeAdapters", () => {
	class RecordingAdapter extends ServiceAdapter {
		initialized = false;

		async initialize(): Promise<void> {
			this.initialized = true;
		}
	}

	class ThrowingAdapter extends ServiceAdapter {
		async initialize(): Promise<void> {
			throw new Error("boom");
		}
	}

	class HangingAdapter extends ServiceAdapter {
		initialize(): Promise<void> {
			return new Promise<void>(() => {
				/* never resolves, like a request that hangs forever */
			});
		}
	}

	it("keeps going when one adapter throws", async () => {
		const healthy = new RecordingAdapter();
		await expect(
			initializeAdapters([new ThrowingAdapter(), healthy], 50),
		).resolves.toBeUndefined();
		expect(healthy.initialized).toBe(true);
	});

	it("times a hanging adapter out instead of blocking startup", async () => {
		const started = Date.now();
		await expect(initializeAdapters([new HangingAdapter()], 25)).resolves.toBeUndefined();
		expect(Date.now() - started).toBeLessThan(2000);
	});
});
