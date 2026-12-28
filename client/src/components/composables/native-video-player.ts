import type { Ref } from "vue";
import type { AudioEqPreset } from "@/stores/settings";
import { sameTimeRanges, snapshotTimeRanges } from "@/util/media-buffer";
import { createMediaLoadingState, type MediaLoadingState } from "@/util/media-loading-state";
import { createMediaRecovery, nativeMediaError } from "@/util/media-recovery";
import { isUsableDuration } from "@/util/video-length";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { i18n } from "@/i18n";
import { useMediaAudioBoost } from "./media-audio-boost";
import type { MediaPlayerError } from "./media-player";

export interface NativeVideoEventCallbacks {
	onReady: () => void;
	onPlaying: () => void;
	onPaused: () => void;
	onBuffering: () => void;
	onError: (error: MediaPlayerError) => void;
	onEnd: () => void;
	onDuration: (duration: number) => void;
	onBufferProgress: (progress: number) => void;
	onBufferSpans: (spans: TimeRanges) => void;
	onLoadingState: (state: MediaLoadingState) => void;
}

export interface UseNativeVideoPlayerOptions {
	videoElem: Readonly<Ref<HTMLVideoElement | undefined>>;
	events: NativeVideoEventCallbacks;
	isAudioOnly: () => boolean;
	restart: (error: MediaPlayerError, manual: boolean) => void | Promise<void>;
	stallFirstResponse?: () => "wait" | "reload";
	allowRefillSeek?: () => boolean;
	/** Invoked when a fatal recovery error fires, before emitting `error`. */
	onFatalError?: (error: MediaPlayerError) => void;
	/** Invoked when `recovery.canPlay()` accepts readiness, before emitting `ready`. */
	onReadyAccepted?: () => void;
	/** Optional hook run before `recovery.canPlay()` inside `onReady()`. */
	beforeCanPlay?: () => void;
	/** Optional override for `<video @error>` (e.g. DirectPlayer CORS fallback). */
	handleNativeError?: () => void;
	/** Optional extra condition checked in `onProgress` to re-run readiness. */
	isPendingReady?: () => boolean;
}

const AVAILABLE_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const BUFFER_POLL_INTERVAL_MS = 1000;

interface AudioTrackLike {
	enabled: boolean;
}

interface MediaElementWithAudioTracks extends HTMLVideoElement {
	audioTracks?: {
		length: number;
		[index: number]: AudioTrackLike | undefined;
	};
}

/**
 * Some browsers leave every audio track of a multi-track source enabled at once, mixing
 * them together on playback. Keep the first enabled track and turn the duplicates off.
 */
function enforceSingleAudioTrack(video: HTMLVideoElement | undefined) {
	const tracks = (video as MediaElementWithAudioTracks | undefined)?.audioTracks;
	if (!tracks || tracks.length <= 1) {
		return;
	}
	let kept = false;
	for (let i = 0; i < tracks.length; i++) {
		const track = tracks[i];
		if (!track) {
			continue;
		}
		if (!kept && track.enabled) {
			kept = true;
			continue;
		}
		if (track.enabled) {
			track.enabled = false;
		}
	}
}

/**
 * Shared HTML5 `<video>` driver controller for Direct, HLS, and DASH players.
 *
 * Centralizes recovery, seek-hold, loading state, Web Audio boost/EQ, playback rate,
 * pitch preservation, buffered-range reporting, and standard media event filtering so
 * the three native players stay thin source drivers and never diverge on lifecycle edge cases.
 */
export function useNativeVideoPlayer(options: UseNativeVideoPlayerOptions) {
	const { videoElem, events } = options;
	const audioBoost = useMediaAudioBoost(videoElem);
	let lastReportedSpans: TimeRanges | null = null;
	let lastReportedPercent: number | null = null;
	let bufferPollTimer: ReturnType<typeof setInterval> | undefined;

	function reportBuffer(force = false) {
		const video = videoElem.value;
		if (!video) {
			return;
		}
		const snapshot = snapshotTimeRanges(video.buffered);
		const duration = video.duration;
		let bufferedTotal = 0;
		for (let i = 0; i < snapshot.length; i++) {
			bufferedTotal += snapshot.end(i) - snapshot.start(i);
		}
		const bufferedPercentage =
			Number.isFinite(duration) && duration > 0 ? Math.min(1, bufferedTotal / duration) : 0;
		const spansChanged = force || !sameTimeRanges(lastReportedSpans, snapshot);
		const percentChanged =
			force ||
			lastReportedPercent === null ||
			Math.abs(lastReportedPercent - bufferedPercentage) > 0.002;
		if (!spansChanged && !percentChanged) {
			return;
		}
		lastReportedSpans = snapshot;
		lastReportedPercent = bufferedPercentage;
		events.onBufferSpans(snapshot);
		events.onBufferProgress(bufferedPercentage);
	}

	function onFullscreenChange() {
		reportBuffer(true);
	}

	function ensureBufferPoll() {
		if (bufferPollTimer !== undefined) {
			return;
		}
		if (typeof document !== "undefined") {
			document.addEventListener("fullscreenchange", onFullscreenChange);
		}
		bufferPollTimer = setInterval(() => {
			if (typeof document !== "undefined" && document.hidden) {
				return;
			}
			recovery.nudgeInitialFrame();
			reportBuffer(false);
		}, BUFFER_POLL_INTERVAL_MS);
	}

	function stopBufferPoll() {
		if (bufferPollTimer !== undefined) {
			clearInterval(bufferPollTimer);
			bufferPollTimer = undefined;
		}
		if (typeof document !== "undefined") {
			document.removeEventListener("fullscreenchange", onFullscreenChange);
		}
		lastReportedSpans = null;
		lastReportedPercent = null;
	}

	const loadingState = createMediaLoadingState({
		media: () => videoElem.value,
		onChange: state => events.onLoadingState(state),
		isAudioOnly: options.isAudioOnly,
	});

	const recovery = createMediaRecovery({
		media: () => videoElem.value,
		restart: options.restart,
		onRecovering: () => {
			loadingState.reset();
			events.onBuffering();
		},
		stallFirstResponse: options.stallFirstResponse,
		allowRefillSeek: options.allowRefillSeek,
		onStallSkip: seconds => {
			toast.add({
				style: ToastStyle.Neutral,
				content: i18n.global.t("player.recovery.skipped", { seconds }),
				duration: 6000,
			});
		},
		onError: error => {
			loadingState.stop();
			options.onFatalError?.(error);
			events.onError(error);
		},
	});

	function play(userInitiated = false) {
		return recovery.play(userInitiated);
	}

	function pause() {
		recovery.pause();
	}

	function setVolume(volume: number) {
		if (!videoElem.value) {
			console.error("player not ready");
			return;
		}
		videoElem.value.volume = volume / 100;
	}

	function getPosition() {
		return recovery.getPosition();
	}

	function setPosition(position: number) {
		recovery.setPosition(position);
	}

	function getAvailablePlaybackRates(): number[] {
		return [...AVAILABLE_PLAYBACK_RATES];
	}

	function getPlaybackRate(): number {
		if (!videoElem.value) {
			console.error("player not ready");
			return 1;
		}
		return videoElem.value.playbackRate;
	}

	async function setPlaybackRate(rate: number): Promise<void> {
		recovery.setPlaybackRate(rate);
	}

	/**
	 * The sync engine's micro corrections play the element resampled, which is cleaner than
	 * the time-stretch warp close to 1.0. Returns false when the element lacks `preservesPitch`.
	 */
	function setPreservesPitch(preserve: boolean): boolean {
		const video = videoElem.value;
		if (!video || !("preservesPitch" in video)) {
			return false;
		}
		video.preservesPitch = preserve;
		return video.preservesPitch === preserve;
	}

	function setAudioBoost(boost: number): void {
		audioBoost.setBoost(boost);
	}

	function setAudioEq(preset: AudioEqPreset): void {
		audioBoost.setEq(preset);
	}

	function onLoadedMetadata() {
		ensureBufferPoll();
		enforceSingleAudioTrack(videoElem.value);
		recovery.restoreMetadata();
		recovery.nudgeInitialFrame();
		reportBuffer(true);
	}

	function onReady() {
		ensureBufferPoll();
		options.beforeCanPlay?.();
		if (recovery.canPlay()) {
			options.onReadyAccepted?.();
			events.onReady();
		}
		reportBuffer(false);
	}

	function onPlaying() {
		if (
			recovery.isFailed() ||
			((recovery.isRecovering() || recovery.isSeeking()) && !recovery.canPlay())
		) {
			return;
		}
		ensureBufferPoll();
		enforceSingleAudioTrack(videoElem.value);
		events.onPlaying();
		reportBuffer(false);
	}

	function onPaused() {
		if (!recovery.isRecovering() && !recovery.isFailed()) {
			events.onPaused();
		}
	}

	function onBuffering() {
		if (!recovery.isFailed()) {
			events.onBuffering();
		}
	}

	function onStalled() {
		// stalled only describes download activity; playback may still have plenty of buffer.
		if (videoElem.value && !videoElem.value.paused && videoElem.value.readyState < 3) {
			onBuffering();
		}
	}

	function onProgress() {
		ensureBufferPoll();
		recovery.nudgeInitialFrame();
		if (recovery.isRecovering() || recovery.isSeeking() || options.isPendingReady?.()) {
			onReady();
		}
		reportBuffer(false);
	}

	function onDurationChange() {
		const duration = videoElem.value?.duration;
		if (isUsableDuration(duration)) {
			events.onDuration(duration);
			reportBuffer(true);
		}
	}

	function onEnd() {
		events.onEnd();
	}

	function onMediaError() {
		if (options.handleNativeError) {
			options.handleNativeError();
			return;
		}
		const error = nativeMediaError(videoElem.value?.error ?? null);
		if (error) {
			loadingState.stop();
			recovery.handleError(error);
		}
	}

	function teardownMediaElement() {
		const video = videoElem.value;
		if (!video) {
			return;
		}
		// Mute before load(): an element torn down while audio is routed through Web Audio
		// can otherwise flush a burst of DSP tail state into the speakers.
		video.muted = true;
		video.pause();
		video.removeAttribute("src");
		video.load();
	}

	function dispose() {
		stopBufferPoll();
		loadingState.dispose();
		recovery.dispose();
		teardownMediaElement();
	}

	return {
		audioBoost,
		loadingState,
		recovery,
		reportBuffer,
		play,
		pause,
		setVolume,
		getPosition,
		setPosition,
		getAvailablePlaybackRates,
		getPlaybackRate,
		setPlaybackRate,
		setPreservesPitch,
		setAudioBoost,
		setAudioEq,
		onLoadedMetadata,
		onReady,
		onPlaying,
		onPaused,
		onBuffering,
		onStalled,
		onProgress,
		onDurationChange,
		onEnd,
		onMediaError,
		teardownMediaElement,
		dispose,
	};
}
