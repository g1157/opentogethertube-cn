<template>
	<NativeVideoShell
		ref="shell"
		player-class="hls"
		:video-url="videoUrl"
		:poster="thumbnail || ''"
		:ass-visible="subtitles.assVisible.value"
		@loadedmetadata="native.onLoadedMetadata"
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
			<track
				v-if="externalVttUrl && subtitles.vttIndex.value === 0"
				data-external-caption
				:key="externalVttUrl"
				kind="subtitles"
				:src="externalVttUrl"
			/>
		</template>
	</NativeVideoShell>
</template>

<script lang="ts" setup>
import Hls from "hls.js";
import { computed, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { useStreamCaptions } from "../composables/stream-captions";
import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import { useSettingsStore, useRoomStore } from "@/store";
import {
	recallHlsBandwidthEstimate,
	rememberHlsBandwidthEstimate,
} from "@/util/hls-bandwidth-memory";
import { hlsLoaderOptions } from "@/util/hls-media-loader";
import { referrerPolicyValue } from "@/util/media-access";
import { roomStartPosition } from "@/util/start-position";
import type { MediaLoadingState } from "@/util/media-loading-state";
import { mediaBufferBytes, streamBufferBudget } from "@/util/hls-buffer";
import {
	type MediaPlayerError,
	type MediaPlayerWithAudioBoost,
	type MediaPlayerWithCaptions,
	type MediaPlayerWithPlaybackRate,
	type MediaPlayerWithQuality,
	useNativeVideoPlayer,
	useQualities,
} from "../composables";
import NativeVideoShell from "./NativeVideoShell.vue";

interface Props {
	videoUrl: string;
	thumbnail?: string;
	subtitleUrl?: string;
	/** Probed requirement of the source's host, when it differs from the browser default. */
	referrerPolicy?: string;
}

const props = defineProps<Props>();
const { videoUrl, thumbnail, subtitleUrl, referrerPolicy } = toRefs(props);

const emit = defineEmits<{
	"apiready": [];
	"ready": [];
	"playing": [];
	"paused": [];
	"buffering": [];
	"error": [error: MediaPlayerError];
	"end": [];
	"duration": [duration: number];
	"buffer-progress": [progress: number];
	"buffer-spans": [spans: TimeRanges];
	"loading-state": [state: MediaLoadingState];
}>();

const shell = ref<InstanceType<typeof NativeVideoShell> | undefined>();
const videoElem = computed(() => shell.value?.videoElem);
const subtitleCanvasHost = computed(() => shell.value?.subtitleCanvasHost);
const qualities = useQualities();
const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
let hls: Hls | undefined;
let audioOnly = false;
let quotaPressureLevel = 0;

const {
	externalVttUrl,
	subtitles,
	reset: resetCaptions,
	sync: syncCaptions,
	isCaptionsSupported,
	getCaptionsTracks,
	isCaptionsEnabled,
	setCaptionsEnabled,
	setCaptionsTrack,
} = useStreamCaptions({
	video: videoElem,
	canvasHost: subtitleCanvasHost,
	logPrefix: "HlsPlayer",
	url: () => subtitleUrl.value,
	embeddedTracks: getEmbeddedTracks,
	embeddedIndex: () => hls?.subtitleTrack ?? -1,
	selectEmbedded: index => {
		if (hls) {
			hls.subtitleTrack = index;
		}
	},
});

const native = useNativeVideoPlayer({
	videoElem,
	events: {
		onReady: () => emit("ready"),
		onPlaying: () => emit("playing"),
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
	restart: (error, manual) => {
		native.loadingState.reset();
		if (manual) {
			attachSource();
		} else if (hls) {
			if (error.type === "decode" || videoElem.value?.error) {
				hls.recoverMediaError();
			} else {
				// startLoad alone cannot recover a manifest which never loaded successfully.
				if (hls.levels.length === 0) {
					hls.loadSource(videoUrl.value);
				}
				hls.startLoad(native.recovery.getPosition());
			}
		} else {
			videoElem.value?.load();
		}
	},
	// hls.js watches for stalls and gaps on its own; Safari native fallback keeps reload.
	stallFirstResponse: () => (hls ? "wait" : "reload"),
	onFatalError: () => {
		hls?.stopLoad();
	},
});

function getEmbeddedTracks(): CaptionTrack[] {
	const tracks: CaptionTrack[] = [];
	if (hls?.subtitleTracks && hls.subtitleTracks.length > 0) {
		for (const track of hls.subtitleTracks) {
			tracks.push({
				kind: track.type === "SUBTITLES" ? "subtitles" : "captions",
				label: track.name || undefined,
				srclang: track.lang || undefined,
				default: track.default,
			});
		}
	}
	return tracks;
}

function isQualitySupported(): boolean {
	return !!hls;
}

function getVideoTracks(): VideoTrack[] {
	if (!hls || !hls.levels) {
		console.error("player not ready");
		return [];
	}
	if (hls.levels.length === 1 && hls.levels[0].height === 0) {
		return [];
	}
	return hls.levels.map(level => ({
		width: level.width,
		height: level.height,
	}));
}

function setVideoTrack(track: number): void {
	if (!hls) {
		console.error("player not ready");
		return;
	}
	if (track >= hls.levels.length || track < -1) {
		console.error("HlsPlayer: HLS.js video track not found:", track);
		return;
	}
	const currentTrack = hls.autoLevelEnabled ? -1 : hls.currentLevel;
	if (track === currentTrack) {
		return;
	}
	hls.nextLevel = track;
}

function isAutoQualitySupported(): boolean {
	return !!hls;
}

function getCurrentActiveQuality(): number | null {
	if (!hls || !hls.levels || hls.levels.length === 0) {
		return null;
	}
	return hls.currentLevel;
}

function currentHlsBitrate(engine: Hls): number {
	const index = engine.currentLevel >= 0 ? engine.currentLevel : engine.nextLevel;
	return engine.levels[index]?.bitrate ?? 0;
}

function applyBufferBudget(engine = hls) {
	if (!engine) {
		return;
	}
	const budget = streamBufferBudget(
		settingsStore.hlsBufferSeconds,
		currentHlsBitrate(engine),
		document.hidden,
	);
	// When the browser's MSE SourceBuffer throws QuotaExceededError, shrink back-buffer
	// first and cap forward target so the browser evicts watched data and resumes prefetch.
	const scale = quotaPressureLevel > 0 ? Math.max(0.35, 0.7 ** quotaPressureLevel) : 1;
	const backSeconds =
		quotaPressureLevel > 0
			? Math.min(budget.backSeconds, Math.max(10, Math.round(30 / quotaPressureLevel)))
			: budget.backSeconds;
	engine.config.maxBufferLength = Math.max(12, budget.forwardSeconds * scale);
	engine.config.maxMaxBufferLength = Math.max(
		engine.config.maxBufferLength,
		budget.maxForwardSeconds * scale,
	);
	engine.config.backBufferLength = backSeconds;
}

function applyVisibleBufferTarget() {
	applyBufferBudget();
}

function loadVideoSource() {
	resetCaptions();
	native.loadingState.reset();
	audioOnly = false;
	native.recovery.reset();
	emit("buffering");
	attachSource();
}

function attachSource() {
	if (!videoElem.value) {
		return;
	}
	native.audioBoost.resetFailedSetup();
	audioOnly = false;

	const previous = hls;
	hls = undefined;
	quotaPressureLevel = 0;
	if (previous) {
		rememberHlsBandwidthEstimate(previous.bandwidthEstimate);
	}
	previous?.destroy();
	videoElem.value.pause();
	videoElem.value.removeAttribute("src");
	videoElem.value.referrerPolicy = referrerPolicyValue(referrerPolicy.value) ?? "";
	videoElem.value.load();
	if (!Hls.isSupported()) {
		if (videoElem.value.canPlayType("application/vnd.apple.mpegurl")) {
			videoElem.value.src = videoUrl.value;
			videoElem.value.load();
			syncCaptions();
		} else {
			native.recovery.handleError({ type: "unsupported", retryable: false });
		}
		emit("apiready");
		return;
	}

	const bufferSeconds = settingsStore.hlsBufferSeconds;
	const rememberedBandwidth = recallHlsBandwidthEstimate();
	const bufferMaxBytes = mediaBufferBytes();
	const initialBudget = streamBufferBudget(bufferSeconds, 0, document.hidden);
	const startPosition = roomStartPosition(roomStore, native.recovery.getPosition());
	const engine = new Hls({
		maxBufferLength: initialBudget.forwardSeconds,
		maxMaxBufferLength: initialBudget.maxForwardSeconds,
		maxBufferSize: bufferMaxBytes,
		backBufferLength: initialBudget.backSeconds,
		// Bridge common 0.5-1.0s remuxed TS/fMP4 PTS gaps and prefetch the next segment
		// early so segment boundaries don't stutter.
		maxBufferHole: 1.0,
		nudgeOffset: 0.2,
		nudgeMaxRetry: 6,
		startFragPrefetch: true,
		fragLoadPolicy: {
			default: {
				maxTimeToFirstByteMs: 20_000,
				maxLoadTimeMs: 120_000,
				timeoutRetry: {
					maxNumRetry: 6,
					retryDelayMs: 1000,
					maxRetryDelayMs: 8000,
				},
				errorRetry: {
					maxNumRetry: 6,
					retryDelayMs: 1000,
					maxRetryDelayMs: 8000,
				},
			},
		},
		capLevelToPlayerSize: true,
		autoStartLoad: false,
		...(startPosition !== null ? { startPosition } : {}),
		...(rememberedBandwidth !== null
			? {
					abrEwmaDefaultEstimate: rememberedBandwidth,
					startLevel: -1,
					testBandwidth: false,
				}
			: {}),
		...hlsLoaderOptions(referrerPolicy.value),
	});
	hls = engine;
	applyVisibleBufferTarget();

	engine.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
		if (hls !== engine) {
			return;
		}
		audioOnly = data.audio === true && data.video === false;
		native.loadingState.refresh();
		qualities.videoTracks.value = getVideoTracks();
		qualities.currentVideoTrack.value = engine.autoLevelEnabled ? -1 : engine.currentLevel;
		syncCaptions();
		applyBufferBudget(engine);
		emit("apiready");
	});

	engine.on(Hls.Events.BUFFER_CREATED, (_, { tracks }) => {
		if (hls !== engine) {
			return;
		}
		audioOnly = !!tracks.audio && !tracks.video && !tracks.audiovideo;
		native.loadingState.refresh();
	});

	engine.on(Hls.Events.BUFFER_APPENDED, () => {
		if (hls === engine) {
			native.recovery.nudgeInitialFrame();
			native.loadingState.refresh();
			native.reportBuffer(false);
		}
	});

	engine.on(Hls.Events.FRAG_BUFFERED, () => {
		if (hls === engine) {
			native.recovery.nudgeInitialFrame();
			native.loadingState.refresh();
			native.reportBuffer(false);
		}
	});

	engine.on(Hls.Events.ERROR, (_, data) => {
		if (hls !== engine) {
			return;
		}
		if (!data.fatal) {
			if (data.details === Hls.ErrorDetails.BUFFER_FULL_ERROR && quotaPressureLevel < 4) {
				quotaPressureLevel++;
				applyBufferBudget(engine);
			}
			return;
		}
		console.warn("HlsPlayer: fatal media error:", data.type, data.details);
		const type =
			data.type === Hls.ErrorTypes.NETWORK_ERROR
				? "network"
				: data.type === Hls.ErrorTypes.MEDIA_ERROR
					? "decode"
					: "unknown";
		native.recovery.handleError({
			type,
			retryable: ![400, 401, 403, 404, 410].includes(data.response?.code ?? 0),
		});
	});

	engine.on(Hls.Events.INIT_PTS_FOUND, () => {
		if (hls !== engine) {
			return;
		}
		syncCaptions();
		qualities.videoTracks.value = getVideoTracks();
		qualities.currentVideoTrack.value = engine.autoLevelEnabled ? -1 : engine.currentLevel;
		qualities.currentActiveQuality.value = getCurrentActiveQuality();
	});

	engine.on(Hls.Events.LEVEL_SWITCHED, () => {
		if (hls === engine) {
			qualities.currentActiveQuality.value = getCurrentActiveQuality();
			rememberHlsBandwidthEstimate(engine.bandwidthEstimate);
			applyBufferBudget(engine);
		}
	});

	engine.loadSource(videoUrl.value);
	engine.attachMedia(videoElem.value);
	engine.startLoad(startPosition ?? -1);
	emit("apiready");
}

onMounted(() => {
	document.addEventListener("visibilitychange", applyVisibleBufferTarget);
	native.loadingState.attach();
	loadVideoSource();
});

onBeforeUnmount(() => {
	document.removeEventListener("visibilitychange", applyVisibleBufferTarget);
	subtitles.dispose();
	const previous = hls;
	hls = undefined;
	quotaPressureLevel = 0;
	if (previous) {
		rememberHlsBandwidthEstimate(previous.bandwidthEstimate);
	}
	previous?.destroy();
	native.dispose();
});

watch([videoUrl, referrerPolicy], () => {
	loadVideoSource();
});

watch(
	() => settingsStore.hlsBufferSeconds,
	() => applyVisibleBufferTarget(),
);

defineExpose({
	supportsRateBend: true,
	getVideoElement: () => videoElem.value,
	isVideoEnhancementSupported: () => !!videoElem.value,
	play: native.play,
	pause: native.pause,
	setVolume: native.setVolume,
	getPosition: native.getPosition,
	setPosition: native.setPosition,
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
	getBandwidthEstimate: () => hls?.bandwidthEstimate ?? null,
	getAvailablePlaybackRates: native.getAvailablePlaybackRates,
	getPlaybackRate: native.getPlaybackRate,
	setPlaybackRate: native.setPlaybackRate,
	setPreservesPitch: native.setPreservesPitch,
	setAudioBoost: native.setAudioBoost,
	setAudioEq: native.setAudioEq,
	retry: native.recovery.retry,
	isSeeking: native.recovery.isSeeking,
	isRecovering: native.recovery.isRecovering,
} satisfies MediaPlayerWithCaptions &
	MediaPlayerWithQuality &
	MediaPlayerWithPlaybackRate &
	MediaPlayerWithAudioBoost);
</script>
