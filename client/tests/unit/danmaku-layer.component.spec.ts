import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import DanmakuLayer from "@/components/players/DanmakuLayer.vue";
import { useDanmaku } from "@/components/composables";
import { DanmakuEngine } from "@/util/danmaku/engine";
import type { DanmakuItem } from "@/util/danmaku/parse";
import { flush, mountComponent } from "./component-test-utils";

const track = vi.hoisted(() => [] as DanmakuItem[]);
vi.mock("@/util/danmaku/provider", () => ({
	findDanmakuProvider: () => ({
		url: "https://danmu.example/ep01.xml",
		provider: { load: async () => track },
	}),
}));

const rect = {
	width: 640,
	height: 360,
	x: 0,
	y: 0,
	top: 0,
	left: 0,
	right: 640,
	bottom: 360,
	toJSON: () => ({}),
} as DOMRect;

function makeVideo() {
	const video = document.createElement("video");
	const state = {
		paused: false,
		seeking: false,
		currentTime: 0,
		readyState: 4,
		box: { ...rect },
	};
	Object.defineProperties(video, {
		paused: { configurable: true, get: () => state.paused },
		seeking: { configurable: true, get: () => state.seeking },
		readyState: { configurable: true, get: () => state.readyState },
		currentTime: { configurable: true, get: () => state.currentTime },
		videoWidth: { configurable: true, get: () => 640 },
		videoHeight: { configurable: true, get: () => 360 },
		getBoundingClientRect: { configurable: true, value: () => state.box },
	});
	return { video, state };
}

describe("danmaku layer frame loop", () => {
	let rafCallbacks: Map<number, FrameRequestCallback>;
	let rafNextId: number;
	let drawCount: number;
	let contextRequests: unknown[][];
	let context: {
		setTransform: ReturnType<typeof vi.fn>;
		clearRect: ReturnType<typeof vi.fn>;
		drawImage?: ReturnType<typeof vi.fn>;
		strokeText: ReturnType<typeof vi.fn>;
		fillText: ReturnType<typeof vi.fn>;
		measureText: ReturnType<typeof vi.fn>;
		globalAlpha: number;
		font: string;
		textBaseline: string;
		lineJoin: string;
		strokeStyle: string;
		lineWidth: number;
		fillStyle: string;
	};

	beforeEach(() => {
		track.length = 0;
		track.push({ time: 0, mode: "scroll", color: "#ffffff", text: "hi" });
		rafCallbacks = new Map();
		rafNextId = 0;
		drawCount = 0;
		contextRequests = [];
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			rafCallbacks.set(++rafNextId, callback);
			return rafNextId;
		});
		vi.stubGlobal("cancelAnimationFrame", (id: number) => {
			rafCallbacks.delete(id);
		});
		context = {
			setTransform: vi.fn(),
			clearRect: vi.fn(() => {
				drawCount++;
			}),
			strokeText: vi.fn(),
			fillText: vi.fn(),
			measureText: vi.fn(() => ({ width: 10 })),
			globalAlpha: 1,
			font: "",
			textBaseline: "",
			lineJoin: "",
			strokeStyle: "",
			lineWidth: 1,
			fillStyle: "",
		};
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
			...args: unknown[]
		) => {
			contextRequests.push(args);
			return context as unknown as CanvasRenderingContext2D;
		}) as unknown as typeof HTMLCanvasElement.prototype.getContext);
	});

	/** X of the last text the layer drew; NaN when nothing has been drawn. */
	function lastDrawnX(): number {
		const calls = context.strokeText.mock.calls as [string, number, number][];
		return calls.length > 0 ? calls[calls.length - 1][1] : Number.NaN;
	}

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function runFrame(timestamp = performance.now()) {
		const pending = [...rafCallbacks.values()];
		rafCallbacks.clear();
		for (const callback of pending) {
			callback(timestamp);
		}
	}

	async function mountLayer() {
		const { video, state } = makeVideo();
		const { wrapper, store } = mountComponent(DanmakuLayer, {
			props: { video, videoUrl: "/media/ep01.mp4" },
		});
		// Danmaku starts off by default now; this suite is about the layer itself.
		store.commit("settings/UPDATE_TRANSIENT", { danmakuEnabled: true });
		await flush();
		await nextTick();
		// The layer sizes itself from the video's box the way a ResizeObserver delivery
		// does in a browser; jsdom's stub never delivers that first observation.
		window.dispatchEvent(new Event("resize"));
		await nextTick();
		return { wrapper, video, state, store };
	}

	it("leaves the canvas hidden and unsized until the first comment arrives", async () => {
		track[0].time = 1;
		const { wrapper, state } = await mountLayer();
		const canvas = wrapper.get("canvas").element;
		expect(canvas.style.display).toBe("none");
		expect(canvas.hasAttribute("width")).toBe(false);
		expect(canvas.hasAttribute("height")).toBe(false);
		expect(drawCount).toBe(0);
		state.currentTime = 1;
		runFrame(1000);
		expect(canvas.style.display).toBe("");
		expect(context.clearRect).toHaveBeenLastCalledWith(0, 0, canvas.width, canvas.height);
	});

	it("allocates only the occupied rows and keeps the surface stable during scrolling", async () => {
		vi.stubGlobal("devicePixelRatio", 2);
		const { wrapper, state, video } = await mountLayer();
		const canvas = wrapper.get("canvas").element;
		expect(canvas.width).toBe(1280);
		expect(canvas.height).toBeGreaterThan(2 * 30);
		expect(canvas.height).toBeLessThanOrEqual(2 * 90);
		expect(canvas.style.top).toBe("0px");
		expect(context.fillText.mock.calls.at(-1)![2]).toBe(42);
		const changes = new MutationObserver(vi.fn());
		changes.observe(canvas, { attributes: true });
		const measure = vi.spyOn(video, "getBoundingClientRect");
		for (let i = 1; i <= 60; i++) {
			state.currentTime = i / 60;
			runFrame((1000 * i) / 60);
		}
		expect(changes.takeRecords()).toEqual([]);
		changes.disconnect();
		expect(measure).not.toHaveBeenCalled();
		expect(lastDrawnX()).toBeCloseTo(640 - 650 / 8);
	});

	it("keeps fixed comments without repainting, but updates opacity, replacements and expiry", async () => {
		track[0].mode = "top";
		track.push({ ...track[0], time: 5, color: "#ff0000" });
		const { wrapper, state, store } = await mountLayer();
		const initial = drawCount;
		for (let i = 0; i <= 60; i++) {
			state.currentTime = i / 60;
			runFrame((1000 * i) / 60);
		}
		expect(drawCount).toBe(initial);
		store.commit("settings/UPDATE_TRANSIENT", { danmakuOpacity: 0.25 });
		await nextTick();
		expect(drawCount).toBe(initial + 1);
		state.currentTime = 5;
		runFrame(5000);
		expect(context.fillStyle).toBe("#ff0000");
		state.currentTime = 10;
		runFrame(10_000);
		expect(wrapper.get("canvas").element.style.display).toBe("none");
	});

	it("positions bottom comments inside the picture after a paused resize, area change and seek", async () => {
		track[0].mode = "bottom";
		const { wrapper, state, video, store } = await mountLayer();
		const canvas = wrapper.get("canvas").element;
		state.paused = true;
		video.dispatchEvent(new Event("pause"));
		state.box.height = 540;
		vi.stubGlobal("devicePixelRatio", 1.25);
		const beforeResize = drawCount;
		window.dispatchEvent(new Event("resize"));
		expect(drawCount).toBe(beforeResize + 1);
		const top = Number.parseFloat(canvas.style.top);
		expect(top).toBeGreaterThan(360);
		expect(top + Number.parseFloat(canvas.style.height)).toBe(450);
		expect(canvas.width).toBe(800);
		// The fallback path must use the same picture-relative transform as sprites.
		const transform = context.setTransform.mock.calls.at(-1)!;
		const y = context.fillText.mock.calls.at(-1)![2] as number;
		expect(top + (y * transform[3] + transform[5]) / transform[3]).toBeCloseTo(450 - 13.2);
		store.commit("settings/UPDATE_TRANSIENT", { danmakuDisplayArea: "top" });
		await nextTick();
		expect(Number.parseFloat(canvas.style.top)).toBeLessThan(270);
		state.currentTime = 6;
		video.dispatchEvent(new Event("seeked"));
		expect(canvas.style.display).toBe("none");
		state.currentTime = 1;
		video.dispatchEvent(new Event("seeked"));
		expect(canvas.style.display).toBe("");
	});

	it("expands for mixed rows, limits dense HiDPI pixels and reuses the scrolling sprite", async () => {
		track.push({ ...track[0], mode: "bottom", time: 1, text: "bottom" });
		const drawImage = vi.fn();
		context.drawImage = drawImage;
		vi.stubGlobal("devicePixelRatio", 2);
		const { wrapper, state } = await mountLayer();
		state.box.width = 1920;
		state.box.height = 1080;
		window.dispatchEvent(new Event("resize"));
		const canvas = wrapper.get("canvas").element;
		const sprite = drawImage.mock.calls.at(-1)![0];
		expect(canvas.width).toBe(3840);
		state.currentTime = 1;
		runFrame(1000);
		expect(canvas.style.height).toBe("1080px");
		expect(canvas.width * canvas.height).toBe(1920 * 1080);
		expect(drawImage.mock.calls.at(-1)![0]).toBe(sprite);
		state.currentTime = 6.1;
		runFrame(6100);
		expect(canvas.width).toBe(3840);
		expect(canvas.height).toBeLessThan(540);
		expect(drawImage.mock.calls.at(-1)![0]).toBe(sprite);
	});

	it("takes the idle overlay out of the compositor and brings it back", async () => {
		// A transparent full-frame canvas above the picture still costs a full-frame
		// composite every frame, which is enough to make a modest GPU drop video frames
		// while no comment is on screen.
		const { wrapper, state, video } = await mountLayer();
		const canvas = wrapper.find("canvas").element as HTMLCanvasElement;
		expect(canvas.style.display).toBe("");

		// Nothing is in flight 30 s into a track whose only comment is at 0 s.
		state.currentTime = 30;
		runFrame();
		expect(canvas.style.display).toBe("none");

		// A paused seek back into the comment's traverse replays what belongs there, so the
		// picture is not left empty until playback resumes.
		state.paused = true;
		state.currentTime = 1;
		video.dispatchEvent(new Event("seeked"));
		expect(canvas.style.display).toBe("");
		expect(lastDrawnX()).toBeLessThan(640);
	});

	it("repaints on every animation frame while the media clock advances", async () => {
		// Regression: driving the loop from requestVideoFrameCallback capped the motion to
		// the source's frame rate — 24fps anime juddered on a 60Hz screen. The display
		// rate now decides how often the comments are repainted.
		const { state } = await mountLayer();
		expect(rafCallbacks.size).toBe(1);

		const before = drawCount;
		for (let i = 1; i <= 5; i++) {
			state.currentTime = i * 0.016;
			runFrame();
		}

		expect(drawCount - before).toBe(5);
		expect(rafCallbacks.size).toBe(1);
	});

	it("keeps a uniform stride across coarse media samples and late callbacks", async () => {
		const { state } = await mountLayer();
		const now = vi.spyOn(performance, "now");
		const steps: number[] = [];
		for (let i = 0; i <= 240; i++) {
			const timestamp = 10_000 + (i * 1000) / 60;
			state.currentTime = Math.floor((i * 24) / 60) / 24;
			now.mockReturnValue(timestamp + (i % 5 === 0 ? 8 : 1));
			const before = lastDrawnX();
			runFrame(timestamp);
			if (i > 0) {
				steps.push(before - lastDrawnX());
			}
		}
		// The measured 10px comment traverses the 640px picture in eight seconds.
		expect(Math.min(...steps)).toBeCloseTo(650 / 8 / 60, 5);
		expect(Math.max(...steps)).toBeCloseTo(650 / 8 / 60, 5);
	});

	it("preserves fractional movement in the cached sprite path at 120 Hz", async () => {
		const drawImage = vi.fn();
		context.drawImage = drawImage;
		const { state } = await mountLayer();
		let previous = Number.NaN;
		for (let i = 0; i <= 120; i++) {
			state.currentTime = i / 120;
			runFrame((i * 1000) / 120);
			const x = drawImage.mock.calls[drawImage.mock.calls.length - 1][1] as number;
			if (i > 0) {
				expect(previous - x).toBeCloseTo(650 / 8 / 120, 5);
			}
			previous = x;
		}
	});

	it("waits for seeked to rebuild once when the room pauses and then seeks", async () => {
		const { video, state } = await mountLayer();
		const seek = vi.spyOn(DanmakuEngine.prototype, "seekTo");
		runFrame(0);
		state.paused = true;
		state.seeking = true;
		state.currentTime = 4;
		video.dispatchEvent(new Event("pause"));
		runFrame(16);
		expect(seek).not.toHaveBeenCalled();

		state.seeking = false;
		video.dispatchEvent(new Event("seeked"));
		expect(seek).toHaveBeenCalledTimes(1);
		expect(lastDrawnX()).toBeCloseTo(640 - 650 / 2);
		// Even a tiny intentional rewind while paused must be exact, not filtered.
		state.currentTime = 3.9;
		video.dispatchEvent(new Event("seeked"));
		expect(lastDrawnX()).toBeCloseTo(640 - (650 * 3.9) / 8);
	});

	it("freezes on waiting and restarts from the video without counting the buffer gap", async () => {
		const { video, state } = await mountLayer();
		runFrame(0);
		state.currentTime = 0.1;
		runFrame(100);
		const before = lastDrawnX();
		state.readyState = 2;
		video.dispatchEvent(new Event("waiting"));
		runFrame(300);
		expect(lastDrawnX()).toBe(before);
		expect(rafCallbacks.size).toBe(0);
		state.readyState = 4;
		video.dispatchEvent(new Event("playing"));
		expect(rafCallbacks.size).toBe(1);
		runFrame(5000);
		expect(lastDrawnX()).toBe(before);
		state.currentTime = 0.116;
		runFrame(5016);
		expect(before - lastDrawnX()).toBeCloseTo((650 * 0.016) / 8);
	});

	it("keeps a comment moving between media samples, then stops on a stalled picture", async () => {
		const { state } = await mountLayer();
		state.currentTime = 1;
		runFrame(10_000);
		const spawned = lastDrawnX();

		runFrame(10_016);
		expect(lastDrawnX()).toBeLessThan(spawned);

		// No waiting event: extrapolation still stops at a quarter of a second.
		for (let i = 2; i <= 20; i++) {
			runFrame(10_000 + i * 16);
		}
		expect(spawned - lastDrawnX()).toBeCloseTo((650 * 0.25) / 8);
		const settled = drawCount;
		runFrame(10_336);
		expect(drawCount).toBe(settled);
	});

	it("stops the loop while paused and restarts on play", async () => {
		const { video, state } = await mountLayer();
		state.paused = true;
		runFrame();

		expect(rafCallbacks.size).toBe(0);

		state.paused = false;
		video.dispatchEvent(new Event("play"));

		expect(rafCallbacks.size).toBe(1);
	});

	it("moves the loop to a replacement element", async () => {
		const { wrapper, state } = await mountLayer();
		const second = makeVideo();
		second.state.paused = true;

		await wrapper.setProps({ video: second.video });
		await flush();
		await nextTick();

		// The old element's pending frame is released and the paused replacement does not
		// schedule one; resuming it starts the loop for the new element.
		expect(rafCallbacks.size).toBe(0);
		second.state.paused = false;
		second.video.dispatchEvent(new Event("play"));
		expect(rafCallbacks.size).toBe(1);
		expect(state.paused).toBe(false);
	});

	it("never asks for the low-latency 2d context", async () => {
		// Regression: Chromium composites a transparent canvas created with
		// { desynchronized: true } as opaque black on some Android GPUs (crbug 450752884).
		// On a real phone that covered the whole video with a black rectangle, while the
		// same link and the same page on a desktop browser rendered normally.
		await mountLayer();

		expect(contextRequests.length).toBeGreaterThan(0);
		for (const args of contextRequests) {
			expect((args[1] as { desynchronized?: boolean } | undefined)?.desynchronized).not.toBe(
				true,
			);
		}
	});

	it("purges the track when danmaku are switched off and never repaints it", async () => {
		const { video, store } = await mountLayer();
		expect(context.strokeText.mock.calls.length).toBeGreaterThan(0);
		expect(useDanmaku().loadedCount.value).toBe(1);

		store.commit("settings/UPDATE_TRANSIENT", { danmakuEnabled: false });
		await nextTick();
		expect(useDanmaku().loadedCount.value).toBe(0);
		const strokesWhenOff = context.strokeText.mock.calls.length;

		// Regression: a disabled layer kept its comments, so a pause or a paused seek
		// repainted the whole track over the picture.
		video.dispatchEvent(new Event("pause"));
		video.dispatchEvent(new Event("seeked"));
		expect(context.strokeText.mock.calls.length).toBe(strokesWhenOff);
	});
});
