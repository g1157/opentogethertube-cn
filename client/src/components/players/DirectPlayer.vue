<template>
	<NativeVideoShell
		ref="shell"
		player-class="direct"
		:video-url="videoUrl"
		:poster="thumbnail || ''"
		:crossorigin="crossoriginEnabled"
		:surface-generation="surfaceGeneration"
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
				v-if="activeVtt"
				data-external-caption
				:key="activeVtt.url"
				kind="subtitles"
				:src="activeVtt.url"
				:srclang="activeVtt.srclang"
				:label="activeVtt.name"
			/>
		</template>
	</NativeVideoShell>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import type { CustomMediaManifest } from "ott-common/models/zod-schemas.js";
import { getSubtitleFormatFromUrl, type SubtitleFormat } from "ott-common/subtitles.js";
import {
	nativeMediaError,
	probeSourceCors,
	type SourceCorsProbeResult,
} from "@/util/media-recovery";
import type { MediaLoadingState } from "@/util/media-loading-state";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { i18n } from "@/i18n";
import { rememberCors, resolveCorsAllowed } from "@/util/cors-memory";
import { referrerPolicyValue } from "@/util/media-access";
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
	useVolume,
} from "../composables";
import NativeVideoShell from "./NativeVideoShell.vue";
import { useRoomStore } from "@/store";

interface Props {
	service: string;
	videoUrl: string;
	videoMime?: string;
	thumbnail?: string;
	subtitleUrl?: string;
	/** Probed requirement of the source's host, when it differs from the browser default. */
	referrerPolicy?: string;
}

interface SubtitleSource {
	url: string;
	format: SubtitleFormat;
	name?: string;
	srclang?: string;
	default?: boolean;
}

const props = withDefaults(defineProps<Props>(), { videoMime: "" });
const { videoUrl, videoMime, thumbnail, subtitleUrl, referrerPolicy } = toRefs(props);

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
const captions = useCaptions();
const qualities = useQualities();
const volume = useVolume();
const roomStore = useRoomStore();
const effectiveVolume = computed(
	() => volume.volume.value * volume.duckFactor.value * volume.preparationFactor.value,
);

// Sources without CORS headers can only play without crossorigin, which also disables
// canvas/WebGL enhancement because the texture would taint the canvas.
const crossoriginEnabled = ref(true);
const surfaceGeneration = ref(0);
const manifest = ref<CustomMediaManifest | null>(null);
let activeMediaUrl = "";
let sourceGeneration = 0;
let loadedSourceKey = "";
let sourceLoadingInTick = false;
let disposed = false;
let surfaceQueueBusy = false;
let surfaceQueue: Promise<void> = Promise.resolve();

/**
 * Serializes element teardown/remount/load so two source changes never share one element.
 * Tasks that finish synchronously release the queue immediately, keeping source changes
 * synchronous when no remount is in flight.
 */
function enqueueSurfaceTask(task: () => Promise<void> | void): Promise<void> {
	if (surfaceQueueBusy) {
		const run = surfaceQueue.then(() => task());
		surfaceQueue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}
	let result: Promise<void> | void;
	try {
		result = task();
	} catch (error) {
		return Promise.reject(error);
	}
	if (!result) {
		return Promise.resolve();
	}
	surfaceQueueBusy = true;
	const run = Promise.resolve(result);
	const tail = run.then(
		() => undefined,
		() => undefined,
	);
	surfaceQueue = tail;
	void tail.then(() => {
		if (surfaceQueue === tail) {
			surfaceQueueBusy = false;
		}
	});
	return run;
}

function currentLoadKey() {
	return `${videoUrl.value}\0${videoMime.value}\0${referrerPolicy.value ?? ""}`;
}
// Keep an explicit "off" for this video even when the room briefly has no subtitle URL.
let captionsDisabled = false;
let manifestRequest: AbortController | undefined;
let corsFallbackPending = false;
let corsProbe: Promise<SourceCorsProbeResult> | undefined;

/**
 * A source that cannot be read cross-origin must never be tried that way twice: the server
 * records the verdict when a link is added, and a confirmed live fallback records it for
 * the session without overriding an explicit server allow.
 */
const sourceAllowsCors = computed(() =>
	resolveCorsAllowed(videoUrl.value, roomStore.currentSource?.cors),
);

function textTracksToSubtitleSources(
	tracks: NonNullable<CustomMediaManifest["textTracks"]>,
): SubtitleSource[] {
	return tracks.map(track => ({
		url: track.url,
		format: track.contentType === "text/x-ssa" ? "ass" : "vtt",
		name: track.name,
		srclang: track.srclang,
		default: track.default,
	}));
}

function isVttSource(track: SubtitleSource): boolean {
	return track.format === "vtt";
}

// Unifies manifest text tracks and the single legacy subtitleUrl prop into one indexable list.
const subtitleSources = computed<SubtitleSource[]>(() => {
	if (videoMime.value === "application/json") {
		return textTracksToSubtitleSources(manifest.value?.textTracks ?? []);
	}
	if (!subtitleUrl.value) {
		return [];
	}
	return [
		{
			url: subtitleUrl.value,
			format: getSubtitleFormatFromUrl(subtitleUrl.value) ?? "vtt",
			default: true,
		},
	];
});
const vttSources = computed(() => subtitleSources.value.filter(isVttSource));

function nativeTrackIndex(sourceIndex: number): number {
	let count = 0;
	for (let i = 0; i < sourceIndex; i++) {
		if (subtitleSources.value[i]?.format === "vtt") {
			count++;
		}
	}
	return count;
}

const subtitles = useJassubSubtitles({
	video: videoElem,
	canvasHost: subtitleCanvasHost,
	logPrefix: "DirectPlayer",
	onFailed: () => {
		captions.reportState({ enabled: false });
	},
});

const activeVtt = computed(() => vttSources.value[subtitles.vttIndex.value ?? -1]);

function applyActiveTrack(idx: number, enabled: boolean): Promise<void> {
	const source = idx >= 0 ? subtitleSources.value[idx] : undefined;
	return subtitles.apply({
		assUrl: source?.format === "ass" && enabled ? source.url : null,
		vttTrackIndex: source?.format === "vtt" && enabled ? nativeTrackIndex(idx) : null,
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
	isAudioOnly: () => {
		const contentType =
			manifest.value?.sources.find(source => source.url === activeMediaUrl)?.contentType ??
			videoMime.value;
		return contentType.startsWith("audio/");
	},
	allowRefillSeek: () => !roomStore.currentSource?.isLive,
	restart: async () => {
		native.loadingState.reset();
		if (activeMediaUrl && videoElem.value) {
			videoElem.value.src = activeMediaUrl;
			videoElem.value.load();
		} else {
			await resolveVideoSource(sourceGeneration);
		}
	},
	onFatalError: () => {
		manifestRequest?.abort();
	},
	onReadyAccepted: () => {
		if (corsFallbackPending) {
			// Only now is it true that dropping crossorigin is what made playback work.
			corsFallbackPending = false;
			if (activeMediaUrl && roomStore.currentSource?.cors !== true) {
				rememberCors(activeMediaUrl, false);
			}
			toast.add({
				style: ToastStyle.Neutral,
				content: i18n.global.t("player.cors-fallback"),
				duration: 8000,
			});
		} else if (crossoriginEnabled.value && activeMediaUrl) {
			rememberCors(activeMediaUrl, true);
		}
	},
	handleNativeError: () => {
		void onError();
	},
});

function isCaptionsSupported(): boolean {
	return subtitleSources.value.length > 0;
}

function setCaptionsEnabled(enabled: boolean): void {
	if (!videoElem.value) {
		console.error("player not ready");
		return;
	}
	captionsDisabled = !enabled && !subtitles.failed.value;
	if (enabled) {
		let trackIdx = captions.currentTrack.value;
		if (trackIdx === null || trackIdx < 0 || !subtitleSources.value[trackIdx]) {
			trackIdx = 0;
		}
		captions.reportState({ enabled: true, currentTrack: trackIdx });
		void applyActiveTrack(trackIdx, true);
	} else {
		captions.reportState({ enabled: false });
		void applyActiveTrack(-1, false);
	}
}

function isCaptionsEnabled(): boolean {
	if (!videoElem.value) {
		return false;
	}
	if (subtitles.assVisible.value) {
		return true;
	}
	return Array.from(videoElem.value.textTracks).find(t => t.mode === "showing") !== undefined;
}

function getCaptionsTracks(): CaptionTrack[] {
	return subtitleSources.value.map(track => ({
		kind: "subtitles",
		label: track.name,
		format: track.format,
		srclang: track.srclang,
		default: track.default,
	}));
}

function setCaptionsTrack(track: number): void {
	if (!subtitleSources.value[track]) {
		return;
	}
	if (!videoElem.value) {
		console.error("player not ready");
		return;
	}
	captionsDisabled = false;
	captions.reportState({ currentTrack: track, enabled: true });
	void applyActiveTrack(track, true);
}

function isQualitySupported(): boolean {
	return manifest.value !== null && manifest.value.sources.length > 1;
}

function getVideoTracks(): VideoTrack[] {
	if (!manifest.value) {
		return [];
	}
	return manifest.value.sources.map(s => ({
		label: s.quality,
		width: 0,
		height: s.quality,
	}));
}

function setVideoTrack(idx: number): void {
	if (!manifest.value || !videoElem.value) {
		return;
	}
	const source = manifest.value.sources[idx];
	if (!source || source.url === activeMediaUrl) {
		return;
	}
	activeMediaUrl = source.url;
	corsProbe = undefined;
	corsFallbackPending = false;
	native.recovery.retry();
	qualities.currentVideoTrack.value = idx;
}

function isAutoQualitySupported(): boolean {
	return false;
}

function getCurrentActiveQuality(): number | null {
	if (!videoElem.value || !manifest.value) {
		return null;
	}
	return manifest.value.sources.findIndex(s => s.url === activeMediaUrl);
}

function applySurfaceVolume() {
	const video = videoElem.value;
	if (!video) {
		return;
	}
	video.volume = volume.isMuted.value ? 0 : Math.min(1, Math.max(0, effectiveVolume.value / 100));
	video.muted = volume.isMuted.value;
}

watch(volume.isMuted, muted => {
	if (videoElem.value) {
		videoElem.value.muted = muted;
	}
});

/** Replaces the video element and waits for the new one to be bound before it is used. */
async function remountSurfaceNow() {
	subtitles.destroy();
	native.teardownMediaElement();
	surfaceGeneration.value++;
	await nextTick();
	if (disposed) {
		return;
	}
	if (videoElem.value) {
		videoElem.value.referrerPolicy = referrerPolicyValue(referrerPolicy.value) ?? "";
		// A fresh element starts at 100% and unmuted; restore the room's effective volume so
		// the CORS fallback never blasts audio.
		applySurfaceVolume();
	}
	native.loadingState.reattach();
}

function remountSurface() {
	return enqueueSurfaceTask(remountSurfaceNow);
}

function loadVideoSource() {
	const generation = ++sourceGeneration;
	manifestRequest?.abort();
	return enqueueSurfaceTask(() => loadVideoSourceNow(generation));
}

function loadVideoSourceNow(generation: number): Promise<void> | void {
	if (!videoElem.value || disposed || generation !== sourceGeneration) {
		return;
	}
	// A media element routed through Web Audio cannot be un-routed; a no-CORS source needs a
	// fresh element or it would play silently.
	if (!sourceAllowsCors.value && native.audioBoost.hasActiveGraph()) {
		return remountSurfaceNow().then(() => beginVideoSourceLoad(generation));
	}
	beginVideoSourceLoad(generation);
}

function beginVideoSourceLoad(generation: number) {
	if (disposed || generation !== sourceGeneration || !videoElem.value) {
		return;
	}
	loadedSourceKey = currentLoadKey();
	captionsDisabled = false;
	native.loadingState.reset();
	manifestRequest?.abort();
	native.recovery.reset();
	crossoriginEnabled.value = sourceAllowsCors.value;
	corsFallbackPending = false;
	corsProbe = undefined;
	activeMediaUrl = "";
	videoElem.value.pause();
	videoElem.value.removeAttribute("src");
	videoElem.value.referrerPolicy = referrerPolicyValue(referrerPolicy.value) ?? "";
	videoElem.value.load();
	void applyActiveTrack(-1, false);
	native.audioBoost.resetFailedSetup();
	manifest.value = null;
	videoElem.value.poster = thumbnail.value ?? "";
	emit("buffering");
	// The control API can accept play/pause/seek while a manifest is still loading.
	emit("apiready");
	// Do not hold the surface queue while a manifest request is in flight: a newer source
	// aborts it and must be able to start without waiting for the old fetch to settle.
	void resolveVideoSource(generation);
}

async function resolveVideoSource(generation: number) {
	if (!videoElem.value || generation !== sourceGeneration) {
		return;
	}
	if (videoMime.value === "application/json") {
		manifestRequest?.abort();
		const request = new AbortController();
		manifestRequest = request;
		try {
			const response = await fetch(videoUrl.value, {
				signal: request.signal,
				referrerPolicy: referrerPolicyValue(referrerPolicy.value),
			});
			if (generation !== sourceGeneration || request.signal.aborted) {
				return;
			}
			if (!response.ok) {
				native.recovery.handleError({
					type: "network",
					retryable: ![400, 401, 403, 404, 410].includes(response.status),
				});
				return;
			}
			const [data, { CustomMediaManifestSchema }] = await Promise.all([
				response.json(),
				import("ott-common/models/zod-schemas.js"),
			]);
			if (generation !== sourceGeneration || request.signal.aborted) {
				return;
			}
			const parsed = CustomMediaManifestSchema.safeParse(data);
			if (!parsed.success || parsed.data.sources.length === 0) {
				native.recovery.handleError({ type: "unsupported", retryable: false });
				return;
			}
			manifest.value = parsed.data;
		} catch (e) {
			if (generation === sourceGeneration && !request.signal.aborted) {
				console.warn("DirectPlayer: failed to fetch manifest:", e);
				native.recovery.handleError({
					type: e instanceof SyntaxError ? "unsupported" : "network",
				});
			}
			return;
		}
		activeMediaUrl = manifest.value.sources[0].url;
		qualities.videoTracks.value = getVideoTracks();
		qualities.currentVideoTrack.value = 0;
	} else {
		activeMediaUrl = videoUrl.value;
		qualities.videoTracks.value = [];
		qualities.currentVideoTrack.value = -1;
	}

	if (generation !== sourceGeneration) {
		return;
	}
	const defaultTrackIdx = subtitleSources.value.findIndex(t => t.default);
	captions.reportState({
		tracks: getCaptionsTracks(),
		currentTrack: defaultTrackIdx,
		enabled: defaultTrackIdx !== -1,
	});
	if (defaultTrackIdx !== -1) {
		// Do not await JASSUB worker/WASM initialization before loading the video src.
		void applyActiveTrack(defaultTrackIdx, true);
	}

	if (!videoElem.value || generation !== sourceGeneration) {
		return;
	}
	videoElem.value.src = activeMediaUrl;
	videoElem.value.load();
	// Refresh capabilities now that a custom manifest's quality and caption tracks are known.
	emit("apiready");
}

async function fallbackWithoutCors(generation: number) {
	if (disposed || generation !== sourceGeneration || !crossoriginEnabled.value) {
		return;
	}
	console.warn("DirectPlayer: retrying without crossorigin:", videoElem.value?.error);
	crossoriginEnabled.value = false;
	// Change the attribute before load(), not after the next Vue patch.
	videoElem.value?.removeAttribute("crossorigin");
	corsFallbackPending = true;
	if (native.audioBoost.hasActiveGraph()) {
		await remountSurface();
		if (generation !== sourceGeneration || disposed) {
			return;
		}
		void applyActiveTrack(captions.currentTrack.value ?? -1, captions.isCaptionsEnabled.value);
	}
	if (generation !== sourceGeneration || disposed) {
		return;
	}
	native.recovery.retry();
}

async function onError() {
	const error = nativeMediaError(videoElem.value?.error ?? null);
	if (!error) {
		return;
	}
	if (error.type === "unsupported") {
		// Code 4 conflates CORS denial, format/decode failures and an unreachable host.
		// Ask the network before dropping crossorigin or poisoning the origin verdict.
		const probeGen = sourceGeneration;
		const probeUrl = activeMediaUrl;
		if (!probeUrl) {
			native.recovery.handleError(error);
			return;
		}
		const canFallback = crossoriginEnabled.value;
		if (!corsProbe) {
			corsProbe = probeSourceCors(probeUrl, referrerPolicyValue(referrerPolicy.value));
		}
		const probe = corsProbe;
		void probe.then(result => {
			if (disposed || probeGen !== sourceGeneration) {
				return;
			}
			if (canFallback && result === "denied") {
				void fallbackWithoutCors(probeGen);
				return;
			}
			console.warn("DirectPlayer: media error:", videoElem.value?.error);
			native.recovery.handleError({
				...error,
				sourceUnreachable: result === "unreachable",
			});
		});
		return;
	}
	console.warn("DirectPlayer: media error:", videoElem.value?.error);
	native.recovery.handleError(error);
}

onMounted(() => {
	native.loadingState.attach();
	void loadVideoSource();
});

watch([videoUrl, videoMime, referrerPolicy], () => {
	sourceLoadingInTick = true;
	void nextTick().then(() => {
		sourceLoadingInTick = false;
	});
	void loadVideoSource();
});

watch(subtitleUrl, async () => {
	if (
		videoMime.value === "application/json" ||
		sourceLoadingInTick ||
		currentLoadKey() !== loadedSourceKey
	) {
		return;
	}
	const enabled = !captionsDisabled;
	const tracks = getCaptionsTracks();
	const track = tracks.length > 0 ? 0 : -1;
	captions.reportState({
		supported: isCaptionsSupported(),
		tracks,
		currentTrack: track,
		enabled: track !== -1 && enabled,
	});
	await applyActiveTrack(track, track !== -1 && enabled);
});

onBeforeUnmount(() => {
	disposed = true;
	subtitles.dispose();
	sourceGeneration++;
	manifestRequest?.abort();
	native.dispose();
});

defineExpose({
	supportsRateBend: true,
	getVideoElement: () => videoElem.value,
	isVideoEnhancementSupported: () => !!videoElem.value && crossoriginEnabled.value,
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
	MediaPlayerWithPlaybackRate &
	MediaPlayerWithAudioBoost &
	MediaPlayerWithQuality);
</script>
