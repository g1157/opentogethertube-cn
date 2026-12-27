import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Hls from "hls.js";
import { PlayerStatus } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import DirectPlayer from "@/components/players/DirectPlayer.vue";
import HlsPlayer from "@/components/players/HlsPlayer.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import {
	useCaptions,
	useVolume,
	type MediaPlayer,
	type MediaPlayerWithCaptions,
} from "@/components/composables/media-player";
import { DEFAULT_HLS_BUFFER_SECONDS, HLS_BUFFER_SECONDS_OPTIONS } from "@/stores/settings";
import { forgetCorsVerdicts, rememberedCors } from "@/util/cors-memory";
import { hlsBufferBudget } from "@/util/hls-buffer";
import { mountComponent } from "./component-test-utils";

interface HlsDouble {
	config: {
		maxBufferLength: number;
		maxMaxBufferLength: number;
		maxBufferSize: number;
		backBufferLength: number;
	};
	levels: { width: number; height: number }[];
	listeners: Map<string, (event: string, data: unknown) => void>;
	loadSource: ReturnType<typeof vi.fn>;
	startLoad: ReturnType<typeof vi.fn>;
	recoverMediaError: ReturnType<typeof vi.fn>;
	destroy: ReturnType<typeof vi.fn>;
}

const hlsMock = vi.hoisted(() => ({ supported: true, instances: [] as HlsDouble[] }));
const audioBoostMock = vi.hoisted(() => ({ active: false }));

vi.mock("hls.js", () => ({
	default: class {
		static isSupported = () => hlsMock.supported;
		static Events = {
			MANIFEST_PARSED: "manifest",
			BUFFER_CREATED: "bufferCreated",
			BUFFER_APPENDED: "bufferAppended",
			FRAG_BUFFERED: "fragBuffered",
			ERROR: "error",
			INIT_PTS_FOUND: "pts",
			LEVEL_SWITCHED: "level",
		};
		static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError" };
		static ErrorDetails = { BUFFER_FULL_ERROR: "bufferFullError" };
		levels = [{ width: 1280, height: 720 }];
		subtitleTracks = [];
		subtitleTrack = -1;
		autoLevelEnabled = true;
		currentLevel = 0;
		listeners = new Map<string, (event: string, data: unknown) => void>();
		loadSource = vi.fn();
		attachMedia = vi.fn();
		startLoad = vi.fn();
		stopLoad = vi.fn();
		recoverMediaError = vi.fn();
		destroy = vi.fn();
		constructor(public config: HlsDouble["config"]) {
			hlsMock.instances.push(this);
		}
		on(event: string, handler: (event: string, data: unknown) => void) {
			this.listeners.set(event, handler);
		}
	},
	FetchLoader: class FetchLoader {},
}));

vi.mock("@/components/composables/media-audio-boost", () => ({
	useMediaAudioBoost: () => ({
		setBoost: vi.fn(),
		setEq: vi.fn(),
		resetFailedSetup: vi.fn(),
		hasActiveGraph: () => audioBoostMock.active,
	}),
}));

const jassubMock = vi.hoisted(() => ({
	ready: () => Promise.resolve(),
	created: [] as Array<{
		opts: Record<string, unknown>;
		destroy: ReturnType<typeof vi.fn>;
		terminate: ReturnType<typeof vi.fn>;
		freeTrack: ReturnType<typeof vi.fn>;
		setTrack: ReturnType<typeof vi.fn>;
		manualRender: ReturnType<typeof vi.fn>;
		setStyle: ReturnType<typeof vi.fn>;
	}>,
}));

vi.mock("jassub", () => {
	class MockJassub {
		ready = jassubMock.ready();
		_worker = { terminate: vi.fn() };
		manualRender = vi.fn().mockResolvedValue(undefined);
		renderer = {
			getStyles: vi.fn().mockResolvedValue([
				{ Alignment: 8, FontSize: 20, Name: "Sign" },
				{ Alignment: 2, FontSize: 25, Name: "Dialogue", BorderStyle: 1, Outline: 2 },
			]),
			setStyle: vi.fn().mockResolvedValue(undefined),
			setTrack: vi.fn().mockResolvedValue(undefined),
			freeTrack: vi.fn(),
		};
		destroy = vi.fn().mockResolvedValue(undefined);
		constructor(opts: Record<string, unknown>) {
			jassubMock.created.push({
				opts,
				destroy: this.destroy,
				terminate: this._worker.terminate,
				freeTrack: this.renderer.freeTrack,
				setTrack: this.renderer.setTrack,
				manualRender: this.manualRender,
				setStyle: this.renderer.setStyle,
			});
		}
	}
	return { default: MockJassub };
});

interface VideoState {
	paused: boolean;
	readyState: number;
	error: MediaError | null;
}

const directProps = {
	service: "direct",
	videoUrl: "https://media.example/episode.mp4",
	videoMime: "video/mp4",
};
const originalMediaError = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "error");

describe("native and HLS player reliability", () => {
	let wrapper: VueWrapper | undefined;
	let videoStates: WeakMap<HTMLMediaElement, VideoState>;

	function state(video: HTMLMediaElement) {
		let value = videoStates.get(video);
		if (!value) {
			value = { paused: true, readyState: 0, error: null };
			videoStates.set(video, value);
		}
		return value;
	}

	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		videoStates = new WeakMap();
		hlsMock.instances.length = 0;
		jassubMock.created.length = 0;
		jassubMock.ready = () => Promise.resolve();
		hlsMock.supported = true;
		audioBoostMock.active = false;
		forgetCorsVerdicts();
		const volume = useVolume();
		volume.volume.value = 100;
		volume.isMuted.value = false;
		volume.duckFactor.value = 1;
		volume.preparationFactor.value = 1;
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
			this: HTMLMediaElement,
		) {
			Object.assign(state(this), { readyState: 0, error: null, paused: true });
			this.currentTime = 0;
		});
		vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
			this: HTMLMediaElement,
		) {
			state(this).paused = false;
			return Promise.resolve();
		});
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
			this: HTMLMediaElement,
		) {
			state(this).paused = true;
		});
		vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
			this: HTMLMediaElement,
		) {
			return state(this).paused;
		});
		vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(function (
			this: HTMLMediaElement,
		) {
			return state(this).readyState;
		});
		Object.defineProperty(HTMLMediaElement.prototype, "error", {
			configurable: true,
			get(this: HTMLMediaElement) {
				return state(this).error;
			},
		});
		vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(1800);
		vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("");
	});

	afterEach(() => {
		wrapper?.unmount();
		wrapper = undefined;
		vi.restoreAllMocks();
		if (originalMediaError) {
			Object.defineProperty(HTMLMediaElement.prototype, "error", originalMediaError);
		} else {
			Reflect.deleteProperty(HTMLMediaElement.prototype, "error");
		}
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	function stubSubtitleFetch() {
		const get = vi.fn(async (url: string, _init?: RequestInit) => new Response("ASS " + url));
		vi.stubGlobal("fetch", get);
		return get;
	}

	function stubCorsDeniedFetch() {
		const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
			if (init?.mode === "cors") {
				throw new TypeError("Failed to fetch");
			}
			return new Response(null, { status: 206 });
		});
		vi.stubGlobal("fetch", fetchMock);
		return fetchMock;
	}

	async function playable(target: Pick<VueWrapper, "get">) {
		// Source resolution inserts caption tracks before assigning src. A real canplay
		// cannot arrive until that initial asynchronous load has finished.
		await flushPromises();
		const video = target.get("video").element as HTMLVideoElement;
		state(video).error = null;
		state(video).readyState = 4;
		await target.get("video").trigger("canplay");
		return video;
	}

	async function nativeError(target: Pick<VueWrapper, "get">, code: number) {
		const video = target.get("video").element as HTMLVideoElement;
		state(video).error = { code, message: "test media error" } as MediaError;
		state(video).readyState = 2;
		await target.get("video").trigger("error");
	}

	function hlsError(engine: HlsDouble, type: string, response?: { code: number }) {
		engine.listeners.get(Hls.Events.ERROR)?.(Hls.Events.ERROR, {
			fatal: true,
			type,
			details: "test failure",
			response,
		});
	}

	it("starts MP4 loading on play before canplay and passes autoplay rejection back to the caller", async () => {
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		const video = wrapper.get("video").element as HTMLVideoElement;
		const api = wrapper.vm.$.exposed as MediaPlayer;
		const blocked = new DOMException("A user gesture is required", "NotAllowedError");
		vi.mocked(video.play).mockRejectedValueOnce(blocked);
		expect(video.readyState).toBe(0);
		await expect(api.play()).rejects.toBe(blocked);
		expect(video.play).toHaveBeenCalledOnce();
		expect(wrapper.emitted("ready")).toBeUndefined();
		await api.play();
		expect(video.play).toHaveBeenCalledTimes(2);
		expect(video.paused).toBe(false);
	});

	it("reloads a failed MP4 at its saved position and keeps a pause received during recovery", async () => {
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		const video = await playable(wrapper);
		const api = wrapper.vm.$.exposed as MediaPlayer;
		expect(video.play).not.toHaveBeenCalled();
		await api.play();
		video.currentTime = 148.5;
		await nativeError(wrapper, 2);
		expect(wrapper.emitted("error")).toBeUndefined();
		expect(api.isRecovering?.()).toBe(true);
		api.pause();
		const loads = vi.mocked(video.load).mock.calls.length;
		await vi.advanceTimersByTimeAsync(1000);
		expect(video.load).toHaveBeenCalledTimes(loads + 1);
		expect(video.currentTime).toBe(0);
		await playable(wrapper);
		expect(api.getPosition()).toBe(148.5);
		expect(video.paused).toBe(true);
		expect(video.play).toHaveBeenCalledTimes(1);
		expect(wrapper.emitted("ready")).toHaveLength(2);
	});

	it("switches a playing video's subtitle without reloading its media", async () => {
		stubSubtitleFetch();
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/first.vtt" },
		}));
		const video = await playable(wrapper);
		const api = wrapper.vm.$.exposed as MediaPlayerWithCaptions;
		await api.play();
		video.currentTime = 123.5;
		const loads = vi.mocked(video.load).mock.calls.length;
		await wrapper.setProps({ subtitleUrl: "https://media.example/replacement.ass" });
		await flushPromises();
		expect(video.load).toHaveBeenCalledTimes(loads);
		expect(api.getPosition()).toBe(123.5);
		expect(video.paused).toBe(false);
		expect(jassubMock.created).toHaveLength(1);
		expect(jassubMock.created[0].opts.subContent).toBe(
			"ASS https://media.example/replacement.ass",
		);
		expect(jassubMock.created[0].setTrack).not.toHaveBeenCalled();
		// Switching to a second ASS track reuses the running JASSUB worker via setTrack.
		await wrapper.setProps({ subtitleUrl: "https://media.example/second.ass" });
		await flushPromises();
		expect(jassubMock.created).toHaveLength(1);
		expect(jassubMock.created[0].setTrack).toHaveBeenCalledWith(
			"ASS https://media.example/second.ass",
		);
		await wrapper.setProps({ subtitleUrl: undefined });
		await flushPromises();
		expect(video.load).toHaveBeenCalledTimes(loads);
		expect(api.getPosition()).toBe(123.5);
		expect(video.paused).toBe(false);
		expect(api.getCaptionsTracks()).toEqual([]);
		expect(jassubMock.created[0].freeTrack).toHaveBeenCalled();
	});

	describe("ASS dialogue during renderer startup", () => {
		const subtitleUrl = "https://media.example/dialogue.ass";
		const plain = [
			"[V4+ Styles]",
			"Format: Name, Alignment",
			"Style: Default,2",
			"[Events]",
			"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
			"Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,Hello",
		].join("\n");
		const original = Object.getOwnPropertyDescriptor(HTMLTrackElement.prototype, "track");
		const captions = useCaptions();

		beforeEach(() => {
			const tracks = new WeakMap<HTMLTrackElement, { mode: string }>();
			Object.defineProperty(HTMLTrackElement.prototype, "track", {
				configurable: true,
				get(this: HTMLTrackElement) {
					if (!tracks.has(this)) {
						tracks.set(this, { mode: "disabled" });
					}
					return tracks.get(this);
				},
			});
			vi.stubGlobal(
				"URL",
				class extends URL {
					static createObjectURL = vi.fn(() => "blob:dialogue");
					static revokeObjectURL = vi.fn();
				},
			);
		});

		afterEach(() => {
			if (original) {
				Object.defineProperty(HTMLTrackElement.prototype, "track", original);
			} else {
				Reflect.deleteProperty(HTMLTrackElement.prototype, "track");
			}
		});

		async function open(simple: boolean, content = plain) {
			const request = stubSubtitleFetch().mockResolvedValueOnce(new Response(content));
			const page = mountComponent(DirectPlayer, { props: directProps });
			wrapper = page.wrapper;
			const video = await playable(wrapper);
			Object.defineProperties(video, {
				videoWidth: { value: 1280 },
				videoHeight: { value: 720 },
			});
			video.currentTime = 2;
			const loads = vi.mocked(video.load).mock.calls.length;
			page.settingsStore.update({ simpleCaptions: simple });
			await wrapper.setProps({ subtitleUrl });
			await flushPromises();
			return { ...page, video, loads, request };
		}

		it("keeps the same text track until the first original frame without refetching", async () => {
			const { settingsStore, video, request, loads } = await open(true);
			const track = video.querySelector<HTMLTrackElement>("track[data-ass-dialogue]")!;
			expect(track.track.mode).toBe("showing");
			expect(captions.assPresentation.value).toBe("simple");
			expect(jassubMock.created).toHaveLength(0);

			let finish!: () => void;
			jassubMock.ready = () =>
				new Promise(resolve => {
					finish = resolve;
				});
			settingsStore.update({ simpleCaptions: false });
			await flushPromises();
			expect(video.querySelector("track")).toBe(track);
			expect(captions.assPresentation.value).toBe("preview");
			expect(URL.revokeObjectURL).not.toHaveBeenCalled();
			video.currentTime = 3;
			finish();
			await flushPromises();
			expect(jassubMock.created[0].manualRender).toHaveBeenCalledWith(
				expect.objectContaining({ mediaTime: 3 }),
				true,
			);
			expect(captions.assPresentation.value).toBe("original");
			expect(video.querySelector("track")).toBeNull();
			expect(track.track.mode).toBe("disabled");
			expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:dialogue");

			settingsStore.update({ simpleCaptions: true });
			await flushPromises();
			expect(jassubMock.created[0].destroy).toHaveBeenCalledOnce();
			expect(captions.assPresentation.value).toBe("simple");
			expect(request).toHaveBeenCalledOnce();
			expect(video.load).toHaveBeenCalledTimes(loads);
			expect(video.currentTime).toBe(3);
		});

		it("waits 180 ms before previewing and drops late work after captions are disabled", async () => {
			let finish!: () => void;
			jassubMock.ready = () =>
				new Promise(resolve => {
					finish = resolve;
				});
			const { video, wrapper: player } = await open(false);
			await vi.advanceTimersByTimeAsync(179);
			expect(video.querySelector("track")).toBeNull();
			expect(captions.assPresentation.value).toBe("loading");
			await vi.advanceTimersByTimeAsync(1);
			expect(captions.assPresentation.value).toBe("preview");
			expect(video.querySelector("track")).not.toBeNull();
			(player.vm.$.exposed as MediaPlayerWithCaptions).setCaptionsEnabled(false);
			finish();
			await flushPromises();
			expect(captions.assPresentation.value).toBeNull();
			expect(captions.canSimplifyAss.value).toBe(false);
			expect(video.querySelector("track")).toBeNull();
			expect(jassubMock.created[0].manualRender).not.toHaveBeenCalled();
			expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
		});

		it("never allocates a temporary track for a fast renderer", async () => {
			await open(false);
			await vi.advanceTimersByTimeAsync(220);
			expect(captions.assPresentation.value).toBe("original");
			expect(captions.canSimplifyAss.value).toBe(true);
			expect(URL.createObjectURL).not.toHaveBeenCalled();
		});

		it("keeps one readable track if startup hangs and ignores the late renderer", async () => {
			let finish!: () => void;
			jassubMock.ready = () =>
				new Promise(resolve => {
					finish = resolve;
				});
			const { video, loads } = await open(false);
			jassubMock.created[0].destroy.mockReturnValueOnce(new Promise(() => undefined));
			await vi.advanceTimersByTimeAsync(180);
			const track = video.querySelector("track");
			await vi.advanceTimersByTimeAsync(15_000);
			expect(captions.assPresentation.value).toBe("fallback");
			expect(jassubMock.created[0].destroy).toHaveBeenCalledOnce();
			await vi.advanceTimersByTimeAsync(1000);
			expect(jassubMock.created[0].terminate).toHaveBeenCalledOnce();
			finish();
			await flushPromises();
			expect(jassubMock.created[0].manualRender).not.toHaveBeenCalled();
			expect(video.querySelector("track")).toBe(track);
			expect(URL.createObjectURL).toHaveBeenCalledOnce();
			expect(video.load).toHaveBeenCalledTimes(loads);
		});

		it("does not replace positioned subtitles with plain text on a hung renderer", async () => {
			jassubMock.ready = () => new Promise(() => undefined);
			const { video, toastStore } = await open(
				false,
				plain.replace("Hello", "{\\pos(25,40)}Hi"),
			);
			await vi.advanceTimersByTimeAsync(15_001);
			expect(captions.isCaptionsEnabled.value).toBe(false);
			expect(video.querySelector("track")).toBeNull();
			expect(toastStore.notifications.at(-1)?.level).toBe("content");
		});

		it("leaves positioned lines in the source renderer despite the local preference", async () => {
			await open(true, plain.replace("Hello", "{\\pos(25,40)}Hi"));
			expect(captions.assPresentation.value).toBe("original");
			expect(captions.canSimplifyAss.value).toBe(false);
			expect(URL.createObjectURL).not.toHaveBeenCalled();
		});

		it("retains readable dialogue on worker failure and frees it on replacement", async () => {
			vi.spyOn(console, "error").mockImplementation(() => undefined);
			jassubMock.ready = () => Promise.reject(new Error("Renderer unavailable"));
			const { wrapper: player, video } = await open(false);
			expect(captions.assPresentation.value).toBe("fallback");
			const track = video.querySelector<HTMLTrackElement>("track[data-ass-dialogue]")!;
			expect(track.track.mode).toBe("showing");
			expect(jassubMock.created[0].destroy).toHaveBeenCalledOnce();
			await vi.advanceTimersByTimeAsync(1000);
			expect(jassubMock.created[0].terminate).not.toHaveBeenCalled();
			expect(player.find(".jassub-canvas").exists()).toBe(false);
			await player.setProps({ subtitleUrl: "https://media.example/current.vtt" });
			await flushPromises();
			track.dispatchEvent(new Event("error"));
			expect(player.get("track").attributes("src")).toBe("https://media.example/current.vtt");
			expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
			expect(captions.assPresentation.value).toBeNull();
		});

		it("returns to the original if the browser rejects local text tracks", async () => {
			const { video, request } = await open(true);
			video.querySelector("track")!.dispatchEvent(new Event("error"));
			await flushPromises();
			expect(captions.canSimplifyAss.value).toBe(false);
			expect(captions.assPresentation.value).toBe("original");
			expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
			expect(request).toHaveBeenCalledOnce();
		});
	});

	it("paints a paused ASS selection at the displayed time and reveals only the completed seek", async () => {
		stubSubtitleFetch();
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		const video = await playable(wrapper);
		Object.defineProperties(video, {
			videoWidth: { value: 1280 },
			videoHeight: { value: 720 },
		});
		video.currentTime = 2;
		await wrapper.setProps({ subtitleUrl: "https://media.example/paused.ass" });
		await flushPromises();
		const { manualRender } = jassubMock.created[0];
		const canvas = wrapper.get("canvas.jassub-canvas").element as HTMLCanvasElement;
		expect(manualRender).toHaveBeenCalledWith(
			expect.objectContaining({
				width: 1280,
				height: 720,
				mediaTime: 2,
			}),
			true,
		);
		expect(canvas.style.visibility).toBe("");
		await wrapper.get("video").trigger("seeking");
		expect(canvas.style.visibility).toBe("hidden");
		video.currentTime = 6.5;
		await wrapper.get("video").trigger("seeked");
		await flushPromises();
		expect(manualRender).toHaveBeenLastCalledWith(
			expect.objectContaining({ mediaTime: 6.5 }),
			true,
		);
		expect(canvas.style.visibility).toBe("");
		// Some decoders complete a seek before a frame is available and only send canplay.
		state(video).readyState = 1;
		video.currentTime = 8.5;
		await wrapper.get("video").trigger("seeked");
		expect(canvas.style.visibility).toBe("hidden");
		state(video).readyState = 4;
		await wrapper.get("video").trigger("canplay");
		await flushPromises();
		expect(canvas.style.visibility).toBe("");
		expect(manualRender).toHaveBeenLastCalledWith(
			expect.objectContaining({ mediaTime: 8.5 }),
			true,
		);
		await wrapper.get("video").trigger("canplay");
		await wrapper.setProps({ subtitleUrl: undefined });
		await wrapper.get("video").trigger("seeked");
		expect(manualRender).toHaveBeenCalledTimes(3);
	});

	it("scales only bottom-center ASS styles from the original and restores them without reloading", async () => {
		const request = stubSubtitleFetch();
		const page = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/styled.ass" },
		});
		wrapper = page.wrapper;
		await playable(wrapper);
		const { setStyle } = jassubMock.created[0];
		expect(setStyle).not.toHaveBeenCalled();
		page.settingsStore.update({ largeCaptions: true });
		await flushPromises();
		expect(setStyle).toHaveBeenLastCalledWith(
			expect.objectContaining({ FontSize: 35, BorderStyle: 1 }),
			1,
		);
		page.settingsStore.update({ boxedCaptions: true });
		await flushPromises();
		expect(setStyle).toHaveBeenLastCalledWith(
			expect.objectContaining({ FontSize: 35, BorderStyle: 3, Shadow: 0 }),
			1,
		);
		page.settingsStore.update({ largeCaptions: false, boxedCaptions: false });
		await flushPromises();
		expect(setStyle).toHaveBeenLastCalledWith(
			{ Alignment: 2, FontSize: 25, Name: "Dialogue", BorderStyle: 1, Outline: 2 },
			1,
		);
		expect(setStyle).toHaveBeenCalledTimes(3);
		expect(request).toHaveBeenCalledOnce();
		expect(jassubMock.created).toHaveLength(1);
		await wrapper.setProps({ subtitleUrl: undefined });
		page.settingsStore.update({ boxedCaptions: true });
		await flushPromises();
		expect(setStyle).toHaveBeenCalledTimes(3);
	});

	it("cancels an outstanding ASS download before it can occupy a worker or supersede a VTT", async () => {
		const request = stubSubtitleFetch();
		let finish!: (response: Response) => void;
		request.mockImplementationOnce(
			() =>
				new Promise<Response>(resolve => {
					finish = resolve;
				}),
		);
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/slow.ass" },
		}));
		await playable(wrapper);
		const signal = request.mock.calls[0][1]?.signal;
		expect(signal?.aborted).toBe(false);
		await wrapper.setProps({ subtitleUrl: "https://media.example/current.vtt" });
		expect(signal?.aborted).toBe(true);
		finish(new Response("late"));
		await flushPromises();
		expect(jassubMock.created).toHaveLength(0);
		expect(wrapper.get("track").attributes("src")).toBe("https://media.example/current.vtt");
	});

	it("aborts a hung ASS download and permits a retry without reloading the movie", async () => {
		const get = stubSubtitleFetch().mockImplementationOnce(() => new Promise(() => undefined));
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/hung.ass" },
		}));
		const video = await playable(wrapper);
		const loads = vi.mocked(video.load).mock.calls.length;
		const signal = get.mock.calls[0][1]?.signal;
		await vi.advanceTimersByTimeAsync(15_001);
		expect(signal?.aborted).toBe(true);
		expect(useCaptions().isCaptionsEnabled.value).toBe(false);
		(wrapper.vm.$.exposed as MediaPlayerWithCaptions).setCaptionsEnabled(true);
		await flushPromises();
		expect(get).toHaveBeenCalledTimes(2);
		expect(jassubMock.created).toHaveLength(1);
		expect(video.load).toHaveBeenCalledTimes(loads);
	});

	it("times out a silent WebVTT track but leaves a successful retry alone", async () => {
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/slow.vtt" },
		}));
		const video = await playable(wrapper);
		const loads = vi.mocked(video.load).mock.calls.length;
		const old = wrapper.get("track").element;
		await vi.advanceTimersByTimeAsync(15_001);
		expect(wrapper.find("track").exists()).toBe(false);
		(wrapper.vm.$.exposed as MediaPlayerWithCaptions).setCaptionsEnabled(true);
		await flushPromises();
		const replacement = wrapper.get("track");
		expect(replacement.element).not.toBe(old);
		await replacement.trigger("load");
		await vi.advanceTimersByTimeAsync(16_000);
		expect(wrapper.get("track").element).toBe(replacement.element);
		expect(video.load).toHaveBeenCalledTimes(loads);
	});

	it("disables a failed VTT, retries the same URL with a new element and ignores stale errors", async () => {
		const page = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/missing.vtt" },
		});
		wrapper = page.wrapper;
		const video = await playable(wrapper);
		const loads = vi.mocked(video.load).mock.calls.length;
		const api = wrapper.vm.$.exposed as MediaPlayerWithCaptions;
		const oldTrack = wrapper.get("track");
		await oldTrack.trigger("error");
		await flushPromises();
		expect(wrapper.find("track").exists()).toBe(false);
		const failure = page.toastStore.notifications.at(-1);
		expect(failure?.level).toBe("content");
		api.setCaptionsEnabled(true);
		await flushPromises();
		expect(page.toastStore.notifications).not.toContain(failure);
		const replacement = wrapper.get("track").element;
		expect(replacement).not.toBe(oldTrack.element);
		oldTrack.element.dispatchEvent(new Event("error"));
		await nextTick();
		expect(wrapper.get("track").element).toBe(replacement);
		expect(video.load).toHaveBeenCalledTimes(loads);
	});

	it("retires a pending ASS replacement immediately without resurrecting it on completion", async () => {
		stubSubtitleFetch();
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/a.ass" },
		}));
		await playable(wrapper);
		const api = wrapper.vm.$.exposed as MediaPlayerWithCaptions;
		await flushPromises();
		const first = jassubMock.created[0];
		expect(first.opts.maxRenderHeight).toBe(1080);
		let finish!: () => void;
		first.setTrack.mockReturnValueOnce(
			new Promise<void>(resolve => {
				finish = resolve;
			}),
		);
		await wrapper.setProps({ subtitleUrl: "https://media.example/b.ass" });
		await flushPromises();
		api.setCaptionsTrack(0);
		expect(first.setTrack).toHaveBeenCalledOnce();
		expect(jassubMock.created).toHaveLength(1);
		api.setCaptionsEnabled(false);
		await flushPromises();
		expect(first.destroy).toHaveBeenCalledOnce();
		expect(wrapper.find(".jassub-canvas").exists()).toBe(false);
		finish();
		await flushPromises();
		expect(api.isCaptionsEnabled()).toBe(false);
		expect(wrapper.find(".jassub-canvas-host").isVisible()).toBe(false);
	});

	it("distinguishes a room briefly removing the URL from explicitly switching captions off", async () => {
		const source = { service: "direct", id: directProps.videoUrl, mime: "video/mp4" };
		const withVtt = { ...source, subtitleUrl: "https://media.example/one.vtt" };
		({ wrapper } = mountComponent(OmniPlayer, { props: { source: withVtt } }));
		await flushPromises();
		const video = await playable(wrapper.getComponent(DirectPlayer));
		const loads = vi.mocked(video.load).mock.calls.length;
		video.currentTime = 43;
		expect(wrapper.find("track").exists()).toBe(true);
		await wrapper.setProps({ source });
		await flushPromises();
		expect(wrapper.find("track").exists()).toBe(false);
		await wrapper.setProps({ source: withVtt });
		await flushPromises();
		expect(wrapper.find("track").exists()).toBe(true);
		useCaptions().isCaptionsEnabled.value = false;
		await nextTick();
		await wrapper.setProps({ source });
		await wrapper.setProps({ source: withVtt });
		await flushPromises();
		expect(wrapper.find("track").exists()).toBe(false);
		expect(video.load).toHaveBeenCalledTimes(loads);
		expect(video.currentTime).toBe(43);
	});

	it("keeps captions disabled when a subtitle URL is replaced", async () => {
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/first.vtt" },
		}));
		const video = await playable(wrapper);
		const api = wrapper.vm.$.exposed as MediaPlayerWithCaptions;
		api.setCaptionsEnabled(false);
		video.currentTime = 123.5;
		await wrapper.setProps({ subtitleUrl: "https://media.example/disabled.ass" });
		await flushPromises();
		expect(api.getPosition()).toBe(123.5);
		expect(api.isCaptionsEnabled()).toBe(false);
		expect(jassubMock.created).toHaveLength(0);
	});

	it("does not call a stalled download buffering when the MP4 still has playable data", async () => {
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		const video = await playable(wrapper);
		await (wrapper.vm.$.exposed as MediaPlayer).play();
		const count = wrapper.emitted("buffering")?.length ?? 0;
		await wrapper.get("video").trigger("stalled");
		expect(wrapper.emitted("buffering")).toHaveLength(count);
		state(video).readyState = 2;
		await wrapper.get("video").trigger("waiting");
		expect(wrapper.emitted("buffering")).toHaveLength(count + 1);
	});

	it("aborts an old manifest request and ignores its late response after source change", async () => {
		const pending: ((response: Response) => void)[] = [];
		const fetchMock = vi.fn(
			(_url: string, _options: RequestInit) =>
				new Promise<Response>(resolve => pending.push(resolve)),
		);
		vi.stubGlobal("fetch", fetchMock);
		const mounted = mountComponent(DirectPlayer, {
			props: {
				...directProps,
				videoUrl: "https://media.example/old.json",
				videoMime: "application/json",
			},
		});
		wrapper = mounted.wrapper;
		const oldSignal = fetchMock.mock.calls[0][1].signal;
		await mounted.wrapper.setProps({ videoUrl: "https://media.example/new.json" });
		expect(oldSignal?.aborted).toBe(true);
		const manifest = (url: string) =>
			({
				ok: true,
				json: async () => ({
					title: "Episode",
					duration: 1800,
					sources: [{ url, contentType: "video/mp4", quality: 720 }],
				}),
			}) as Response;
		pending[1](manifest("https://media.example/new.mp4"));
		await vi.waitFor(() =>
			expect(mounted.wrapper.get("video").attributes("src")).toBe(
				"https://media.example/new.mp4",
			),
		);
		pending[0](manifest("https://media.example/old.mp4"));
		await flushPromises();
		expect(mounted.wrapper.get("video").attributes("src")).toBe(
			"https://media.example/new.mp4",
		);
		expect(mounted.wrapper.emitted("error")).toBeUndefined();
	});

	it("renders a manifest ASS track through jassub and frees it when captions are disabled", async () => {
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(
					new Response(
						JSON.stringify({
							title: "Episode",
							duration: 1800,
							sources: [
								{
									url: "https://media.example/video.mp4",
									contentType: "video/mp4",
									quality: 720,
								},
							],
							textTracks: [
								{
									url: "https://media.example/subs.ass",
									contentType: "text/x-ssa",
									srclang: "en",
									name: "English",
									default: true,
								},
							],
						}),
						{ status: 200 },
					),
				)
				.mockResolvedValueOnce(new Response("Manifest captions")),
		);
		({ wrapper } = mountComponent(DirectPlayer, {
			props: {
				...directProps,
				videoUrl: "https://media.example/manifest.json",
				videoMime: "application/json",
			},
		}));
		const api = wrapper.vm.$.exposed as MediaPlayerWithCaptions;
		await vi.waitFor(() => expect(jassubMock.created).toHaveLength(1));
		expect(api.getCaptionsTracks()).toEqual([
			{ kind: "subtitles", label: "English", srclang: "en", default: true, format: "ass" },
		]);
		expect(api.isCaptionsEnabled()).toBe(true);
		expect(jassubMock.created[0].opts.subContent).toBe("Manifest captions");
		expect(jassubMock.created[0].opts.defaultFont).toBe("noto sans sc");
		expect(jassubMock.created[0].opts.fonts).toHaveLength(1);
		expect(jassubMock.created[0].setTrack).not.toHaveBeenCalled();
		expect(wrapper.find(".jassub-canvas-host").isVisible()).toBe(true);
		expect(wrapper.find(".jassub-canvas").exists()).toBe(true);

		api.setCaptionsEnabled(false);
		await flushPromises();
		expect(jassubMock.created[0].freeTrack).toHaveBeenCalled();
		expect(api.isCaptionsEnabled()).toBe(false);
		expect(wrapper.find(".jassub-canvas-host").isVisible()).toBe(false);
	});

	it("cancels a queued MP4 retry on source change and removes its request on unmount", async () => {
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		await playable(wrapper);
		await nativeError(wrapper, 2);
		await wrapper.setProps({ videoUrl: "https://media.example/next.mp4" });
		const video = wrapper.get("video").element as HTMLVideoElement;
		const loads = vi.mocked(video.load).mock.calls.length;
		await vi.advanceTimersByTimeAsync(6000);
		expect(video.load).toHaveBeenCalledTimes(loads);
		expect(video.src).toBe("https://media.example/next.mp4");
		wrapper.unmount();
		expect(video.hasAttribute("src")).toBe(false);
		expect(video.paused).toBe(true);
	});

	it("applies HLS buffer preferences without reloading and waits for playable data before ready", async () => {
		const page = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		});
		wrapper = page.wrapper;
		const engine = hlsMock.instances[0];
		const initialBudget = hlsBufferBudget(
			DEFAULT_HLS_BUFFER_SECONDS,
			128 * 1024 * 1024,
			5_000_000,
			60,
		);
		expect(engine.config).toMatchObject({
			maxBufferLength: initialBudget.forwardSeconds,
			maxMaxBufferLength: initialBudget.maxForwardSeconds,
			maxBufferSize: 128 * 1024 * 1024,
			backBufferLength: initialBudget.backSeconds,
			maxBufferHole: 1,
			nudgeOffset: 0.2,
			nudgeMaxRetry: 6,
			startFragPrefetch: true,
			// Level selection follows the size the picture is drawn at, not the source ladder.
			capLevelToPlayerSize: true,
			// Loading starts where playback begins, not at zero.
			autoStartLoad: false,
			// The room is paused at the start of the video, so loading begins there.
			startPosition: 0,
		});
		engine.listeners.get(Hls.Events.MANIFEST_PARSED)?.(Hls.Events.MANIFEST_PARSED, {});
		expect(wrapper.emitted("ready")).toBeUndefined();
		await playable(wrapper);
		expect(wrapper.emitted("ready")).toHaveLength(1);
		// A new target must reach the running engine: a different value from the default, so
		// the assertion proves the update path rather than repeating what mount already did.
		const changed = HLS_BUFFER_SECONDS_OPTIONS.find(
			value => value !== DEFAULT_HLS_BUFFER_SECONDS,
		)!;
		page.settingsStore.update({ hlsBufferSeconds: changed });
		await nextTick();
		const changedBudget = hlsBufferBudget(changed, 128 * 1024 * 1024, 5_000_000, 60);
		expect(engine.config.maxBufferLength).toBe(changedBudget.forwardSeconds);
		expect(engine.config.maxMaxBufferLength).toBe(changedBudget.maxForwardSeconds);
		// A non-fatal BUFFER_FULL_ERROR shrinks backBufferLength to free MSE quota.
		engine.listeners.get(Hls.Events.ERROR)?.(Hls.Events.ERROR, {
			fatal: false,
			details: Hls.ErrorDetails.BUFFER_FULL_ERROR,
		});
		expect(engine.config.backBufferLength).toBeLessThanOrEqual(30);
		expect(hlsMock.instances).toHaveLength(1);
	});

	it("opens hls.js at the room position and leaves a live source on its own edge", async () => {
		const page = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		});
		wrapper = page.wrapper;

		page.roomStore.applySync({
			currentSource: { service: "hls", id: "episode" },
			isPlaying: false,
			playbackPosition: 100,
		});
		await wrapper.setProps({ videoUrl: "https://media.example/positioned.m3u8" });
		const config = hlsMock.instances[1].config as unknown as Record<string, unknown>;
		// hls.js restarts a forced early startLoad from config.startPosition once the manifest
		// is parsed, so the position has to travel here rather than in the startLoad argument.
		expect(config.startPosition).toBeCloseTo(100, 6);

		page.roomStore.applySync({
			currentSource: { service: "hls", id: "live", isLive: true },
			isPlaying: false,
			playbackPosition: 100,
		});
		await wrapper.setProps({ videoUrl: "https://media.example/live.m3u8" });
		const liveConfig = hlsMock.instances[2].config as unknown as Record<string, unknown>;
		// A sliding live window has no position the room clock can describe.
		expect(liveConfig.startPosition ?? -1).toBe(-1);
	});

	it("keeps hls.js on its default loader for an ordinary source", () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		const config = hlsMock.instances[0].config as unknown as Record<string, unknown>;
		expect(config.loader).toBeUndefined();
		expect(config.fetchSetup).toBeUndefined();
	});

	it("uses a fetch loader that sends no Referer when the source demands it", () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: {
				videoUrl: "https://media.example/episode.m3u8",
				referrerPolicy: "no-referrer",
			},
		}));
		const config = hlsMock.instances[0].config as unknown as Record<string, unknown>;
		expect(config.loader).toBeTypeOf("function");
		const fetchSetup = config.fetchSetup as (
			context: { url: string },
			init: RequestInit,
		) => Request;
		const request = fetchSetup({ url: "https://media.example/seg-1.ts" }, { mode: "cors" });
		expect(request.url).toBe("https://media.example/seg-1.ts");
		expect(request.referrerPolicy).toBe("no-referrer");
	});

	it("uses HLS network restart and decoder recovery separately and bounds repeated decoder errors", async () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		const video = await playable(wrapper);
		const engine = hlsMock.instances[0];
		video.currentTime = 72;
		hlsError(engine, Hls.ErrorTypes.NETWORK_ERROR);
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.startLoad).toHaveBeenCalledWith(72);
		expect(engine.recoverMediaError).not.toHaveBeenCalled();
		await playable(wrapper);
		hlsError(engine, Hls.ErrorTypes.MEDIA_ERROR);
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.recoverMediaError).toHaveBeenCalledOnce();
		hlsError(engine, Hls.ErrorTypes.MEDIA_ERROR);
		expect(wrapper.emitted("error")?.[0]).toEqual([{ type: "decode", retryable: true }]);
		await vi.advanceTimersByTimeAsync(120000);
		expect(engine.recoverMediaError).toHaveBeenCalledOnce();
	});

	it("reloads an HLS manifest if it never loaded, while denied sources fail without a retry loop", async () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		const engine = hlsMock.instances[0];
		engine.levels = [];
		// The engine is started once at load time (at the playback position), so the retry
		// after the reload is the second call.
		const startLoadCalls = engine.startLoad.mock.calls.length;
		hlsError(engine, Hls.ErrorTypes.NETWORK_ERROR);
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.loadSource).toHaveBeenCalledTimes(2);
		hlsError(engine, Hls.ErrorTypes.NETWORK_ERROR, { code: 403 });
		expect(wrapper.emitted("error")?.[0]).toEqual([{ type: "network", retryable: false }]);
		await vi.advanceTimersByTimeAsync(120000);
		expect(engine.startLoad.mock.calls.length).toBe(startLoadCalls + 1);
	});

	it("recovers a native HLS decoder failure even without a matching hls.js error", async () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		await playable(wrapper);
		const engine = hlsMock.instances[0];
		await nativeError(wrapper, 3);
		await vi.advanceTimersByTimeAsync(1000);
		expect(engine.recoverMediaError).toHaveBeenCalledOnce();
		expect(wrapper.emitted("error")).toBeUndefined();
	});

	it("destroys an old HLS engine and ignores both pending retries and late engine errors", async () => {
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		const engine = hlsMock.instances[0];
		// The initial load starts the engine once; a late error on the replaced engine must
		// not add to that.
		const startLoadCalls = engine.startLoad.mock.calls.length;
		hlsError(engine, Hls.ErrorTypes.NETWORK_ERROR);
		await wrapper.setProps({ videoUrl: "https://media.example/next.m3u8" });
		expect(engine.destroy).toHaveBeenCalledOnce();
		hlsError(engine, Hls.ErrorTypes.MEDIA_ERROR);
		await vi.advanceTimersByTimeAsync(6000);
		expect(engine.startLoad.mock.calls.length).toBe(startLoadCalls);
		expect(engine.recoverMediaError).not.toHaveBeenCalled();
		expect(wrapper.emitted("error")).toBeUndefined();
		wrapper.unmount();
		expect(hlsMock.instances[1].destroy).toHaveBeenCalledOnce();
	});

	it("renders external ASS subtitles with the bundled CJK fallback font in HlsPlayer", async () => {
		stubSubtitleFetch();
		const subtitleUrl = "https://transcode.example/sub/abc123.ass";
		({ wrapper } = mountComponent(HlsPlayer, {
			props: {
				videoUrl: "https://transcode.example/hls/abc123/index.m3u8",
				subtitleUrl,
			},
		}));
		const engine = hlsMock.instances[0];
		engine.listeners.get(Hls.Events.MANIFEST_PARSED)?.(Hls.Events.MANIFEST_PARSED, {
			audio: true,
			video: true,
		});
		await flushPromises();
		await nextTick();
		expect(jassubMock.created).toHaveLength(1);
		expect(jassubMock.created[0].opts.subContent).toBe("ASS " + subtitleUrl);
		expect(jassubMock.created[0].opts.defaultFont).toBe("noto sans sc");
		expect(jassubMock.created[0].opts.fonts).toHaveLength(1);
		const api = wrapper.vm.$.exposed as MediaPlayer & MediaPlayerWithCaptions;
		expect(api.isCaptionsSupported()).toBe(true);
		expect(api.getCaptionsTracks()).toHaveLength(1);
	});

	it("uses native HLS when MSE is unavailable, and handles its native network errors", async () => {
		hlsMock.supported = false;
		vi.mocked(HTMLMediaElement.prototype.canPlayType).mockReturnValue("maybe");
		({ wrapper } = mountComponent(HlsPlayer, {
			props: { videoUrl: "https://media.example/episode.m3u8" },
		}));
		expect(hlsMock.instances).toHaveLength(0);
		expect(wrapper.get("video").attributes("src")).toBe("https://media.example/episode.m3u8");
		const video = await playable(wrapper);
		video.currentTime = 90;
		await nativeError(wrapper, 2);
		await vi.advanceTimersByTimeAsync(1000);
		await playable(wrapper);
		expect(video.currentTime).toBe(90);
		expect(wrapper.emitted("error")).toBeUndefined();
	});

	it("retries once without crossorigin before offering a local reload after failure", async () => {
		stubCorsDeniedFetch();
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		const video = await playable(direct);
		video.currentTime = 156;
		page.roomStore.isPlaying = false;
		page.roomStore.playbackPosition = 156;
		// MEDIA_ERR_SRC_NOT_SUPPORTED may only mean the host sends no CORS headers.
		// Probe first, then retry without crossorigin instead of showing a format error.
		expect(video.getAttribute("crossorigin")).toBe("anonymous");
		const api = direct.vm.$.exposed as MediaPlayer;
		expect(api.isVideoEnhancementSupported?.()).toBe(true);
		await nativeError(direct, 4);
		await flushPromises();
		expect(video.hasAttribute("crossorigin")).toBe(false);
		expect(api.getVideoElement?.()).toBe(video);
		expect(api.isVideoEnhancementSupported?.()).toBe(false);
		expect(page.appStore.playerStatus).not.toBe(PlayerStatus.error);
		// The same failure again is a real playback error; the message waits for the reachability
		// probe so a reachable host is not blamed on the network.
		await nativeError(direct, 4);
		await flushPromises();
		expect(page.appStore.playerStatus).toBe(PlayerStatus.error);
		expect(wrapper.text()).toContain("无法播放此视频源");
		expect(wrapper.text()).toContain("源站限制了防盗链");
		await wrapper.get('[data-cy="retry-local-media"]').trigger("click");
		expect(page.appStore.playerStatus).toBe(PlayerStatus.buffering);
		await playable(direct);
		expect(video.currentTime).toBe(156);
		expect(video.paused).toBe(true);
		expect(page.roomStore.isPlaying).toBe(false);
		expect(page.roomStore.playbackPosition).toBe(156);
		expect(page.connection.sent).toEqual([]);
		expect(wrapper.find('[data-cy="retry-local-media"]').exists()).toBe(false);
		const readyCount = wrapper.emitted("apiready")?.length ?? 0;
		await wrapper.setProps({ source: { ...source, id: "https://media.example/next.mp4" } });
		await flushPromises();
		expect(wrapper.emitted("apiready")!.length).toBeGreaterThan(readyCount);
	});

	it("keeps crossorigin when a code 4 failure is not caused by CORS", async () => {
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 206 })));
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		const video = direct.get("video").element as HTMLVideoElement;
		const api = direct.vm.$.exposed as MediaPlayer;

		await nativeError(direct, 4);
		await flushPromises();

		expect(video.getAttribute("crossorigin")).toBe("anonymous");
		expect(api.isVideoEnhancementSupported?.()).toBe(true);
		expect(rememberedCors(source.id)).toBeUndefined();
		expect(page.appStore.playerStatus).toBe(PlayerStatus.error);
		expect(wrapper.text()).toContain("无法播放此视频源");
	});

	it("does not let a session CORS fallback override the server's explicit allow", async () => {
		stubCorsDeniedFetch();
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
			cors: true,
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		page.roomStore.currentSource = source;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		const api = direct.vm.$.exposed as MediaPlayer;
		const video = direct.get("video").element as HTMLVideoElement;
		expect(video.getAttribute("crossorigin")).toBe("anonymous");
		expect(api.isVideoEnhancementSupported?.()).toBe(true);

		await nativeError(direct, 4);
		await flushPromises();
		expect(video.hasAttribute("crossorigin")).toBe(false);
		expect(api.isVideoEnhancementSupported?.()).toBe(false);

		// Once the fallback plays, the session must not remember a denial over the
		// server's explicit cors: true.
		await playable(direct);
		await flushPromises();
		expect(rememberedCors(source.id)).toBeUndefined();

		const next: QueueItem = { ...source, id: "https://media.example/next.mp4" };
		page.roomStore.currentSource = next;
		await wrapper.setProps({ source: next });
		await flushPromises();
		await nextTick();
		expect(direct.props("videoUrl")).toBe(next.id);
		expect(video.getAttribute("crossorigin")).toBe("anonymous");
		expect(api.isVideoEnhancementSupported?.()).toBe(true);
	});

	it("records a CORS fallback only after playback without crossorigin succeeds", async () => {
		stubCorsDeniedFetch();
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		await flushPromises();
		await nextTick();
		const api = wrapper.vm.$.exposed as MediaPlayer;
		const video = wrapper.get("video").element as HTMLVideoElement;
		expect(rememberedCors(directProps.videoUrl)).toBeUndefined();

		await nativeError(wrapper, 4);
		await flushPromises();
		expect(video.hasAttribute("crossorigin")).toBe(false);
		// The retry is in flight; a failed fallback must not poison the origin.
		expect(rememberedCors(directProps.videoUrl)).toBeUndefined();

		await playable(wrapper);
		expect(rememberedCors(directProps.videoUrl)).toBe(false);
		expect(api.isVideoEnhancementSupported?.()).toBe(false);
	});

	it("restores effective volume and mute state when the no-CORS fallback remounts the video", async () => {
		stubCorsDeniedFetch();
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		const oldVideo = await playable(direct);
		const volume = useVolume();
		volume.volume.value = 30;
		volume.duckFactor.value = 0.5;
		await nextTick();
		expect(oldVideo.volume).toBeCloseTo(0.15, 5);

		audioBoostMock.active = true;
		await nativeError(direct, 4);
		await flushPromises();
		await nextTick();

		const newVideo = direct.get("video").element as HTMLVideoElement;
		expect(newVideo).not.toBe(oldVideo);
		expect(newVideo.volume).toBeCloseTo(0.15, 5);
		expect(newVideo.muted).toBe(false);
	});

	it("remounts a muted no-CORS fallback video without unmuting or blasting audio", async () => {
		stubCorsDeniedFetch();
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		const oldVideo = await playable(direct);
		const volume = useVolume();
		volume.volume.value = 45;
		await nextTick();
		volume.isMuted.value = true;
		await flushPromises();
		await nextTick();
		expect(volume.volume.value).toBe(0);
		expect(oldVideo.volume).toBe(0);

		audioBoostMock.active = true;
		await nativeError(direct, 4);
		await flushPromises();
		await nextTick();

		const newVideo = direct.get("video").element as HTMLVideoElement;
		expect(newVideo).not.toBe(oldVideo);
		expect(newVideo.volume).toBe(0);
		expect(newVideo.muted).toBe(true);
	});

	it("blames this device's network when the source host cannot be reached at all", async () => {
		// Code 4 also fires when the host never answered, so the probe decides the message.
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
		const source: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const page = mountComponent(OmniPlayer, { props: { source } });
		wrapper = page.wrapper;
		await flushPromises();
		await nextTick();
		const direct = wrapper.getComponent(DirectPlayer);
		await playable(direct);
		await nativeError(direct, 4);
		await nativeError(direct, 4);
		await flushPromises();
		expect(page.appStore.playerStatus).toBe(PlayerStatus.error);
		expect(wrapper.text()).toContain("无法播放此视频源");
		expect(wrapper.text()).toContain("连不上视频源");
	});

	it("does not double-load subtitles when videoUrl and subtitleUrl change together", async () => {
		const fetchMock = stubSubtitleFetch();
		({ wrapper } = mountComponent(DirectPlayer, {
			props: { ...directProps, subtitleUrl: "https://media.example/first.ass" },
		}));
		await playable(wrapper);
		fetchMock.mockClear();

		await wrapper.setProps({
			videoUrl: "https://media.example/second.mp4",
			subtitleUrl: "https://media.example/second.ass",
		});
		await flushPromises();

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith(
			"https://media.example/second.ass",
			expect.anything(),
		);
	});

	it("bails out of no-CORS remount error handling when the source changes mid-remount", async () => {
		stubCorsDeniedFetch();
		audioBoostMock.active = true;
		({ wrapper } = mountComponent(DirectPlayer, { props: directProps }));
		await playable(wrapper);
		const api = wrapper.vm.$.exposed as MediaPlayer;

		// Trigger no-CORS error; the CORS probe and remount suspend asynchronously.
		const errPromise = nativeError(wrapper, 4);
		// Immediately change source before the fallback settles.
		await wrapper.setProps({ videoUrl: "https://media.example/replacement.mp4" });
		await errPromise;
		await flushPromises();

		expect(wrapper.get("video").attributes("src")).toBe(
			"https://media.example/replacement.mp4",
		);
		expect(api.isRecovering?.()).toBe(true);
	});

	it("ignores a stale OmniPlayer apiready event if the source changed before nextTick", async () => {
		const sourceA: QueueItem = {
			service: "direct",
			id: directProps.videoUrl,
			mime: "video/mp4",
		};
		const sourceB: QueueItem = {
			service: "direct",
			id: "https://media.example/next.mp4",
			mime: "video/mp4",
		};
		const { defineComponent, reactive } = await import("vue");
		const source = reactive<QueueItem>({ ...sourceA });
		const onApiReady = vi.fn();
		const Host = defineComponent({
			components: { OmniPlayer },
			setup() {
				return { source, onApiReady };
			},
			template: '<OmniPlayer :source="source" @apiready="onApiReady" />',
		});
		({ wrapper } = mountComponent(Host));
		await flushPromises();
		await nextTick();
		onApiReady.mockClear();

		// Emit apiready while sourceA is active, then mutate the reactive source key
		// before OmniPlayer's awaited nextTick() resumes.
		const direct = wrapper.getComponent(DirectPlayer);
		direct.vm.$emit("apiready");
		source.id = sourceB.id;
		await flushPromises();
		await nextTick();

		// sourceB emits apiready twice (before and after resolveVideoSource); the stale sourceA
		// emission must have been dropped instead of firing a 3rd time.
		expect(onApiReady).toHaveBeenCalledTimes(2);
		expect(direct.props("videoUrl")).toBe(sourceB.id);
	});
});
