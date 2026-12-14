import { afterEach, describe, expect, it, vi } from "vitest";
import { startVideoRenderLoop, waitForDecodedFrame } from "@/util/upscale/video-render-loop";

function videoFixture(readyState = 4) {
	const video = document.createElement("video");
	const callbacks = new Map<number, VideoFrameRequestCallback>();
	let id = -1;
	Object.defineProperty(video, "readyState", { value: readyState, configurable: true });
	Object.defineProperties(video, {
		requestVideoFrameCallback: { value: () => 0, writable: true },
		cancelVideoFrameCallback: { value: () => undefined, writable: true },
	});
	vi.spyOn(video, "requestVideoFrameCallback").mockImplementation(callback => {
		callbacks.set(++id, callback);
		return id;
	});
	vi.spyOn(video, "cancelVideoFrameCallback").mockImplementation(request =>
		callbacks.delete(request),
	);
	return {
		video,
		callbacks,
		frame(mediaTime: number) {
			const pending = [...callbacks.entries()][0];
			if (!pending) {
				throw new Error("No frame scheduled");
			}
			callbacks.delete(pending[0]);
			pending[1](0, { mediaTime } as VideoFrameCallbackMetadata);
		},
	};
}

describe("video enhancement", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(document, "hidden");
	});

	describe("enhancement render lifecycle", () => {
		it("releases the first draw's resources when a tainted video throws", () => {
			const { video, callbacks } = videoFixture();
			const release = vi.fn();
			expect(() =>
				startVideoRenderLoop(
					video,
					document.createElement("canvas"),
					() => {
						throw new DOMException("Tainted video", "SecurityError");
					},
					release,
				),
			).toThrow("Tainted video");
			expect(release).toHaveBeenCalledTimes(1);
			expect(callbacks.size).toBe(0);
		});

		it("stops, frees resources, and reports three consecutive draw failures", () => {
			const { video, callbacks, frame } = videoFixture();
			const draw = vi.fn();
			const release = vi.fn();
			const fatal = vi.fn();
			const loop = startVideoRenderLoop(
				video,
				document.createElement("canvas"),
				draw,
				release,
				fatal,
			);
			draw.mockImplementation(() => {
				throw new Error("Upload rejected");
			});
			frame(1);
			frame(2);
			expect(fatal).not.toHaveBeenCalled();
			frame(3);
			expect(fatal).toHaveBeenCalledWith("Upload rejected");
			expect(release).toHaveBeenCalledTimes(1);
			expect(callbacks.size).toBe(0);
			loop.stop();
			video.dispatchEvent(new Event("pause"));
			expect(release).toHaveBeenCalledTimes(1);
			expect(draw).toHaveBeenCalledTimes(4);
		});

		it("falls back on context loss and removes its media listeners", () => {
			const { video, callbacks } = videoFixture();
			const canvas = document.createElement("canvas");
			const draw = vi.fn();
			const release = vi.fn();
			const fatal = vi.fn();
			startVideoRenderLoop(video, canvas, draw, release, fatal);
			canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
			video.dispatchEvent(new Event("seeked"));
			expect(fatal).toHaveBeenCalledWith("WebGL context lost");
			expect(release).toHaveBeenCalledTimes(1);
			expect(draw).toHaveBeenCalledTimes(1);
			expect(callbacks.size).toBe(0);
		});

		it("skips duplicate presentations and GPU work in a hidden tab", () => {
			const { video, frame } = videoFixture();
			const draw = vi.fn();
			const loop = startVideoRenderLoop(
				video,
				document.createElement("canvas"),
				draw,
				vi.fn(),
			);
			frame(1);
			frame(1);
			expect(draw).toHaveBeenCalledTimes(2);
			Object.defineProperty(document, "hidden", { value: true, configurable: true });
			frame(2);
			loop.redraw?.();
			expect(draw).toHaveBeenCalledTimes(2);
			Object.defineProperty(document, "hidden", { value: false, configurable: true });
			document.dispatchEvent(new Event("visibilitychange"));
			expect(draw).toHaveBeenCalledTimes(3);
			loop.stop();
		});
	});

	describe("missed presentation recovery", () => {
		function setup() {
			const fixture = videoFixture();
			const { video } = fixture;
			let scheduled: FrameRequestCallback | undefined;
			vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
				scheduled = callback;
				return 1;
			});
			vi.stubGlobal("cancelAnimationFrame", () => {
				scheduled = undefined;
			});
			let count = 41;
			let dropped = 0;
			const quality = vi.fn(() => ({ totalVideoFrames: count, droppedVideoFrames: dropped }));
			Object.defineProperties(video, {
				paused: { value: false, configurable: true },
				getVideoPlaybackQuality: { value: quality },
			});
			const draw = vi.fn();
			const loop = startVideoRenderLoop(
				video,
				document.createElement("canvas"),
				draw,
				vi.fn(),
			);
			loop.enableFrameAssist?.();
			return {
				...fixture,
				draw,
				loop,
				quality,
				sample(total: number, lost = 0) {
					count = total;
					dropped = lost;
					scheduled?.(0);
				},
			};
		}

		it("uploads a missing frame once and ignores duplicates and dropped presentations", () => {
			const { loop, draw, sample, frame } = setup();
			expect(loop.frameAssistActive?.()).toBe(true);
			sample(42);
			frame(1);
			sample(42);
			sample(43, 1);
			sample(44, 1);
			frame(1.1);
			expect(loop.frameAttempts?.()).toBe(2);
			expect(draw).toHaveBeenCalledTimes(3);
			loop.stop();
			sample(45, 1);
			expect(draw).toHaveBeenCalledTimes(3);
		});

		it("returns to the video callback if presentation counters freeze or reset", () => {
			const { loop, frame, sample } = setup();
			frame(1);
			frame(2);
			expect(loop.frameAssistActive?.()).toBe(false);
			sample(44);
			frame(3);
			expect(loop.frameAttempts?.()).toBe(2);
			loop.stop();
			const other = setup();
			other.sample(0);
			expect(other.loop.frameAssistActive?.()).toBe(false);
			other.frame(1);
			expect(other.loop.frameAttempts?.()).toBe(1);
			other.loop.stop();
		});

		it.each(["pause", "seeking", "waiting", "ended", "emptied"])(
			"releases refresh sampling on %s",
			event => {
				const { loop, video, sample, quality } = setup();
				video.dispatchEvent(new Event(event));
				expect(loop.frameAssistActive?.()).toBe(false);
				sample(42);
				expect(quality).toHaveBeenCalledTimes(1);
				loop.stop();
			},
		);

		it("keeps drawing when reading quality starts throwing", () => {
			const { loop, frame, quality } = setup();
			quality.mockImplementation(() => {
				throw new Error("not available");
			});
			frame(1);
			frame(2);
			expect(loop.frameAssistActive?.()).toBe(false);
			expect(loop.frameAttempts?.()).toBe(2);
			loop.stop();
		});
	});

	describe("decoded frame readiness", () => {
		it("accepts HAVE_CURRENT_DATA without waiting for a loadeddata event that already fired", async () => {
			const { video } = videoFixture(2);
			await expect(waitForDecodedFrame(video)).resolves.toBeUndefined();
		});

		it("cancels a stale start and removes its frame listener", async () => {
			const { video } = videoFixture(0);
			const remove = vi.spyOn(video, "removeEventListener");
			const abort = new AbortController();
			const pending = waitForDecodedFrame(video, abort.signal);
			abort.abort();
			await expect(pending).rejects.toMatchObject({ name: "AbortError" });
			expect(remove).toHaveBeenCalledWith("loadeddata", expect.any(Function));
		});

		it("times out a video that never decodes instead of keeping enhancement startup pending", async () => {
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			const { video } = videoFixture(0);
			const pending = expect(waitForDecodedFrame(video)).rejects.toThrow("Timed out");
			await vi.advanceTimersByTimeAsync(4000);
			await pending;
		});
	});
});
