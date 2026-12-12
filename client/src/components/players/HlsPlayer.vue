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
			<track v-if="externalVttUrl" kind="subtitles" :src="externalVttUrl" default />
		</template>
	</NativeVideoShell>
</template>

<script lang="ts" setup>
import Hls from "hls.js";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { getSubtitleFormatFromUrl } from "ott-common/subtitles.js";
import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import { useStore } from "@/store";
import {
	recallHlsBandwidthEstimate,
	rememberHlsBandwidthEstimate,
} from "@/util/hls-bandwidth-memory";
import { hlsLoaderOptions } from "@/util/hls-media-loader";
import { referrerPolicyValue } from "@/util/media-access";
import { roomStartPosition } from "@/util/start-position";
import type { MediaLoadingState } from "@/util/media-loading-state";
import { visibleBufferSeconds } from "@/util/media-buffer";
import { hlsBufferBudget } from "@/util/hls-buffer";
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

interface Props {
	videoUrl: string;
	thumbnail?: string;
	subtitleUrl?: string;
	/** Probed requirement of the source's host, when it differs from the browser default. */
	referrerPolicy?: string;
}

/** Ceiling for buffered media. A room stall pauses everyone, so depth is worth the memory. */
const MAX_BUFFER_BYTES = 256 * 1024 * 1024;
/** Devices below this much RAM keep a smaller byte budget. */
const LOW_MEMORY_DEVICE_GB = 4;
const LOW_MEMORY_BUFFER_BYTES = 96 * 1024 * 1024;
/** Rewinding is part of watching together; hls.js' 30s default is thinner than a room rewind. */
const BACK_BUFFER_SECONDS = 180;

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
const externalCaptionsActive = ref(false);
const captions = useCaptions();
const qualities = useQualities();
const store = useStore();
let hls: Hls | undefined;
let audioOnly = false;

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
	logPrefix: "HlsPlayer",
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

function hlsSubtitleCount(): number {
	return hls?.subtitleTracks?.length ?? 0;
}

function externalSubtitleTrackIndex(): number {
	return externalSubtitle.value ? hlsSubtitleCount() : -1;
}

function isCaptionsSupported(): boolean {
	return !!hls || Boolean(externalSubtitle.value);
}

function setCaptionsEnabled(enabled: boolean): void {
	const extIdx = externalSubtitleTrackIndex();
	if (enabled) {
		const target =
			captions.currentTrack.value >= 0
				? captions.currentTrack.value
				: extIdx >= 0
					? extIdx
					: 0;
		setCaptionsTrack(target);
		return;
	}
	if (hls) {
		hls.subtitleTrack = -1;
	}
	void applyExternalSubtitle(false);
}

function isCaptionsEnabled(): boolean {
	if (externalCaptionsActive.value) {
		return true;
	}
	if (!hls) {
		return false;
	}
	return hls.subtitleTrack !== -1;
}

function getCaptionsTracks(): CaptionTrack[] {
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
	if (externalSubtitle.value) {
		tracks.push({
			kind: "subtitles",
			default: tracks.length === 0,
		});
	}
	return tracks;
}

function setCaptionsTrack(track: number): void {
	const extIdx = externalSubtitleTrackIndex();
	if (extIdx >= 0 && track === extIdx) {
		if (hls) {
			hls.subtitleTrack = -1;
		}
		captions.currentTrack.value = extIdx;
		captions.isCaptionsEnabled.value = true;
		void applyExternalSubtitle(true);
		return;
	}
	void applyExternalSubtitle(false);
	if (!hls) {
		return;
	}
	hls.subtitleTrack = track;
	captions.currentTrack.value = track;
	captions.isCaptionsEnabled.value = track !== -1;
}

function syncExternalSubtitleState(): void {
	const tracks = getCaptionsTracks();
	captions.captionsTracks.value = tracks;
	const extIdx = externalSubtitleTrackIndex();
	if (extIdx >= 0 && (!hls || hls.subtitleTrack === -1)) {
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

/** `deviceMemory` is Chromium-only; an unknown value keeps the generous budget. */
function isLowMemoryDevice(): boolean {
	const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
	return typeof memory === "number" && memory <= LOW_MEMORY_DEVICE_GB;
}

function currentHlsBitrate(engine: Hls): number {
	const index = engine.currentLevel >= 0 ? engine.currentLevel : engine.nextLevel;
	return engine.levels[index]?.bitrate ?? engine.bandwidthEstimate ?? 0;
}

function applyBufferBudget(engine = hls) {
	if (!engine) {
		return;
	}
	const budget = hlsBufferBudget(
		visibleBufferSeconds(store.state.settings.hlsBufferSeconds, document.hidden),
		isLowMemoryDevice() ? LOW_MEMORY_BUFFER_BYTES : MAX_BUFFER_BYTES,
		currentHlsBitrate(engine),
		BACK_BUFFER_SECONDS,
	);
	engine.config.maxBufferLength = budget.forwardSeconds;
	engine.config.maxMaxBufferLength = budget.maxForwardSeconds;
	engine.config.backBufferLength = budget.backSeconds;
}

function applyVisibleBufferTarget() {
	applyBufferBudget();
}

function loadVideoSource() {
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
			syncExternalSubtitleState();
		} else {
			native.recovery.handleError({ type: "unsupported", retryable: false });
		}
		emit("apiready");
		return;
	}

	const bufferSeconds = store.state.settings.hlsBufferSeconds;
	const rememberedBandwidth = recallHlsBandwidthEstimate();
	const bufferMaxBytes = isLowMemoryDevice() ? LOW_MEMORY_BUFFER_BYTES : MAX_BUFFER_BYTES;
	const initialBudget = hlsBufferBudget(
		bufferSeconds,
		bufferMaxBytes,
		rememberedBandwidth ?? 5_000_000,
		BACK_BUFFER_SECONDS,
	);
	const startPosition = roomStartPosition(store.state.room, native.recovery.getPosition());
	const engine = new Hls({
		maxBufferLength: initialBudget.forwardSeconds,
		maxMaxBufferLength: initialBudget.maxForwardSeconds,
		maxBufferSize: bufferMaxBytes,
		backBufferLength: initialBudget.backSeconds,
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
		syncExternalSubtitleState();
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

	engine.on(Hls.Events.ERROR, (_, data) => {
		if (hls !== engine || !data.fatal) {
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
		captions.captionsTracks.value = getCaptionsTracks();
		captions.isCaptionsEnabled.value = isCaptionsEnabled();
		if (!externalCaptionsActive.value) {
			captions.currentTrack.value = engine.subtitleTrack;
		}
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
	if (previous) {
		rememberHlsBandwidthEstimate(previous.bandwidthEstimate);
	}
	previous?.destroy();
	native.dispose();
});

watch([videoUrl, referrerPolicy], () => {
	loadVideoSource();
});

watch(subtitleUrl, async () => {
	await nextTick();
	syncExternalSubtitleState();
});

watch(
	() => store.state.settings.hlsBufferSeconds,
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
