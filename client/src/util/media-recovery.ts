import type { MediaPlayerError } from "@/components/composables/media-player";
import { mediaBufferWindow } from "./media-buffer";
import { createMediaSeek } from "./media-seek";

const NETWORK_RETRY_DELAYS_MS = [1000, 3000, 6000];
const RECOVERY_TIMEOUT_MS = 30000;
/**
 * A stall is playback that stops advancing: the element is neither paused nor seeking, but
 * has too little buffered to continue. Bad ranges survive seeks — a browser will not
 * re-fetch what it already buffered — so recovery has to fetch the same spot again.
 */
const STALL_TRIGGER_MS = 8000;
const STALL_CHECK_INTERVAL_MS = 1000;
/**
 * When the playhead freezes right at a buffered-range edge with valid buffered media
 * waiting across a short gap (common in remuxed HLS/DASH/MP4 streams), jump cleanly into
 * the next buffered range after 1.5s instead of freezing for 16-24s on the full ladder.
 */
const HOLE_JUMP_STALL_MS = 1500;
const HOLE_EDGE_AHEAD_MAX_SECONDS = 0.25;
const HOLE_MAX_GAP_SECONDS = 3.0;
const HOLE_LANDING_OFFSET_SECONDS = 0.05;
const REFILL_LOW_SECONDS = 1;
const REFILL_RESUME_SECONDS = 2.5;
const REFILL_STALL_MS = 2000;
/** Inside the room sync's 0.3s dead band, so a nudge is invisible and never fought over. */
const STALL_NUDGE_SECONDS = 0.3;
/** Last resort for a source genuinely missing this region; the viewer is told about it. */
const STALL_SKIP_SECONDS = 3;
/** Wider than a nudge, so a nudged playhead still counts as "the same spot". */
const STALL_POSITION_EPSILON = 0.5;
/** Below this, a restore seek is a needless pause/audio flush on an already-playing source. */
const RESTORE_SEEK_TOLERANCE_SECONDS = 0.25;

interface PlaybackSnapshot {
	position: number;
	rate: number;
}

interface MediaRecoveryOptions {
	media: () => HTMLVideoElement | undefined;
	restart: (error: MediaPlayerError, manual: boolean) => void | Promise<void>;
	onRecovering: () => void;
	onError: (error: MediaPlayerError) => void;
	/**
	 * What the first trigger of a silent stall does, read at that moment rather than at
	 * construction: one player can have an engine-level retry for one source and not for
	 * another (HlsPlayer's Safari native fallback bypasses hls.js entirely).
	 *
	 * `"wait"` is for engines with their own stall watchdog and load retries (hls.js): nothing
	 * is buffered ahead, so the stall is throughput or append speed, and rebuilding would
	 * re-fetch the same region under the same conditions — for MSE it also tears down the audio
	 * SourceBuffer, which is audible on slow machines. `"reload"` (the default) reloads through
	 * restart(), which is what a source with no engine-level retry needs.
	 */
	stallFirstResponse?: () => "wait" | "reload";
	/** Progressive VOD only. Segmented engines and live edges own their recovery. */
	allowRefillSeek?: () => boolean;
	/** Called after the ladder had to move the playhead; the UI reports the jump. */
	onStallSkip?: (skippedSeconds: number) => void;
}

/** A failed request must not turn into an endless reload loop for an expired or broken source. */
export function createMediaRecovery(options: MediaRecoveryOptions) {
	const seek = createMediaSeek(options.media);
	let phase: "loading" | "ready" | "scheduled" | "recovering" | "failed" | "disposed" = "loading";
	let desiredPlaying = false;
	let snapshot: PlaybackSnapshot | undefined = { position: 0, rate: 1 };
	let restoredSeekPosition: number | null = null;
	let networkAttempts = 0;
	let decodeAttempts = 0;
	let generation = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let lastError: MediaPlayerError = { type: "network" };
	let stallWatch: ReturnType<typeof setInterval> | undefined;
	let refill: "idle" | "depleted" | "tried" = "idle";
	let lastStallPosition = -1;
	let lastStallProgressAt = 0;
	let stallAnchor: number | null = null;
	let stallAttemptsAtAnchor = 0;
	let lastHoleJumpTarget: number | null = null;
	let lastHoleJumpAt = 0;
	let lastInitialNudgeTarget: number | null = null;
	let bufferedWithoutFrameSince: number | null = null;

	function clearTimer() {
		if (timer !== undefined) {
			clearTimeout(timer);
			timer = undefined;
		}
	}

	function capture() {
		if (snapshot) {
			return;
		}
		const media = options.media();
		snapshot = {
			position: Number.isFinite(media?.currentTime) ? Math.max(0, media!.currentTime) : 0,
			rate: media?.playbackRate ?? 1,
		};
		restoredSeekPosition = null;
	}

	function reset() {
		generation++;
		seek.reset();
		clearTimer();
		stopStallWatch();
		refill = "idle";
		stallAnchor = null;
		stallAttemptsAtAnchor = 0;
		lastHoleJumpTarget = null;
		lastHoleJumpAt = 0;
		lastInitialNudgeTarget = null;
		bufferedWithoutFrameSince = null;
		networkAttempts = 0;
		decodeAttempts = 0;
		lastError = { type: "network" };
		snapshot = { position: 0, rate: options.media()?.playbackRate ?? 1 };
		restoredSeekPosition = null;
		phase = "loading";
	}

	function fail(error: MediaPlayerError) {
		clearTimer();
		stopStallWatch();
		phase = "failed";
		options.onError(error);
	}

	function runRecovery(manual: boolean) {
		clearTimer();
		seek.reset();
		restoredSeekPosition = null;
		phase = "recovering";
		const currentGeneration = generation;
		// Some browsers never send another error after load(). Bound that attempt too.
		timer = setTimeout(() => {
			timer = undefined;
			handleError(lastError);
		}, RECOVERY_TIMEOUT_MS);
		try {
			Promise.resolve(options.restart(lastError, manual)).catch(() => {
				if (generation === currentGeneration && phase !== "disposed") {
					handleError(lastError);
				}
			});
		} catch {
			handleError(lastError);
		}
	}

	function handleError(error: MediaPlayerError) {
		if (phase === "disposed" || phase === "failed") {
			return;
		}
		capture();
		if (error.retryable === false || !["network", "decode"].includes(error.type)) {
			lastError = error;
			fail(error);
			return;
		}
		// A native media error and an hls.js error may describe the same failed request.
		if (phase === "scheduled") {
			return;
		}
		lastError = error;
		clearTimer();
		let delay: number | undefined;
		if (error.type === "network") {
			delay = NETWORK_RETRY_DELAYS_MS[networkAttempts++];
		} else if (decodeAttempts++ === 0) {
			delay = 1000;
		}
		if (delay === undefined) {
			fail(error);
			return;
		}
		phase = "scheduled";
		options.onRecovering();
		timer = setTimeout(() => runRecovery(false), delay);
	}

	function retry() {
		if (phase === "disposed") {
			return;
		}
		generation++;
		capture();
		networkAttempts = 0;
		decodeAttempts = 0;
		options.onRecovering();
		runRecovery(true);
	}

	function stopStallWatch() {
		if (stallWatch !== undefined) {
			clearInterval(stallWatch);
			stallWatch = undefined;
		}
	}

	/**
	 * A progressive download can refill while the element keeps waiting for a much
	 * deeper buffer. Re-select the same frame once, only after observing a real
	 * depletion and refill. Keep the regular stall deadline if the seek is ignored.
	 */
	function tryRefilledFrame(media: HTMLVideoElement) {
		if (
			!desiredPlaying ||
			refill === "tried" ||
			media.readyState !== 2 ||
			media.error ||
			media.ended ||
			media.playbackRate <= 0 ||
			seek.pending() ||
			!Number.isFinite(media.duration) ||
			media.currentTime <= 0 ||
			!options.allowRefillSeek?.()
		) {
			return false;
		}
		const ahead = mediaBufferWindow(media).ahead;
		if (ahead === null) {
			return false;
		}
		if (ahead < REFILL_LOW_SECONDS) {
			refill = "depleted";
		}
		if (
			refill !== "depleted" ||
			ahead < REFILL_RESUME_SECONDS * Math.max(1, media.playbackRate) ||
			Date.now() - lastStallProgressAt < REFILL_STALL_MS
		) {
			return false;
		}
		refill = "tried";
		try {
			const position = media.currentTime;
			media.currentTime = position;
			return media.seeking;
		} catch {
			return false;
		}
	}

	function noteStallProgress(media: HTMLVideoElement) {
		// Seeking or transient HAVE_FUTURE_DATA can occur without a single new frame.
		if (refill !== "tried" || Math.abs(media.currentTime - lastStallPosition) > 0.05) {
			refill = "idle";
		}
		lastStallPosition = media.currentTime;
		lastStallProgressAt = Date.now();
	}

	/**
	 * Playback that stops advancing is the one failure an error handler never sees: the
	 * element keeps "playing" a buffered range it cannot decode, or one with a hole.
	 */
	/**
	 * If playback has frozen right on the edge of a buffered hole while valid buffered frames
	 * are already waiting across the gap, hop straight into the next buffered range instead
	 * of stalling for 16-24 seconds. Returns `"waiting"` when a hole is present but the
	 * grace period has not elapsed yet so callers do not reset the stall timer.
	 */
	function checkBufferHole(media: HTMLVideoElement): "none" | "waiting" | "jumped" {
		if (
			!desiredPlaying ||
			media.paused ||
			media.seeking ||
			media.error ||
			media.ended ||
			media.playbackRate <= 0 ||
			seek.pending()
		) {
			return "none";
		}
		const win = mediaBufferWindow(media);
		if (
			win.ahead === null ||
			win.ahead > HOLE_EDGE_AHEAD_MAX_SECONDS ||
			win.gap === null ||
			win.gap <= 0 ||
			win.gap > HOLE_MAX_GAP_SECONDS ||
			win.nextStart === null
		) {
			return "none";
		}
		const now = Date.now();
		if (now - lastStallProgressAt < HOLE_JUMP_STALL_MS) {
			return "waiting";
		}
		const target = win.nextStart + HOLE_LANDING_OFFSET_SECONDS;
		if (
			lastHoleJumpTarget !== null &&
			Math.abs(target - lastHoleJumpTarget) < 0.25 &&
			now - lastHoleJumpAt < STALL_TRIGGER_MS
		) {
			return "none";
		}
		lastHoleJumpTarget = target;
		lastHoleJumpAt = now;
		noteStallProgress(media);
		seek.seek(target);
		if (!seek.pending()) {
			Promise.resolve(media.play()).catch(() => undefined);
		}
		return "jumped";
	}

	function startStallWatch() {
		if (stallWatch !== undefined) {
			return;
		}
		const media = options.media();
		if (media) {
			noteStallProgress(media);
		}
		stallWatch = setInterval(() => {
			const current = options.media();
			if (!current || phase !== "ready") {
				return;
			}
			// Background tabs buffer slowly; that is not a stall the viewer can see.
			if (typeof document !== "undefined" && document.hidden) {
				noteStallProgress(current);
				return;
			}
			if (current.paused || current.seeking) {
				noteStallProgress(current);
				return;
			}
			if (Math.abs(current.currentTime - lastStallPosition) > 0.05) {
				noteStallProgress(current);
			}
			// Even when the browser still reports readyState >= 3, a playhead stuck right
			// before a real buffer hole with buffered data across the gap needs a fast hop.
			const holeState = checkBufferHole(current);
			if (holeState !== "none") {
				return;
			}
			if (current.readyState >= 3) {
				noteStallProgress(current);
				return;
			}
			if (tryRefilledFrame(current)) {
				return;
			}
			if (Date.now() - lastStallProgressAt < STALL_TRIGGER_MS) {
				return;
			}
			recoverFromStall(current);
		}, STALL_CHECK_INTERVAL_MS);
	}

	/**
	 * One rung per attempt: fetch the same region again, then nudge past the bad spot, and
	 * only skip once the source itself is missing the region (which the viewer is told).
	 */
	function recoverFromStall(media: HTMLVideoElement) {
		const position = media.currentTime;
		const sameSpot =
			stallAnchor !== null && Math.abs(position - stallAnchor) <= STALL_POSITION_EPSILON;
		stallAttemptsAtAnchor = sameSpot ? stallAttemptsAtAnchor + 1 : 1;
		stallAnchor = position;
		noteStallProgress(media);
		if (stallAttemptsAtAnchor === 1) {
			// The first trigger never touches the pipeline on its own: with nothing buffered
			// ahead, only a source whose engine cannot retry is worth reloading here. A snapshot
			// is taken only for that reload — a waited-out stall that resolves by itself must not
			// leave one behind, or the next canPlay() would seek back to it.
			if ((options.stallFirstResponse?.() ?? "reload") === "reload") {
				capture();
				runRecovery(false);
			}
			return;
		}
		if (stallAttemptsAtAnchor >= 5) {
			handleError({ type: "decode" });
			return;
		}
		const skipped = stallAttemptsAtAnchor === 2 ? STALL_NUDGE_SECONDS : STALL_SKIP_SECONDS;
		seek.seek(position + skipped);
		if (!seek.pending()) {
			Promise.resolve(media.play()).catch(() => undefined);
		}
		if (stallAttemptsAtAnchor >= 3) {
			options.onStallSkip?.(STALL_SKIP_SECONDS);
		}
	}

	function restoreMetadata(): boolean {
		const media = options.media();
		if (!media || media.readyState < 1 || ["scheduled", "failed", "disposed"].includes(phase)) {
			return false;
		}
		if (!snapshot) {
			return true;
		}
		const position =
			Number.isFinite(media.duration) && media.duration > 0
				? Math.min(snapshot.position, Math.max(0, media.duration - 0.1))
				: snapshot.position;
		try {
			// A fresh source is already at its start. Seeking a fraction of a second back after
			// the element has begun playing pauses and flushes the audio pipeline, which is
			// audible as a stutter at the opening. A real recovery position is still restored.
			if (
				snapshot.position > 0.1 &&
				Math.abs(media.currentTime - position) > RESTORE_SEEK_TOLERANCE_SECONDS &&
				restoredSeekPosition !== position
			) {
				seek.seek(position);
				restoredSeekPosition = position;
			}
			if (media.playbackRate !== snapshot.rate) {
				media.playbackRate = snapshot.rate;
			}
			return true;
		} catch {
			// Safari can reject a seek until the first playable range is available.
			// canplay will retry the restoration after loadedmetadata.
			return false;
		}
	}

	/**
	 * Resolves the "buffered data exists, yet screen stays black with readyState < 2" stall:
	 * 1. Leading PTS gap: remuxed HLS/MKV/MP4 streams often start their first keyframe slightly
	 *    after 0s (e.g. buffered = [0.35, 25.0] while currentTime = 0), leaving the decoder stuck
	 *    at HAVE_METADATA forever. Hopping directly onto `nextStart + 0.05` decodes frame 0.
	 * 2. Decoder sleep at currentTime: some browsers buffer ahead while paused or freshly loaded
	 *    at HAVE_METADATA without decoding a frame until nudged. One bounded micro-seek wakes it.
	 */
	function nudgeInitialFrame(): boolean {
		const media = options.media();
		if (
			!media ||
			phase === "scheduled" ||
			phase === "failed" ||
			phase === "disposed" ||
			media.error ||
			media.seeking ||
			seek.pending() ||
			media.readyState >= 2 ||
			media.readyState < 1
		) {
			if (media && media.readyState >= 2) {
				bufferedWithoutFrameSince = null;
			}
			return false;
		}
		const win = mediaBufferWindow(media);
		if (
			win.ahead === 0 &&
			win.nextStart !== null &&
			win.gap !== null &&
			win.gap > 0 &&
			win.gap <= HOLE_MAX_GAP_SECONDS
		) {
			const target = win.nextStart + HOLE_LANDING_OFFSET_SECONDS;
			if (
				lastInitialNudgeTarget !== null &&
				Math.abs(target - lastInitialNudgeTarget) < 0.05
			) {
				return false;
			}
			lastInitialNudgeTarget = target;
			bufferedWithoutFrameSince = null;
			try {
				media.currentTime = target;
				return true;
			} catch {
				return false;
			}
		}
		if (win.ahead !== null && win.ahead >= 0.5) {
			const now = Date.now();
			if (bufferedWithoutFrameSince === null) {
				bufferedWithoutFrameSince = now;
				return false;
			}
			if (now - bufferedWithoutFrameSince < 1200) {
				return false;
			}
			const maxPos =
				Number.isFinite(media.duration) && media.duration > 0
					? Math.max(0, media.duration - 0.1)
					: media.currentTime + 0.05;
			const target = Math.min(media.currentTime + 0.05, maxPos);
			if (
				lastInitialNudgeTarget !== null &&
				Math.abs(target - lastInitialNudgeTarget) < 0.02
			) {
				return false;
			}
			lastInitialNudgeTarget = target;
			bufferedWithoutFrameSince = null;
			try {
				media.currentTime = target;
				return true;
			} catch {
				return false;
			}
		}
		bufferedWithoutFrameSince = null;
		return false;
	}

	function canPlay(): boolean {
		if (
			phase === "scheduled" ||
			phase === "failed" ||
			phase === "disposed" ||
			(options.media()?.readyState ?? 0) < 2
		) {
			return false;
		}
		if (!restoreMetadata() || !seek.ready()) {
			return false;
		}
		snapshot = undefined;
		restoredSeekPosition = null;
		bufferedWithoutFrameSince = null;
		clearTimer();
		phase = "ready";
		startStallWatch();
		// Read the latest requested state, including pauses received during the retry delay.
		// The room's ready handler applies playback and handles browser autoplay restrictions;
		// a dropped play() there is recovered by the room's periodic self-heal tick instead.
		if (!desiredPlaying) {
			options.media()?.pause();
		}
		return true;
	}

	function play(userInitiated = false): void | Promise<void> {
		desiredPlaying = true;
		const media = options.media();
		// Resuming after a long pause must start a fresh stall clock: the previous pump may
		// have been stale for minutes, which would trigger an immediate refill seek or reload
		// before the element has had a chance to decode the first resumed frame.
		refill = "idle";
		lastStallProgressAt = Date.now();
		if (media && Number.isFinite(media.currentTime)) {
			lastStallPosition = media.currentTime;
		}
		const hasSource = !!(media?.currentSrc || media?.getAttribute("src") || media?.srcObject);
		// Mobile browsers may ignore preload until play() is called. Start an attached source
		// in the caller's user gesture and let autoplay rejections reach the room's unblock UI.
		if (
			(!seek.pending() || userInitiated) &&
			(phase === "ready" || (phase === "loading" && hasSource))
		) {
			return media?.play();
		}
	}

	function pause() {
		refill = "idle";
		desiredPlaying = false;
		options.media()?.pause();
	}

	function getPosition() {
		return snapshot?.position ?? options.media()?.currentTime ?? 0;
	}

	function setPosition(position: number) {
		refill = "idle";
		if (!Number.isFinite(position) || position < 0) {
			return;
		}
		if (snapshot) {
			snapshot.position = position;
			restoredSeekPosition = null;
			return;
		}
		const media = options.media();
		if (media) {
			seek.seek(position);
		}
	}

	/**
	 * Immediately seek the underlying element through the single shared seek-hold instance,
	 * clearing any pending load snapshot so a subsequent `canplay` cannot snap back.
	 */
	function seekNow(position: number) {
		refill = "idle";
		if (!Number.isFinite(position) || position < 0) {
			return;
		}
		const media = options.media();
		if (!media) {
			return;
		}
		seek.seek(position);
		if (snapshot) {
			snapshot = undefined;
			restoredSeekPosition = null;
		}
	}

	function setPlaybackRate(rate: number) {
		if (snapshot) {
			snapshot.rate = rate;
		}
		const media = options.media();
		if (media && media.playbackRate !== rate) {
			media.playbackRate = rate;
		}
	}

	function dispose() {
		generation++;
		phase = "disposed";
		restoredSeekPosition = null;
		clearTimer();
		stopStallWatch();
	}

	return {
		reset,
		retry,
		handleError,
		restoreMetadata,
		nudgeInitialFrame,
		canPlay,
		play,
		pause,
		getPosition,
		setPosition,
		seekNow,
		setPlaybackRate,
		dispose,
		isRecovering: () => ["loading", "scheduled", "recovering"].includes(phase),
		isRetrying: () => phase === "scheduled" || phase === "recovering",
		isSeeking: () => seek.pending() || (options.media()?.seeking ?? false),
		isFailed: () => phase === "failed",
	};
}

const SOURCE_PROBE_TIMEOUT_MS = 6000;

export type SourceCorsProbeResult = "allowed" | "denied" | "unreachable";

/**
 * Answers whether this device can reach the source at all. Chrome reports MEDIA_ERR_SRC_NOT_SUPPORTED
 * both for formats it cannot decode and for hosts it cannot resolve or connect to (blocked network,
 * dead proxy), hiding the difference. A no-cors HEAD request separates them: any HTTP response —
 * including 403 — proves the host is reachable, while a rejected request proves it is not.
 */
export async function probeSourceReachability(url: string): Promise<boolean> {
	// AbortSignal.timeout is not available everywhere (jsdom, older Safari), and an expired
	// probe must not hang the error message.
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), SOURCE_PROBE_TIMEOUT_MS);
	try {
		await fetch(url, {
			method: "HEAD",
			mode: "no-cors",
			cache: "no-store",
			signal: controller.signal,
		});
		return false;
	} catch {
		return true;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Asks the network whether MEDIA_ERR_SRC_NOT_SUPPORTED was really caused by missing CORS
 * headers. A cors-mode ranged GET mirrors the video element's request: if it resolves, the
 * host allows cross-origin reads and the code 4 is a format/decode failure instead. If it
 * rejects while a no-cors request succeeds, the host is reachable but refuses this page
 * cross-origin access, so dropping crossorigin can still make playback work.
 */
export async function probeSourceCors(
	url: string,
	referrerPolicy?: ReferrerPolicy,
): Promise<SourceCorsProbeResult> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), SOURCE_PROBE_TIMEOUT_MS);
	try {
		try {
			// Use a CORS-safelisted simple GET (no Range header) so JS fetch never triggers an
			// OPTIONS preflight that CDNs without Access-Control-Allow-Headers: range reject.
			const response = await fetch(url, {
				method: "GET",
				mode: "cors",
				cache: "no-store",
				credentials: "omit",
				referrerPolicy,
				signal: controller.signal,
			});
			const body = response.body;
			if (body) {
				void body.cancel().catch(() => undefined);
			}
			controller.abort();
			return "allowed";
		} catch {
			// A CORS rejection and a network failure both reject; ask again without CORS.
		}
		try {
			await fetch(url, {
				method: "HEAD",
				mode: "no-cors",
				cache: "no-store",
				credentials: "omit",
				referrerPolicy,
				signal: controller.signal,
			});
			return "denied";
		} catch {
			return "unreachable";
		}
	} finally {
		clearTimeout(timer);
	}
}

/** Aborts caused by source changes are expected; unsupported formats should not be retried. */
export function nativeMediaError(error: MediaError | null): MediaPlayerError | undefined {
	switch (error?.code) {
		case 1:
			return undefined;
		case 2:
			return { type: "network" };
		case 3:
			return { type: "decode" };
		case 4:
			return { type: "unsupported", retryable: false };
		default:
			return undefined;
	}
}
