<template>
	<NativeVideoShell
		ref="shell"
		player-class="dash"
		video-id="dashplayer"
		:video-url="videoUrl"
		:poster="thumbnail || ''"
		:ass-visible="subtitles.assVisible.value"
		@loadedmetadata="onLoadedMetadata"
		@ready="native.onReady"
		@playing="native.onPlaying"
		@pause="native.onPaused"
		@buffering="native.onBuffering"
		@stalled="native.onStalled"
		@progress="native.onProgress"
		@durationchange="native.onDurationChange"
		@ended="native.onEnd"
		@error="native.onMediaError"
	>
		<template #tracks>
			<track v-if="externalVttUrl" kind="subtitles" :src="externalVttUrl" default />
		</template>
		<template #overlay>
			<div id="dashplayer-ttml-rendering" ref="ttlmCaption"></div>
		</template>
	</NativeVideoShell>
</template>

<script lang="ts" setup>
import { type ErrorEvent, MediaPlayer, type MediaPlayerClass } from "dashjs";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { getSubtitleFormatFromUrl } from "ott-common/subtitles.js";
import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import type { MediaLoadingState } from "@/util/media-loading-state";
import { streamBufferBudget } from "@/util/hls-buffer";
import { visibleBufferSeconds } from "@/util/media-buffer";
import { roomStartPosition } from "@/util/start-position";
import {
	type MediaPlayerError,
	type MediaPlayerWithAudioBoost,
	type MediaPlayerWithCaptions,
	type MediaPlayerWithPlaybackRate,
	type MediaPlayerWithQuality,
	useCaptions,
	useJassubSubtitles,
	useNativeVideoPlayer,
	useQualities,
} from "../composables";
import NativeVideoShell from "./NativeVideoShell.vue";
import { useStore } from "@/store";

interface Props {
	videoUrl: string;
	thumbnail?: string;
	subtitleUrl?: string;
}

const props = defineProps<Props>();
const { videoUrl, thumbnail, subtitleUrl } = toRefs(props);

const emit = defineEmits<{
	"apiready": [];
	"ready": [];
	"playing": [];
	"paused": [];
	"buffering": [];
	"end": [];
	"duration": [duration: number];
	"error": [error: MediaPlayerError];
	"buffer-progress": [progress: number];
	"buffer-spans": [spans: TimeRanges];
	"loading-state": [state: MediaLoadingState];
}>();

const shell = ref<InstanceType<typeof NativeVideoShell> | undefined>();
const videoElem = computed(() => shell.value?.videoElem);
const subtitleCanvasHost = computed(() => shell.value?.subtitleCanvasHost);
const ttlmCaption = ref<HTMLDivElement>();
const externalCaptionsActive = ref(false);
const captions = useCaptions();
const qualities = useQualities();
const store = useStore();
const dash = ref<MediaPlayerClass | undefined>(undefined);
let sourceGeneration = 0;
let audioOnly = false;
let streamReady = false;
let pendingPosition: number | null = null;
let syntheticStalls = false;
let requestedRate = 1;

// dash.js freezes the clock when either audio or video runs dry. Some browsers
// reject a zero playbackRate, in which case the native waiting path must stay in charge.
function supportsStallHold() {
	try {
		const probe = document.createElement("video");
		probe.playbackRate = 0;
		return probe.playbackRate === 0;
	} catch {
		return false;
	}
}

function holdingClock() {
	return syntheticStalls && videoElem.value?.playbackRate === 0;
}

async function setPlaybackRate(rate: number) {
	requestedRate = rate;
	if (!holdingClock()) {
		await native.setPlaybackRate(rate);
	}
}

// The SDK restores its saved rate when both tracks refill. The room can
// change speed or cancel a bend during that wait.
function reconcileRate() {
	const video = videoElem.value;
	if (
		syntheticStalls &&
		video &&
		!holdingClock() &&
		Math.abs(video.playbackRate - requestedRate) > 0.0001
	) {
		void native.setPlaybackRate(requestedRate);
	}
}

const externalSubtitle = computed(() => {
	if (!subtitleUrl.value) {
		return undefined;
	}
	return {
		url: subtitleUrl.value,
		format: getSubtitleFormatFromUrl(subtitleUrl.value) ?? "vtt",
	};
});
const externalVttUrl = computed(() =>
	externalSubtitle.value?.format === "vtt" ? externalSubtitle.value.url : undefined,
);

const subtitles = useJassubSubtitles({
	video: videoElem,
	canvasHost: subtitleCanvasHost,
	logPrefix: "DashPlayer",
	onFailed: () => {
		externalCaptionsActive.value = false;
		captions.isCaptionsEnabled.value = false;
	},
});

function applyExternalSubtitle(enabled: boolean): Promise<void> {
	const ext = externalSubtitle.value;
	externalCaptionsActive.value = Boolean(ext && enabled);
	return subtitles.apply({
		assUrl: ext?.format === "ass" && enabled ? ext.url : null,
		vttTrackIndex: ext?.format === "vtt" && enabled ? 0 : null,
	});
}

/**
 * dash.js download/manifest error ids (DASH-IF error codes 25–29) are worth retrying; the
 * remaining error ids describe a stream or device problem a reload cannot repair.
 */
const DASH_RETRYABLE_ERROR_CODES = new Set([25, 26, 27, 28, 29]);

function describeDashError(event: ErrorEvent): MediaPlayerError {
	if (event.error === "download" || event.error === "manifestError") {
		const detail = event.error === "manifestError" ? event.event.message : undefined;
		return {
			type: "network",
			message:
				typeof detail === "string" && detail.trim() !== ""
					? detail
					: "dash.js could not download the media stream",
		};
	}
	if (event.error === "capability" || event.error === "mediasource") {
		return {
			type: "unsupported",
			message: "This device cannot decode the DASH stream",
			retryable: false,
		};
	}
	if (typeof event.error === "object" && event.error !== null) {
		const detail = event.error.message;
		return {
			type: DASH_RETRYABLE_ERROR_CODES.has(event.error.code) ? "network" : "unknown",
			message:
				typeof detail === "string" && detail.trim() !== ""
					? detail
					: "dash.js reported an error",
		};
	}
	return { type: "unknown", message: "dash.js reported an error" };
}

const native = useNativeVideoPlayer({
	videoElem,
	events: {
		onReady: () => {
			if (!holdingClock()) {
				emit("ready");
			}
		},
		onPlaying: () => {
			if (!holdingClock()) {
				reconcileRate();
				emit("playing");
			}
		},
		onPaused: () => emit("paused"),
		onBuffering: () => emit("buffering"),
		onError: error => emit("error", error),
		onEnd: () => emit("end"),
		onDuration: duration => emit("duration", duration),
		onBufferProgress: progress => emit("buffer-progress", progress),
		onBufferSpans: spans => emit("buffer-spans", spans),
		onLoadingState: state => emit("loading-state", state),
	},
	isAudioOnly: () => audioOnly,
	restart: () => {
		native.loadingState.reset();
		if (!videoElem.value) {
			return;
		}
		// dash.js exposes no per-error recovery hook; rebuilding at the captured position is
		// the reliable path while keeping recovery's snapshot intact for canPlay().
		loadVideoSource(getPosition(), false);
	},
	stallFirstResponse: () => "wait",
	onFatalError: () => {
		dash.value?.destroy();
		dash.value = undefined;
	},
	beforeCanPlay: () => {
		applyPendingPosition();
	},
	isPendingReady: () => isRecovering(),
});

function getPosition() {
	return pendingPosition ?? native.recovery.getPosition();
}

function setPosition(position: number) {
	if (!Number.isFinite(position) || position < 0) {
		return;
	}
	const media = videoElem.value;
	if (!media || !streamReady || media.readyState < 1) {
		// Hold the requested position until MediaSource initializes and has metadata.
		pendingPosition = position;
		return;
	}
	pendingPosition = null;
	native.recovery.seekNow(position);
}

function applyPendingPosition() {
	const media = videoElem.value;
	if (pendingPosition === null || !media || !streamReady || media.readyState < 1) {
		return;
	}
	try {
		native.recovery.seekNow(pendingPosition);
		pendingPosition = null;
	} catch {
		// Some MediaSource timelines become seekable only at canplay. Keep the latest request.
	}
}

function onLoadedMetadata() {
	applyPendingPosition();
	if (streamReady) {
		native.onLoadedMetadata();
	}
}

function isRecovering() {
	return (
		native.recovery.isRetrying() ||
		!streamReady ||
		(videoElem.value?.readyState ?? 0) < 1 ||
		pendingPosition !== null
	);
}

function dashSubtitleCount(): number {
	return dash.value?.getTracksFor("text").length ?? 0;
}

function externalSubtitleTrackIndex(): number {
	return externalSubtitle.value ? dashSubtitleCount() : -1;
}

function isCaptionsSupported(): boolean {
	return true;
}

function setCaptionsEnabled(enabled: boolean): void {
	const extIdx = externalSubtitleTrackIndex();
	if (enabled) {
		const idx = captions.currentTrack.value;
		const target = idx !== null && idx >= 0 ? idx : extIdx >= 0 ? extIdx : 0;
		setCaptionsTrack(target);
		return;
	}
	dash.value?.setTextTrack(-1);
	void applyExternalSubtitle(false);
}

function isCaptionsEnabled(): boolean {
	if (externalCaptionsActive.value) {
		return true;
	}
	if (!dash.value) {
		return false;
	}
	return dash.value.getCurrentTextTrackIndex() !== -1;
}

function getCaptionsTracks(): CaptionTrack[] {
	const tracks: CaptionTrack[] = [];
	if (dash.value) {
		const determineTrackKind = (
			roles: { value?: string }[] | null,
		): "subtitles" | "captions" | undefined => {
			if (!roles?.length || !roles[0]?.value) {
				return undefined;
			}
			const roleValue = roles[0].value.toLowerCase();
			if (["subtitle", "subtitles"].includes(roleValue)) {
				return "subtitles";
			}
			if (["caption", "captions"].includes(roleValue)) {
				return "captions";
			}
			return undefined;
		};
		for (const track of dash.value.getTracksFor("text")) {
			const labelData = track.labels && track.labels.length > 0 ? track.labels[0] : null;
			tracks.push({
				kind: determineTrackKind(track.roles),
				label: labelData?.text,
				srclang: labelData?.lang || track.lang || undefined,
				default: false,
			});
		}
	}
	if (externalSubtitle.value) {
		tracks.push({
			kind: "subtitles",
			default: tracks.length === 0,
			...(externalSubtitle.value.format === "vtt" && { format: "vtt" as const }),
		});
	}
	return tracks;
}

function setCaptionsTrack(track: number): void {
	const extIdx = externalSubtitleTrackIndex();
	if (extIdx >= 0 && track === extIdx) {
		dash.value?.setTextTrack(-1);
		captions.currentTrack.value = extIdx;
		captions.isCaptionsEnabled.value = true;
		void applyExternalSubtitle(true);
		return;
	}
	void applyExternalSubtitle(false);
	if (!dash.value) {
		console.error("dash.js player not ready");
		return;
	}
	dash.value.setTextTrack(track);
}

function syncExternalSubtitleState(): void {
	const tracks = getCaptionsTracks();
	captions.captionsTracks.value = tracks;
	const extIdx = externalSubtitleTrackIndex();
	if (extIdx >= 0 && (!dash.value || dash.value.getCurrentTextTrackIndex() === -1)) {
		captions.currentTrack.value = extIdx;
		captions.isCaptionsEnabled.value = true;
		void applyExternalSubtitle(true);
		return;
	}
	if (extIdx < 0) {
		void applyExternalSubtitle(false);
	}
}

function isQualitySupported(): boolean {
	return true;
}

function getVideoTracks(): VideoTrack[] {
	if (!dash.value) {
		console.error("player not ready");
		return [];
	}
	const videoTracks = dash.value
		.getRepresentationsByType("video")
		.map(rep => ({ width: rep.width, height: rep.height }));
	if (videoTracks.length === 1 && videoTracks[0].height === 0) {
		return [];
	}
	return videoTracks;
}

function setVideoTrack(track: number): void {
	if (!dash.value) {
		console.error("dash.js player not ready");
		return;
	}
	if (track >= getVideoTracks().length || track < -1) {
		console.error("DashPlayer: video track not found:", track);
		return;
	}
	const isAutoEnabled =
		dash.value.getSettings().streaming?.abr?.autoSwitchBitrate?.video || false;
	const currentRepresentation = dash.value.getCurrentRepresentationForType("video");
	const currentTrack = isAutoEnabled ? -1 : currentRepresentation?.index || 0;
	if (track === currentTrack) {
		return;
	}
	const enableAutoSwitch = track === -1;
	dash.value.updateSettings({
		streaming: {
			abr: {
				autoSwitchBitrate: { audio: true, video: enableAutoSwitch },
			},
		},
	});
	if (enableAutoSwitch) {
		return;
	}
	dash.value.setRepresentationForTypeByIndex("video", track, false);
}

function isAutoQualitySupported(): boolean {
	return true;
}

function getCurrentActiveQuality(): number {
	if (!dash.value) {
		console.error("dash.js player not ready");
		return -1;
	}
	const representation = dash.value.getCurrentRepresentationForType("video");
	return representation?.index || 0;
}

function forwardBufferSettings() {
	const target = store.state.settings.hlsBufferSeconds;
	// dash.js exposes the representation only after stream initialization. Live playback
	// retains its sliding-window policy, and the player never needs to be restarted.
	const budget =
		streamReady && !store.state.room.currentSource?.isLive
			? streamBufferBudget(
					target,
					dash.value?.getCurrentRepresentationForType("video")?.bandwidth ?? 0,
					document.hidden,
				)
			: null;
	const seconds = budget?.forwardSeconds ?? visibleBufferSeconds(target, document.hidden);
	return {
		...(budget && { bufferToKeep: budget.backSeconds }),
		bufferTimeDefault: seconds,
		bufferTimeAtTopQuality: seconds,
		bufferTimeAtTopQualityLongForm: seconds,
	};
}

function loadVideoSource(resumePosition: number | null = null, resetRecovery = true) {
	if (holdingClock()) {
		// A stopped SDK clock must never become the next source's playback rate.
		void native.setPlaybackRate(requestedRate);
	}
	if (resetRecovery) {
		native.recovery.reset();
	}
	if (!videoElem.value) {
		console.error("video element not ready");
		return;
	}
	const generation = ++sourceGeneration;
	audioOnly = false;
	streamReady = false;
	pendingPosition = resumePosition;
	native.loadingState.reset();
	native.audioBoost.resetFailedSetup();

	dash.value?.destroy();
	dash.value = undefined;

	syntheticStalls = !store.state.room.currentSource?.isLive && supportsStallHold();
	dash.value = MediaPlayer().create();
	const startTime =
		resumePosition ?? roomStartPosition(store.state.room, native.recovery.getPosition());
	dash.value.initialize(
		videoElem.value,
		props.videoUrl,
		false,
		startTime !== null && startTime > 0 ? startTime : undefined,
	);
	if (ttlmCaption.value) {
		dash.value.attachTTMLRenderingDiv(ttlmCaption.value);
	}

	dash.value.updateSettings({
		streaming: {
			buffer: {
				fastSwitchEnabled: true,
				syntheticStallEvents: { enabled: syntheticStalls, ignoreReadyState: false },
				...forwardBufferSettings(),
				bufferToKeep: 180,
			},
			abr: {
				rules: {
					droppedFramesRule: {
						active: true,
					},
				},
			},
		},
	});

	dash.value.on(MediaPlayer.events.MANIFEST_LOADED, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		emit("ready");
	});
	dash.value.on(MediaPlayer.events.TEXT_TRACKS_ADDED, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		captions.captionsTracks.value = getCaptionsTracks();
		captions.isCaptionsEnabled.value = isCaptionsEnabled();
		if (!externalCaptionsActive.value) {
			if (dash.value?.getCurrentTextTrackIndex() !== -1) {
				captions.currentTrack.value = dash.value?.getCurrentTextTrackIndex() || 0;
			} else {
				captions.currentTrack.value = null;
			}
		}
	});
	dash.value.on(MediaPlayer.events.ERROR, (event: ErrorEvent) => {
		if (generation !== sourceGeneration) {
			return;
		}
		if (event.error === "cc") {
			console.warn("DashPlayer: timed text error", event);
			return;
		}
		native.loadingState.stop();
		console.error("DashPlayer: dash.js error:", event);
		native.recovery.handleError(describeDashError(event));
	});
	dash.value.on(MediaPlayer.events.STREAM_INITIALIZED, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		streamReady = true;
		applyVisibleBufferTarget();
		applyPendingPosition();
		audioOnly =
			(dash.value?.getTracksFor("audio").length ?? 0) > 0 &&
			dash.value?.getTracksFor("video").length === 0;
		native.loadingState.refresh();
		qualities.videoTracks.value = getVideoTracks();
		const isAuto = dash.value?.getSettings()?.streaming?.abr?.autoSwitchBitrate?.video || false;
		const currentVideoTrack = dash.value?.getCurrentRepresentationForType("video")?.index || 0;
		qualities.currentVideoTrack.value = isAuto ? -1 : currentVideoTrack;
		qualities.currentActiveQuality.value = getCurrentActiveQuality();
		syncExternalSubtitleState();
		emit("ready");
	});
	dash.value.on(MediaPlayer.events.BUFFER_EMPTY, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		emit("buffering");
	});
	dash.value.on(MediaPlayer.events.BUFFER_LOADED, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		applyPendingPosition();
		native.loadingState.refresh();
		if (!holdingClock()) {
			reconcileRate();
			emit("ready");
		}
	});
	dash.value.on(MediaPlayer.events.QUALITY_CHANGE_RENDERED, () => {
		if (generation !== sourceGeneration) {
			return;
		}
		qualities.currentActiveQuality.value = getCurrentActiveQuality();
		applyVisibleBufferTarget();
	});

	emit("apiready");
}

function applyVisibleBufferTarget() {
	dash.value?.updateSettings({ streaming: { buffer: forwardBufferSettings() } });
}

onMounted(() => {
	if (!videoElem.value) {
		console.error("Dash player video element not found");
		return;
	}
	document.addEventListener("visibilitychange", applyVisibleBufferTarget);
	videoElem.value.addEventListener("ratechange", reconcileRate);
	native.loadingState.attach();
	loadVideoSource();
});

onBeforeUnmount(() => {
	videoElem.value?.removeEventListener("ratechange", reconcileRate);
	document.removeEventListener("visibilitychange", applyVisibleBufferTarget);
	sourceGeneration++;
	streamReady = false;
	pendingPosition = null;
	subtitles.dispose();
	dash.value?.destroy();
	native.dispose();
});

watch(videoUrl, () => {
	loadVideoSource();
});

watch(subtitleUrl, async () => {
	await nextTick();
	syncExternalSubtitleState();
});

watch(() => store.state.settings.hlsBufferSeconds, applyVisibleBufferTarget);

defineExpose({
	supportsRateBend: true,
	getVideoElement: () => videoElem.value,
	isVideoEnhancementSupported: () => !!videoElem.value,
	retry: native.recovery.retry,
	play: native.play,
	pause: native.pause,
	setVolume: native.setVolume,
	getPosition,
	setPosition,
	isSeeking: native.recovery.isSeeking,
	isRecovering,
	isCaptionsSupported,
	setCaptionsEnabled,
	isCaptionsEnabled,
	getCaptionsTracks,
	setCaptionsTrack,
	isQualitySupported,
	getVideoTracks,
	setVideoTrack,
	isAutoQualitySupported,
	getCurrentActiveQuality,
	getAvailablePlaybackRates: native.getAvailablePlaybackRates,
	getPlaybackRate: native.getPlaybackRate,
	setPlaybackRate,
	setPreservesPitch: native.setPreservesPitch,
	setAudioBoost: native.setAudioBoost,
	setAudioEq: native.setAudioEq,
} satisfies MediaPlayerWithCaptions &
	MediaPlayerWithQuality &
	MediaPlayerWithPlaybackRate &
	MediaPlayerWithAudioBoost);
</script>
