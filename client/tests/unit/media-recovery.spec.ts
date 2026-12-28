import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { MediaPlayerError } from "@/components/composables/media-player";
import {
	createMediaRecovery,
	nativeMediaError,
	probeSourceCors,
	probeSourceReachability,
} from "@/util/media-recovery";

type RecoveryOptions = Parameters<typeof createMediaRecovery>[0];

describe("media error recovery", () => {
	let media: HTMLVideoElement;
	let restart: Mock<RecoveryOptions["restart"]>;
	let onError: Mock<RecoveryOptions["onError"]>;
	let onRecovering: Mock<NonNullable<RecoveryOptions["onRecovering"]>>;
	let recovery: ReturnType<typeof createMediaRecovery>;

	beforeEach(() => {
		vi.useFakeTimers();
		media = document.createElement("video");
		Object.defineProperties(media, {
			readyState: { configurable: true, value: 4 },
			duration: { configurable: true, value: 1800 },
		});
		vi.spyOn(media, "play").mockResolvedValue(undefined);
		vi.spyOn(media, "pause").mockImplementation(() => undefined);
		restart = vi.fn<RecoveryOptions["restart"]>();
		onError = vi.fn<RecoveryOptions["onError"]>();
		onRecovering = vi.fn<NonNullable<RecoveryOptions["onRecovering"]>>();
		recovery = createMediaRecovery({ media: () => media, restart, onError, onRecovering });
		recovery.canPlay();
	});

	afterEach(() => {
		recovery.dispose();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("reloads through restart() for a source with no engine-level retry", async () => {
		// A buffered range that cannot decode never raises an error, it just stops moving.
		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 100;
		await vi.advanceTimersByTimeAsync(9000);

		// The default first response keeps the position and reloads through the recovery path.
		expect(restart).toHaveBeenCalledOnce();
		expect(media.currentTime).toBe(100);
		expect(onError).not.toHaveBeenCalled();
	});

	async function stallAtFrame(allowed = true) {
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			allowRefillSeek: () => allowed,
		});
		vi.mocked(media.pause).mockClear();
		media.currentTime = 22;
		let ahead = 0.5;
		Object.defineProperties(media, {
			paused: { configurable: true, value: false },
			buffered: {
				configurable: true,
				value: { length: 1, start: () => 0, end: () => 22 + ahead },
			},
		});
		await recovery.play();
		recovery.canPlay();
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		const seekTo = vi.spyOn(media, "currentTime", "set");
		await vi.advanceTimersByTimeAsync(1000);
		return {
			seekTo,
			refill: (seconds: number) => {
				ahead = seconds;
			},
		};
	}

	it("reselects a refilled progressive frame just once without pausing or skipping", async () => {
		const { seekTo, refill } = await stallAtFrame();
		refill(2.49);
		await vi.advanceTimersByTimeAsync(2000);
		expect(seekTo).not.toHaveBeenCalled();
		refill(2.5);
		await vi.advanceTimersByTimeAsync(3000);
		expect(seekTo).toHaveBeenCalledExactlyOnceWith(22);
		expect(media.pause).not.toHaveBeenCalled();
		expect(restart).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2000);
		expect(restart).toHaveBeenCalledOnce();
	});

	it("reserves wall time at two times room speed before trying the recovered frame", async () => {
		const { seekTo, refill } = await stallAtFrame();
		media.playbackRate = 2;
		refill(4.9);
		await vi.advanceTimersByTimeAsync(2000);
		expect(seekTo).not.toHaveBeenCalled();
		refill(5);
		await vi.advanceTimersByTimeAsync(1000);
		expect(seekTo).toHaveBeenCalledExactlyOnceWith(22);
	});

	it.each([
		["paused", () => recovery.pause()],
		["seeking", () => Object.defineProperty(media, "seeking", { value: true })],
		["segmented", () => undefined],
		["live", () => Object.defineProperty(media, "duration", { value: Infinity })],
		["background", () => vi.spyOn(document, "hidden", "get").mockReturnValue(true)],
		[
			"moving",
			() => {
				media.currentTime = 22.5;
			},
		],
		["disposed", () => recovery.dispose()],
	] as const)("avoids a refill seek when %s", async (condition, change) => {
		const { seekTo, refill } = await stallAtFrame(condition !== "segmented");
		change();
		seekTo.mockClear();
		refill(6);
		await vi.advanceTimersByTimeAsync(3000);
		expect(seekTo).not.toHaveBeenCalled();
	});

	it("does not re-arm the same frame after transient readiness or a seek event", async () => {
		const { seekTo, refill } = await stallAtFrame();
		refill(3);
		await vi.advanceTimersByTimeAsync(2000);
		expect(seekTo).toHaveBeenCalledExactlyOnceWith(22);
		Object.defineProperty(media, "seeking", { configurable: true, value: true });
		await vi.advanceTimersByTimeAsync(1000);
		Object.defineProperties(media, {
			seeking: { value: false },
			readyState: { configurable: true, value: 3 },
		});
		await vi.advanceTimersByTimeAsync(1000);
		Object.defineProperty(media, "readyState", { value: 2 });
		refill(0.3);
		await vi.advanceTimersByTimeAsync(1000);
		refill(3);
		await vi.advanceTimersByTimeAsync(2000);
		expect(seekTo).toHaveBeenCalledOnce();

		// A later stall at a different position gets its own attempt.
		media.currentTime = 23;
		seekTo.mockClear();
		refill(1.3);
		await vi.advanceTimersByTimeAsync(1000);
		refill(4);
		await vi.advanceTimersByTimeAsync(2000);
		expect(seekTo).toHaveBeenCalledExactlyOnceWith(23);
	});

	it("keeps the recovery deadline when a late refill seek is ignored", async () => {
		const { seekTo, refill } = await stallAtFrame();
		await vi.advanceTimersByTimeAsync(6000);
		refill(3);
		await vi.advanceTimersByTimeAsync(1000);
		expect(seekTo).toHaveBeenCalledExactlyOnceWith(22);
		expect(restart).toHaveBeenCalledOnce();
	});

	it("keeps the original recovery deadline if the browser rejects a refill seek", async () => {
		const { seekTo, refill } = await stallAtFrame();
		seekTo.mockImplementation(() => {
			throw new DOMException("not seekable");
		});
		refill(3);
		await vi.advanceTimersByTimeAsync(7000);
		expect(seekTo).toHaveBeenCalledOnce();
		expect(restart).toHaveBeenCalledOnce();
	});

	it("waits out the first stall, then nudges inside the sync dead band and skips", async () => {
		const onStallSkip = vi.fn();
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => "wait",
			onStallSkip,
		});
		recovery.canPlay();

		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 100;

		// First trigger: nothing at all. An engine that retries on its own (hls.js) gets the
		// time, and the pipeline is never rebuilt just because a stall was noticed.
		await vi.advanceTimersByTimeAsync(9000);
		expect(restart).not.toHaveBeenCalled();
		expect(media.currentTime).toBe(100);
		expect(onStallSkip).not.toHaveBeenCalled();

		// The same spot stalls again: a 0.3s nudge, which the room sync never fights over.
		await vi.advanceTimersByTimeAsync(8000);
		expect(media.currentTime).toBeCloseTo(100.3, 5);
		expect(restart).not.toHaveBeenCalled();

		// Still stuck: the source is missing this region, so skip and tell the viewer.
		await vi.advanceTimersByTimeAsync(9000);
		expect(media.currentTime).toBeCloseTo(103.3, 5);
		expect(onStallSkip).toHaveBeenCalledWith(3);
	});

	it("holds paused while a stall recovery seek is still pending", async () => {
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => "wait",
		});
		recovery.canPlay();

		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 100;
		vi.mocked(media.play).mockClear();

		// First trigger waits.
		await vi.advanceTimersByTimeAsync(9000);
		expect(media.play).not.toHaveBeenCalled();

		// Second trigger nudges +0.3s; seek.pending() is true so media.play() is held back.
		await vi.advanceTimersByTimeAsync(8000);
		expect(media.currentTime).toBeCloseTo(100.3, 5);
		expect(recovery.isSeeking()).toBe(true);
		expect(media.play).not.toHaveBeenCalled();
	});

	it("caps consecutive stall skips at the same anchor and raises a decode error", async () => {
		const onStallSkip = vi.fn();
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => "wait",
			onStallSkip,
		});
		recovery.canPlay();

		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		// Clamp the position near duration so every skip stays at the same anchor.
		Object.defineProperty(media, "duration", { configurable: true, value: 100.4 });
		media.currentTime = 100;

		// 1: wait, 2: nudge, 3: skip #1, 4: skip #2, 5: decode error (schedules restart).
		for (let i = 0; i < 5; i++) {
			await vi.advanceTimersByTimeAsync(9000);
		}
		expect(onStallSkip).toHaveBeenCalledTimes(2);
		expect(restart).toHaveBeenCalledWith({ type: "decode" }, false);
	});

	it("hops quickly across a short buffer hole when buffered media is already waiting ahead", async () => {
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => "wait",
		});
		const spans = [
			[0, 120.0],
			[120.8, 240.0],
		];
		Object.defineProperties(media, {
			paused: { configurable: true, value: false },
			readyState: { configurable: true, value: 3 },
			buffered: {
				configurable: true,
				value: {
					length: spans.length,
					start: (i: number) => spans[i][0],
					end: (i: number) => spans[i][1],
				},
			},
		});
		media.currentTime = 120.0;
		await recovery.play();
		recovery.canPlay();

		// Freezes at the 0.8s buffer hole boundary; hops cleanly to 120.85s within 2s without reload.
		await vi.advanceTimersByTimeAsync(2000);
		expect(media.currentTime).toBeCloseTo(120.85, 2);
		expect(restart).not.toHaveBeenCalled();
	});

	it("completes restore when a seek snaps to a keyframe without re-issuing the seek", () => {
		media.currentTime = 100;
		recovery.handleError({ type: "network" });
		media.currentTime = 0;
		vi.advanceTimersByTime(1000);

		let actualTime = 0;
		const setTime = vi.fn((next: number) => {
			// Simulate browser holding old currentTime until seeked snaps to a keyframe.
			actualTime = next === 100 ? 0 : next;
		});
		Object.defineProperty(media, "currentTime", {
			configurable: true,
			get: () => actualTime,
			set: setTime,
		});

		// First canPlay issues restore seek to 100; stale currentTime keeps it pending.
		expect(recovery.canPlay()).toBe(false);
		expect(setTime).toHaveBeenCalledTimes(1);
		expect(setTime).toHaveBeenCalledWith(100);

		// Element completes seek snapped to keyframe at 97.5 (> 0.5s away from 100).
		actualTime = 97.5;
		media.dispatchEvent(new Event("seeked"));
		setTime.mockClear();

		expect(recovery.canPlay()).toBe(true);
		expect(setTime).not.toHaveBeenCalled();
		expect(recovery.isRecovering()).toBe(false);
		expect(media.currentTime).toBe(97.5);
	});

	it("keeps live playback in place when a waited-out stall resolves on its own", async () => {
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => "wait",
		});
		recovery.canPlay();

		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 100;
		await vi.advanceTimersByTimeAsync(9000);
		expect(restart).not.toHaveBeenCalled();

		// The data arrives and the element moves on by itself. The wait must not have left a
		// snapshot behind, or the next canPlay() would seek playback back to the stall point.
		Object.defineProperty(media, "readyState", { configurable: true, value: 4 });
		media.currentTime = 105;
		await vi.advanceTimersByTimeAsync(1000);
		expect(recovery.canPlay()).toBe(true);
		expect(media.currentTime).toBe(105);
		expect(recovery.getPosition()).toBe(105);
	});

	it("reads the first response when the stall triggers, not when the player is built", async () => {
		let response: "wait" | "reload" = "wait";
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			stallFirstResponse: () => response,
		});
		recovery.canPlay();

		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 100;
		// The engine behind the element can change between construction and the stall — the
		// Safari native HLS fallback has no retry policy to lean on, hls.js does.
		response = "reload";
		await vi.advanceTimersByTimeAsync(9000);
		expect(restart).toHaveBeenCalledOnce();
	});

	it("leaves a paused or still-loading video alone", async () => {
		Object.defineProperty(media, "paused", { configurable: true, value: true });
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		media.currentTime = 42;
		await vi.advanceTimersByTimeAsync(20000);
		expect(restart).not.toHaveBeenCalled();

		// Buffered enough: slow downloading is not a stall.
		Object.defineProperty(media, "paused", { configurable: true, value: false });
		Object.defineProperty(media, "readyState", { configurable: true, value: 4 });
		await vi.advanceTimersByTimeAsync(20000);
		expect(restart).not.toHaveBeenCalled();
	});

	it("does not trigger recovery when playback resumes after a long pause", async () => {
		recovery.dispose();
		recovery = createMediaRecovery({
			media: () => media,
			restart,
			onError,
			onRecovering,
			allowRefillSeek: () => true,
		});
		media.currentTime = 22;
		Object.defineProperties(media, {
			paused: { configurable: true, value: true },
			readyState: { configurable: true, value: 2 },
			buffered: {
				configurable: true,
				value: { length: 1, start: () => 0, end: () => 25 },
			},
		});
		recovery.canPlay();

		// Simulate a long paused stretch whose interval ticks never ran (throttled background tab).
		vi.setSystemTime(Date.now() + 60_000);
		recovery.pause();

		const seekTo = vi.spyOn(media, "currentTime", "set");
		Object.defineProperty(media, "paused", { configurable: true, value: false });
		await recovery.play();
		await vi.advanceTimersByTimeAsync(1000);

		expect(seekTo).not.toHaveBeenCalled();
		expect(restart).not.toHaveBeenCalled();
	});

	it("accepts current data and cancels recovery timeout without waiting for future frames", async () => {
		recovery.handleError({ type: "network" });
		await vi.advanceTimersByTimeAsync(1000);
		Object.defineProperty(media, "readyState", { configurable: true, value: 2 });
		expect(recovery.canPlay()).toBe(true);
		expect(recovery.isRecovering()).toBe(false);
		recovery.play();
		expect(media.play).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(120000);
		expect(restart).toHaveBeenCalledOnce();
		expect(onError).not.toHaveBeenCalled();
	});

	it("starts an attached source before canplay even when the browser does not preload", async () => {
		recovery.reset();
		Object.defineProperty(media, "readyState", { configurable: true, value: 0 });
		recovery.play();
		expect(media.play).not.toHaveBeenCalled();
		media.src = "https://media.example/episode.mp4";
		const playing = recovery.play();
		expect(media.play).toHaveBeenCalledOnce();
		await playing;
		expect(media.readyState).toBe(0);
		expect(recovery.isRecovering()).toBe(true);
	});

	it("does not issue repeated native play calls while a recovery is queued or running", () => {
		media.src = "https://media.example/episode.mp4";
		recovery.handleError({ type: "network" });
		recovery.play();
		expect(media.play).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		recovery.play();
		expect(restart).toHaveBeenCalledOnce();
		expect(media.play).not.toHaveBeenCalled();
	});

	it("retries network errors three times with backoff and then exposes the error", () => {
		recovery.handleError({ type: "network" });
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(999);
		expect(restart).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(restart).toHaveBeenCalledTimes(1);
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(2999);
		expect(restart).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1);
		expect(restart).toHaveBeenCalledTimes(2);
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(6000);
		expect(restart).toHaveBeenCalledTimes(3);
		recovery.handleError({ type: "network" });
		expect(onError).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenCalledWith({ type: "network" });
		expect(recovery.isFailed()).toBe(true);
		vi.advanceTimersByTime(120000);
		expect(restart).toHaveBeenCalledTimes(3);
	});

	it("also finishes when reload silently hangs without firing another media error", () => {
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(100001);
		expect(restart).toHaveBeenCalledTimes(3);
		expect(onError).toHaveBeenCalledOnce();
		expect(onError).toHaveBeenCalledWith({ type: "network" });
		expect(recovery.isRecovering()).toBe(false);
	});

	it("does not change the pending recovery strategy when another layer reports the same failure", () => {
		recovery.handleError({ type: "decode" });
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(1000);
		expect(restart).toHaveBeenCalledWith({ type: "decode" }, false);
		recovery.handleError({ type: "decode" });
		expect(onError).toHaveBeenCalledWith({ type: "decode" });
		expect(restart).toHaveBeenCalledOnce();
	});

	it("tries a decoder reset once and does not automatically retry unsupported or denied sources", () => {
		recovery.handleError({ type: "decode" });
		vi.advanceTimersByTime(1000);
		expect(restart).toHaveBeenCalledOnce();
		expect(restart).toHaveBeenCalledWith({ type: "decode" }, false);
		recovery.handleError({ type: "decode" });
		expect(onError).toHaveBeenLastCalledWith({ type: "decode" });
		recovery.reset();
		recovery.handleError({ type: "unsupported", retryable: false });
		expect(onError).toHaveBeenLastCalledWith({ type: "unsupported", retryable: false });
		recovery.reset();
		recovery.handleError({ type: "network", retryable: false });
		vi.advanceTimersByTime(60000);
		expect(restart).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenLastCalledWith({ type: "network", retryable: false });
	});

	it("does not seek a fresh source back to zero after it has started", () => {
		recovery.reset();
		recovery.setPosition(0.108);
		media.currentTime = 0;
		vi.mocked(media.pause).mockClear();
		expect(recovery.restoreMetadata()).toBe(true);
		expect(media.currentTime).toBe(0);
		expect(media.pause).not.toHaveBeenCalled();
	});

	it("restores position and speed, including a seek and pause received during recovery", () => {
		media.currentTime = 123.5;
		media.playbackRate = 1.5;
		recovery.play();
		recovery.handleError({ type: "network" });
		expect(recovery.getPosition()).toBe(123.5);
		media.currentTime = 0;
		media.playbackRate = 1;
		recovery.setPosition(150.25);
		recovery.setPlaybackRate(0.75);
		recovery.pause();
		expect(media.currentTime).toBe(0);
		expect(recovery.canPlay()).toBe(false);
		vi.advanceTimersByTime(1000);
		expect(recovery.canPlay()).toBe(true);
		expect(media.currentTime).toBe(150.25);
		expect(media.playbackRate).toBe(0.75);
		expect(media.play).toHaveBeenCalledTimes(1);
		expect(media.pause).toHaveBeenCalled();
		expect(recovery.isRecovering()).toBe(false);
	});

	it("keeps its retry budget after a brief success and resets it for an explicit local retry", () => {
		for (let attempt = 0; attempt < 3; attempt++) {
			recovery.handleError({ type: "network" });
			vi.advanceTimersByTime([1000, 3000, 6000][attempt]);
			recovery.canPlay();
		}
		media.currentTime = 210;
		recovery.handleError({ type: "network" });
		expect(onError).toHaveBeenCalledTimes(1);
		recovery.retry();
		expect(restart).toHaveBeenLastCalledWith({ type: "network" }, true);
		media.currentTime = 0;
		recovery.canPlay();
		expect(media.currentTime).toBe(210);
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(1000);
		expect(restart).toHaveBeenCalledTimes(5);
		expect(onError).toHaveBeenCalledTimes(1);
	});

	it("cancels queued recovery on source changes and releases timers on disposal", () => {
		media.currentTime = 70;
		recovery.handleError({ type: "network" });
		recovery.reset();
		expect(recovery.getPosition()).toBe(0);
		vi.advanceTimersByTime(120000);
		expect(restart).not.toHaveBeenCalled();
		recovery.handleError({ type: "network" });
		recovery.dispose();
		vi.advanceTimersByTime(120000);
		expect(restart).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("ignores an old asynchronous reload rejection after switching source", async () => {
		let rejectReload: (error: Error) => void = () => undefined;
		restart.mockReturnValue(
			new Promise<void>((_resolve, reject) => {
				rejectReload = reject;
			}),
		);
		recovery.handleError({ type: "network" });
		vi.advanceTimersByTime(1000);
		recovery.reset();
		rejectReload(new Error("old request"));
		await Promise.resolve();
		vi.advanceTimersByTime(120000);
		expect(restart).toHaveBeenCalledTimes(1);
		expect(onError).not.toHaveBeenCalled();
	});

	it("skips redundant playbackRate writes when the element is already at the target rate", () => {
		let currentRate = 1;
		const rateSetter = vi.fn((next: number) => {
			currentRate = next;
		});
		Object.defineProperty(media, "playbackRate", {
			get: () => currentRate,
			set: rateSetter,
			configurable: true,
		});
		recovery.setPlaybackRate(1);
		expect(rateSetter).not.toHaveBeenCalled();
		recovery.setPlaybackRate(1.5);
		expect(rateSetter).toHaveBeenCalledExactlyOnceWith(1.5);
		recovery.setPlaybackRate(1.5);
		expect(rateSetter).toHaveBeenCalledTimes(1);
	});

	it("ignores media aborts from source changes and classifies native network/decoder failures", () => {
		const error = (code: number) => ({ code, message: "test" }) as MediaError;
		expect(nativeMediaError(error(1))).toBeUndefined();
		expect(nativeMediaError(null)).toBeUndefined();
		expect(nativeMediaError(error(2))).toEqual({ type: "network" });
		expect(nativeMediaError(error(3))).toEqual({ type: "decode" });
		expect(nativeMediaError(error(4))).toEqual({ type: "unsupported", retryable: false });
	});

	it("nudges past a leading PTS gap when buffered media starts after 0s and readyState stays at HAVE_METADATA", () => {
		recovery.reset();
		media.currentTime = 0;
		Object.defineProperties(media, {
			readyState: { configurable: true, value: 1 },
			buffered: {
				configurable: true,
				value: { length: 1, start: () => 0.4, end: () => 25 },
			},
		});

		expect(recovery.nudgeInitialFrame()).toBe(true);
		expect(media.currentTime).toBeCloseTo(0.45, 2);
		// Bounded to one nudge per target so it cannot loop.
		media.currentTime = 0;
		expect(recovery.nudgeInitialFrame()).toBe(false);
	});

	it("wakes a sleeping decoder when buffered data sits at HAVE_METADATA for over 1.2s", () => {
		recovery.reset();
		media.currentTime = 0;
		Object.defineProperties(media, {
			readyState: { configurable: true, value: 1 },
			duration: { configurable: true, value: 600 },
			buffered: {
				configurable: true,
				value: { length: 1, start: () => 0, end: () => 20 },
			},
		});

		// First observation starts the grace timer without seeking immediately.
		expect(recovery.nudgeInitialFrame()).toBe(false);
		expect(media.currentTime).toBe(0);

		vi.setSystemTime(Date.now() + 1300);
		expect(recovery.nudgeInitialFrame()).toBe(true);
		expect(media.currentTime).toBeCloseTo(0.05, 2);
	});
});

describe("probeSourceReachability", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("treats any HTTP answer, including a rejection status, as reachable", async () => {
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 403 })));
		await expect(probeSourceReachability("https://media.example/episode.mp4")).resolves.toBe(
			false,
		);
	});

	it("treats a failed request as unreachable", async () => {
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
		await expect(probeSourceReachability("https://media.example/episode.mp4")).resolves.toBe(
			true,
		);
	});
});

describe("probeSourceCors", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("reports allowed when a preflight-free cors-mode GET succeeds", async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);

		await expect(probeSourceCors("https://media.example/episode.mp4")).resolves.toBe("allowed");
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(fetchMock).toHaveBeenCalledWith(
			"https://media.example/episode.mp4",
			expect.objectContaining({
				method: "GET",
				mode: "cors",
			}),
		);
		const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
		expect(init?.headers).toBeUndefined();
	});

	it("reports denied when CORS fails but the host answers without CORS", async () => {
		const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
			if (init?.mode === "cors") {
				throw new TypeError("Failed to fetch");
			}
			return new Response(null, { status: 403 });
		});
		vi.stubGlobal("fetch", fetchMock);

		await expect(probeSourceCors("https://media.example/episode.mp4")).resolves.toBe("denied");
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(fetchMock).toHaveBeenLastCalledWith(
			"https://media.example/episode.mp4",
			expect.objectContaining({ method: "HEAD", mode: "no-cors" }),
		);
	});

	it("reports unreachable when both requests fail", async () => {
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
		await expect(probeSourceCors("https://media.example/episode.mp4")).resolves.toBe(
			"unreachable",
		);
	});
});
