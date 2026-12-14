import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import DanmakuLayer from "@/components/players/DanmakuLayer.vue";
import { useDanmaku } from "@/components/composables";
import { DanmakuEngine } from "@/util/danmaku/engine";
import { flush, mountComponent } from "./component-test-utils";

vi.mock("@/util/danmaku/provider", () => ({
	findDanmakuProvider: () => ({
		url: "https://danmu.example/ep01.xml",
		provider: {
			load: async () => [{ time: 0, mode: "scroll", color: "#ffffff", text: "hi" }],
		},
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
	const state = { paused: false, seeking: false, currentTime: 0, readyState: 4 };
	Object.defineProperties(video, {
		paused: { configurable: true, get: () => state.paused },
		seeking: { configurable: true, get: () => state.seeking },
		readyState: { configurable: true, get: () => state.readyState },
		currentTime: { configurable: true, get: () => state.currentTime },
		videoWidth: { configurable: true, get: () => 640 },
		videoHeight: { configurable: true, get: () => 360 },
		getBoundingClientRect: { configurable: true, value: () => rect },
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
