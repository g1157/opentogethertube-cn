import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DirectPlayer from "@/components/players/DirectPlayer.vue";
import NativeVideoShell from "@/components/players/NativeVideoShell.vue";
import { mountComponent } from "./component-test-utils";

describe("native player surface lifecycle", () => {
	let page: ReturnType<typeof mountComponent> | undefined;
	let loadSpy: ReturnType<typeof vi.spyOn>;
	let readyState: number;

	beforeEach(() => {
		readyState = 0;
		loadSpy = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
		vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(
			() => readyState,
		);
		vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(true);
		vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(600);
		vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(0);
		vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(0);
	});

	afterEach(() => {
		page?.wrapper.unmount();
		page = undefined;
		vi.restoreAllMocks();
	});

	it("mutes and unloads the media element when a direct player unmounts", async () => {
		page = mountComponent(DirectPlayer, {
			props: {
				service: "direct",
				videoUrl: "https://media.test/a.mp4",
				videoMime: "video/mp4",
			},
		});
		await flushPromises();
		const video = page.wrapper.find("video").element as HTMLVideoElement;
		const pauseSpy = vi.spyOn(video, "pause");
		video.muted = false;
		loadSpy.mockClear();

		page.wrapper.unmount();
		page = undefined;

		expect(video.muted).toBe(true);
		expect(pauseSpy).toHaveBeenCalled();
		expect(video.hasAttribute("src")).toBe(false);
		expect(loadSpy).toHaveBeenCalled();
	});

	it("tears down the element when the shell unmounts without its player", () => {
		page = mountComponent(NativeVideoShell, {
			props: {
				playerClass: "direct",
				videoUrl: "https://media.test/a.mp4",
			},
		});
		const video = page.wrapper.find("video").element as HTMLVideoElement;
		const pauseSpy = vi.spyOn(video, "pause");
		video.muted = false;
		loadSpy.mockClear();

		page.wrapper.unmount();
		page = undefined;

		expect(video.muted).toBe(true);
		expect(pauseSpy).toHaveBeenCalled();
		expect(video.hasAttribute("src")).toBe(false);
		expect(loadSpy).toHaveBeenCalled();
	});

	it("keeps only the first enabled audio track", async () => {
		page = mountComponent(DirectPlayer, {
			props: {
				service: "direct",
				videoUrl: "https://media.test/a.mp4",
				videoMime: "video/mp4",
			},
		});
		await flushPromises();
		const video = page.wrapper.find("video").element as HTMLVideoElement;
		const tracks = [{ enabled: true }, { enabled: true }, { enabled: false }];
		Object.defineProperty(video, "audioTracks", {
			configurable: true,
			value: {
				length: tracks.length,
				0: tracks[0],
				1: tracks[1],
				2: tracks[2],
			},
		});
		readyState = 4;

		await page.wrapper.get("video").trigger("loadedmetadata");
		expect(tracks.map(track => track.enabled)).toEqual([true, false, false]);

		tracks[0].enabled = true;
		tracks[1].enabled = true;
		tracks[2].enabled = true;
		await page.wrapper.get("video").trigger("playing");
		expect(tracks.map(track => track.enabled)).toEqual([true, false, false]);
	});
});
