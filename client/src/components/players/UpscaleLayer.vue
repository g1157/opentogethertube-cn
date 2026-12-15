<template>
	<div class="upscale-layer">
		<div ref="canvasHost" class="upscale-canvas-host"></div>
		<!-- The AI tiers can spend seconds downloading the driver and compiling the pipeline
		     before the first frame lands; without this the picture just looks unchanged. -->
		<div
			v-if="preparing"
			class="upscale-preparing"
			data-cy="upscale-preparing"
			role="status"
			aria-live="polite"
		>
			<span class="upscale-preparing-label">{{ $t("room.upscale.preparing") }}</span>
			<span class="upscale-preparing-hint">{{ $t("room.upscale.preparing-hint") }}</span>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { useStore } from "@/store";
import type { SettingsState } from "@/stores/settings";
import { PACING_DROPPED, PACING_MIN_FRAMES, pacingVerdict } from "@/util/upscale/pacing";
import {
	canAffordCnnUpscale,
	computeCanvasSize,
	isCnnUpscaleTier,
	ladderFloorScale,
	MAX_DPR,
} from "@/util/upscale/scale";
import type { Anime4KVariant } from "@/util/upscale/anime4k";
import type { UpscaleRenderer } from "@/util/upscale/upscale-renderer";
import { existingContext } from "@/util/upscale/webgl-context";
import { probeAdapter } from "@/util/upscale/adapter";
import { pictureInPictureActive } from "@/util/picture-in-picture";
import {
	enhancementPacing,
	reportEnhancementError,
	reportEnhancementBackend,
	reportEnhancementTarget,
} from "@/util/upscale/status";
import toast from "@/util/toast";

const props = defineProps<{
	video?: HTMLVideoElement;
	mode: "sharpen" | "film" | "anime4k" | "anime4k-quality" | "anime4k-ultra";
}>();

const store = useStore();
const canvasHost = ref<HTMLElement | null>(null);

// Degrade ladder, walked one rung per confirmed bad window.
const SCALE_STEPS = [3, 2.5, 2, 1.5, 1, 0.75, 0.5, 0.25] as const;
// A gap this long between presented frames means nothing was being drawn — a pause, a
// seek, a rebuffer or a backgrounded tab. That time says nothing about the device, so
// the measurement restarts instead of scoring it as an abysmal frame rate: a judge that
// accepts a handful of frames would otherwise read the pause as a few fps.
const STALL_MS = 1000;
// One bad window is a hiccup — another app taking the GPU, a heavy scene, a garbage
// collection pause. Two in a row is the device saying the tier does not fit, and a
// genuinely overloaded device fails both windows after the initial warmup.
const BAD_WINDOWS_BEFORE_DEGRADE = 2;

let renderer: UpscaleRenderer | null = null;
let canvas: HTMLCanvasElement | null = null;
/**
 * Whether the running pipeline captured its output size at build time. Only the WebGPU
 * presets do; the WebGL2 chains (including the AI tiers when WebGPU is unavailable) read
 * the canvas every frame, so they are resized rather than rebuilt.
 */
let capturedTarget = false;
let webGpuVariant: Anime4KVariant | null = null;
let boxObserver: ResizeObserver | undefined;

function selectWebGpuVariant(): Anime4KVariant {
	if (effectiveMode() === "anime4k-quality") {
		return "quality";
	}
	// Keep explicit quality choices intact. Automatic playback on a limited adapter
	// can still run a CNN at the requested target instead of falling straight to Film.
	if (
		store.state.settings.upscaleAutoDegrade &&
		(probeAdapter().class === "integrated" || window.matchMedia?.("(pointer: coarse)").matches)
	) {
		return "smooth";
	}
	return "fast";
}

let generation = 0;
let startAbort: AbortController | undefined;
let monitorFrame: number | undefined;
/** The element the pending monitor callback was registered on; props.video may be newer. */
let monitorElement: HTMLVideoElement | null = null;
let monitorWindowStart = 0;
let monitorFrames = 0;
let lastPresented: number | undefined;
let missedCallbacks = 0;
let gpuSkipsAtStart = 0;
let attemptsAtStart = 0;
/** Media times of the distinct frames in the window, for the pacing estimate. */
let monitorMediaTimes: number[] = [];
let lastMediaTime = Number.NaN;
/** Media-pipeline drop counters at the start of the window, for its drop ratio. */
let monitorDroppedAtStart = 0;
let monitorTotalAtStart = 0;
// Negative infinity rather than 0, so "no frame yet" cannot be confused with a clock
// that legitimately reads 0.
let lastFrameAt = Number.NEGATIVE_INFINITY;
// A rebuild pays for itself in a first frame and a fresh set of render targets, so the monitoring
// window that starts with one is not evidence about the device and is thrown away unread.
let monitorSkipWindow = false;
/**
 * True until the first long gap after a rebuild has been discounted. It is a separate flag from
 * `monitorSkipWindow` because the two cover different costs — the rebuild's first frame versus its
 * first measuring window — and a 1 fps tier never finishes that window: one shared flag would either
 * score the rebuild itself or swallow every later gap.
 */
let monitorGapSkip = false;
/** Consecutive windows that judged the tier too heavy; see BAD_WINDOWS_BEFORE_DEGRADE. */
let monitorBadWindows = 0;

/**
 * A canvas keeps whatever context type it was first asked for, so WebGL2 and WebGPU each get a
 * canvas of their own — and each of those is kept for the life of the layer, because rebuilding
 * on the same canvas preserves its context and the programs linked on it (see the program cache
 * in cas.ts). Linking the heavy chain's 55 shaders again on every tier switch, scale step and
 * fullscreen toggle was the most visible part of those rebuilds.
 */
type CanvasKind = "webgl2" | "webgpu";
const canvases: Record<CanvasKind, HTMLCanvasElement | null> = { webgl2: null, webgpu: null };

function acquireCanvas(kind: CanvasKind): HTMLCanvasElement | null {
	const host = canvasHost.value;
	if (!host) {
		return null;
	}
	let element = canvases[kind];
	if (!element) {
		element = document.createElement("canvas");
		element.className = "upscale-canvas";
		element.setAttribute("aria-hidden", "true");
		canvases[kind] = element;
	}
	// Only one canvas may be on screen: whichever tier is not running must not show through.
	if (host.firstElementChild !== element || host.childElementCount !== 1) {
		host.replaceChildren(element);
	}
	return element;
}

/** Tiers that pay a driver download or a large shader compile before their first frame. */
function needsPreparation(mode: string): boolean {
	return mode === "anime4k" || mode === "anime4k-quality" || mode === "anime4k-ultra";
}

/**
 * Whether the save-data correction still stands. It is the reason an AI tier is not running, so
 * it is dropped as soon as a tier is picked by hand; see `applySaveDataPreference`.
 */
let saveDataCorrection = false;

/**
 * The tier this layer actually builds, which is what every layout and fallback decision here
 * has to agree with. Save-Data turns the requested AI tier into the WebGL sharpening chain —
 * unless the visitor picked one since, which is a fresh choice and wins.
 */
function effectiveMode() {
	return saveDataCorrection && needsPreparation(props.mode) ? "sharpen" : props.mode;
}

/**
 * The badge says an AI tier is on its way, which is all that can honestly be said: the driver
 * chunk's size is known but its progress is not, so there is no percentage to show. It waits a
 * beat first — a warm start finishes inside a few frames and must not flash a chip over the video.
 */
const PREPARING_DELAY_MS = 300;
const preparing = ref(false);
let preparingTimer: ReturnType<typeof setTimeout> | undefined;

function beginPreparing(): void {
	endPreparing();
	preparingTimer = setTimeout(() => {
		preparingTimer = undefined;
		preparing.value = true;
	}, PREPARING_DELAY_MS);
}

function endPreparing(): void {
	if (preparingTimer !== undefined) {
		clearTimeout(preparingTimer);
		preparingTimer = undefined;
	}
	preparing.value = false;
}

/** The CNN tiers that pay the extra pixels for Anime4K's upscale stage, on a pointer device. */
const cnnTier = () => isCnnUpscaleTier(effectiveMode()) && canAffordCnnUpscale();
/**
 * Whether the running pipeline should keep the CNN's 1.25x floor. Only the WebGPU presets can
 * afford the x2 intermediates it buys (see `usesCnnSupersampling`); the WebGL2 chains re-plan
 * from the canvas size every frame, so the floor is taken back as soon as one of them starts.
 */
const supersample = () => cnnTier() && capturedTarget;

/** Sizes the target for the current source and box the picture is displayed in. */
function targetSize(video: HTMLVideoElement, cnnUpscale: boolean) {
	const box = video.getBoundingClientRect();
	return computeCanvasSize({
		nativeWidth: video.videoWidth,
		nativeHeight: video.videoHeight,
		boxWidth: box.width,
		boxHeight: box.height,
		dpr: Math.min(window.devicePixelRatio || 1, MAX_DPR),
		requestedScale: store.state.settings.upscaleScale,
		cnnUpscale,
		fillMode: store.state.settings.videoFillMode,
	});
}

function sizeCanvas(video: HTMLVideoElement, target: HTMLCanvasElement, cnnUpscale: boolean) {
	const size = targetSize(video, cnnUpscale);
	if (target.width !== size.width) {
		target.width = size.width;
	}
	if (target.height !== size.height) {
		target.height = size.height;
	}
}

function scheduleMonitor() {
	if (monitorElement && monitorFrame !== undefined) {
		// Cancelling has to happen on the element the callback was registered on; after an
		// element switch props.video would only swallow the id on the wrong element.
		monitorElement.cancelVideoFrameCallback(monitorFrame);
	}
	const video = props.video;
	monitorFrame = video?.requestVideoFrameCallback(monitorPerformance);
	monitorElement = video ?? null;
}

/** Starts a fresh measuring window, dropping whatever the previous one held. */
function resetMonitorWindow(now = performance.now()) {
	monitorWindowStart = now;
	monitorFrames = 0;
	lastPresented = undefined;
	missedCallbacks = 0;
	gpuSkipsAtStart = renderer?.skippedFrames?.() ?? 0;
	attemptsAtStart = renderer?.frameAttempts?.() ?? 0;
	renderer?.timing?.reset();
	monitorMediaTimes = [];
	lastMediaTime = Number.NaN;
	let dropped = 0;
	let total = 0;
	try {
		const quality = props.video?.getVideoPlaybackQuality?.();
		dropped = quality?.droppedVideoFrames ?? 0;
		total = quality?.totalVideoFrames ?? 0;
	} catch {
		// A player without these counters simply never triggers the drop signal.
	}
	monitorDroppedAtStart = dropped;
	monitorTotalAtStart = total;
}

function monitorPerformance(_now: number, metadata: VideoFrameCallbackMetadata) {
	const video = props.video;
	if (!video || video !== monitorElement) {
		// A callback that outlived its element: the new element gets its own schedule, and
		// this stale chain must not re-arm itself on top of it.
		return;
	}
	monitorFrame = undefined;
	const now = performance.now();
	if (video.paused || video.seeking || video.readyState < video.HAVE_FUTURE_DATA) {
		// Paused videos produce no frames; counting that time would look like 0 fps.
		resetMonitorWindow(now);
		monitorBadWindows = 0;
		scheduleMonitor();
		return;
	}
	if (document.hidden) {
		// A hidden tab is throttled by the browser, and nobody is looking at the picture
		// anyway, so what its frames do here says nothing about the device.
		resetMonitorWindow();
		monitorBadWindows = 0;
		scheduleMonitor();
		return;
	}
	if (now - lastFrameAt > STALL_MS) {
		// requestVideoFrameCallback stops firing while the video is paused, so the paused
		// check above may never run; this is what actually catches it. Without it, resuming
		// after a pause scores the whole pause as one window and degrades on the first frame.
		//
		// A long gap is not always a stall, though: a renderer that cannot keep up presents one
		// frame per second too, and only the media clock tells the two apart. `currentTime`
		// keeps advancing while a playing element is being dropped and freezes when the pipeline
		// stopped producing frames (a rebuffer, a pause, a background tab). Treating the slow
		// case as a stall left the tier running forever: every callback reset the window before
		// it could reach six seconds, so a 0.9 fps chain never reached a verdict at all — which
		// is exactly the shape "the AI tier is unusable and never steps down" has on an
		// integrated GPU.
		const previousMediaTime = lastMediaTime;
		const wallGap = (now - lastFrameAt) / 1000;
		const currentMediaTime = metadata?.mediaTime ?? video.currentTime;
		const crawling =
			!video.seeking &&
			video.readyState >= video.HAVE_FUTURE_DATA &&
			Number.isFinite(previousMediaTime) &&
			currentMediaTime - previousMediaTime >= wallGap * 0.5;
		resetMonitorWindow(now);
		if (monitorGapSkip) {
			// The gap belongs to the rebuild that just started the window. It is spent now: at one
			// frame per second no window ever reaches six seconds, so a flag that waits for a judged
			// window would suppress every later gap as well.
			monitorGapSkip = false;
			monitorBadWindows = 0;
		} else if (crawling) {
			// One bad window's worth of evidence: the clock ran for a second and one frame came
			// out of it. Two in a row walk the ladder, the same as two judged windows.
			noteBadWindow(video);
		} else {
			monitorBadWindows = 0;
		}
	}
	lastFrameAt = now;
	const presented = metadata?.presentedFrames;
	if (Number.isFinite(presented)) {
		if (lastPresented !== undefined && presented > lastPresented) {
			missedCallbacks += presented - lastPresented - 1;
		}
		lastPresented = presented;
	}
	// One presented frame, unless the browser is re-presenting the same media frame (a
	// rate-change re-time); a repeat is not another frame the renderer had to keep up with.
	const mediaTime = metadata?.mediaTime ?? video.currentTime;
	if (Number.isNaN(lastMediaTime) || Math.abs(mediaTime - lastMediaTime) >= 1e-4) {
		lastMediaTime = mediaTime;
		monitorFrames++;
		monitorMediaTimes.push(mediaTime);
	}
	scheduleMonitor();
	// When a hardware queue or the compositor can count lost frames, use short
	// windows. With timestamps alone keep the conservative cadence estimate.
	const measured = lastPresented !== undefined || !!renderer?.skippedFrames;
	const windowMs = measured && monitorFrames >= PACING_MIN_FRAMES ? 2000 : 6000;
	if (now - monitorWindowStart < windowMs) {
		return;
	}
	// The media pipeline's own counters for this window: an evenly thinned presentation
	// looks self-consistent to the cadence estimate, while these still report the drops.
	let droppedFrames: number | undefined;
	let totalFrames: number | undefined;
	try {
		const quality = video.getVideoPlaybackQuality?.();
		if (quality) {
			const dropped = quality.droppedVideoFrames - monitorDroppedAtStart;
			const total = quality.totalVideoFrames - monitorTotalAtStart;
			if (dropped >= 0 && total >= 0) {
				droppedFrames = dropped;
				totalFrames = total;
			}
		}
	} catch {
		// No counters here; the cadence checks stand alone for this window.
	}
	const gpuSkips = Math.max(0, (renderer?.skippedFrames?.() ?? 0) - gpuSkipsAtStart);
	const assisted = renderer?.frameAssistActive?.() ?? false;
	const attempts = Math.max(0, (renderer?.frameAttempts?.() ?? monitorFrames) - attemptsAtStart);
	if (renderer?.frameAttempts) {
		enhancementPacing.value = {
			attempts,
			skipped: gpuSkips,
			assisted,
			elapsedMs: now - monitorWindowStart,
			queueP95Ms: renderer.timing?.completionP95(),
		};
	}
	// With assistance, successful extra samples replace the corresponding missing callbacks.
	// The GPU queue still owns its own skips, and decoder losses remain independent.
	const recovered = assisted ? Math.max(0, attempts - monitorFrames) : 0;
	if (
		!assisted &&
		totalFrames &&
		!gpuSkips &&
		(droppedFrames ?? 0) / totalFrames <= PACING_DROPPED &&
		missedCallbacks >= 3 &&
		missedCallbacks / (monitorFrames + missedCallbacks) > PACING_DROPPED
	) {
		renderer?.enableFrameAssist?.();
	}
	const verdict = pacingVerdict({
		frameCount: assisted ? attempts : monitorFrames,
		elapsedMs: now - monitorWindowStart,
		mediaTimes: monitorMediaTimes,
		droppedFrames,
		totalFrames,
		missedCallbacks: Math.max(0, missedCallbacks - recovered),
		gpuSkips,
		playbackRate: video.playbackRate,
	});
	resetMonitorWindow(now);
	if (monitorSkipWindow) {
		// The window began at a rebuild, so its first frames were the rebuild itself. Judge the
		// window after this one rather than stepping down on a cost that has already been paid.
		monitorSkipWindow = false;
		return;
	}
	if (!verdict.judged) {
		// Too few frames arrived to say anything (a stall owns that case).
		return;
	}
	if (!verdict.degrade) {
		// Healthy: whatever the previous window looked like, the tier is keeping up now.
		monitorBadWindows = 0;
		return;
	}
	noteBadWindow(video);
}

/**
 * Records one window that judged the tier too heavy, and walks the ladder when the device has
 * confirmed it twice. Shared by the judged windows and by the long gaps a crawling renderer
 * leaves, so a 1 fps tier steps down by the same rule as a 12 fps one.
 */
function noteBadWindow(video: HTMLVideoElement) {
	if (!store.state.settings.upscaleAutoDegrade) {
		// The user chose to keep the enhancement on and absorb the stutter.
		return;
	}
	monitorBadWindows++;
	if (monitorBadWindows < BAD_WINDOWS_BEFORE_DEGRADE) {
		return;
	}
	degradeOneStep(video, canvas);
}

/**
 * The next rung down, ending in turning the enhancement off. Only render size and the
 * algorithm appear here: lowering the sharpen strength changes one uniform while the
 * shader still samples five texels per pixel, so it would spend a whole window waiting
 * to see no improvement. The slider is a quality control, not a performance one.
 */
function pickDegradeStep(
	video: HTMLVideoElement,
	target: HTMLCanvasElement,
): Partial<SettingsState> {
	if (effectiveMode() === "anime4k-ultra") {
		// The heavy chain gives way to the everyday AI tier first: same network family, a
		// fraction of the passes.
		return { upscaleMode: "anime4k" };
	}
	if (effectiveMode() === "anime4k-quality") {
		// The heavy A+A chain gives way first: the fast preset keeps the same upscale
		// for about half the GPU cost.
		return { upscaleMode: "anime4k" };
	}
	if (effectiveMode() === "anime4k") {
		// The CNN runs at the source resolution, so shrinking the render target buys
		// almost nothing; switching to the cheaper pass is the step that actually helps.
		return { upscaleMode: "film" };
	}
	if (effectiveMode() === "film") {
		// The film chain is the heavier of the two WebGL2 tiers; plain sharpening is what
		// is left before the ladder starts shrinking the render target.
		return { upscaleMode: "sharpen" };
	}
	// The canvas may already sit below 1x when "auto" sized it to the displayed box,
	// so step down from what is actually rendered rather than from the named tier.
	const currentScale = target.width / Math.max(1, video.videoWidth);
	// Below the display box the shader's own filtering decides the picture and the result is
	// softer than the plain video, so the ladder ends there instead of stepping past it.
	const box = video.getBoundingClientRect();
	const floor = ladderFloorScale({
		nativeWidth: video.videoWidth,
		nativeHeight: video.videoHeight,
		boxWidth: box.width,
		boxHeight: box.height,
		dpr: Math.min(window.devicePixelRatio || 1, MAX_DPR),
		fillMode: store.state.settings.videoFillMode,
	});
	const scaleStep = SCALE_STEPS.find(step => step < currentScale - 0.01 && step >= floor - 0.01);
	if (scaleStep !== undefined) {
		// Store an explicit multiplier so the ladder and "auto" cannot fight over it.
		return { upscaleScale: scaleStep };
	}
	return { upscaleMode: "off" };
}

function degradeOneStep(video: HTMLVideoElement | undefined, target: HTMLCanvasElement | null) {
	if (!video || !target) {
		return;
	}
	const step = pickDegradeStep(video, target);
	toast.add({
		style: ToastStyle.Neutral,
		level: "content",
		content: i18n.global.t(
			probeAdapter().class === "integrated"
				? "room.upscale.degraded-integrated-gpu"
				: "room.upscale.degraded",
			{
				target: step.upscaleMode
					? i18n.global.t(`room.upscale.short.${step.upscaleMode}`)
					: `${step.upscaleScale}×`,
			},
		),
		duration: 3500,
	});
	// Transient on purpose: the ladder reacts to this device and this moment (another tab on
	// the GPU, a heavy scene), and persisting it would quietly replace the tier the user
	// picked with the tier their slowest minute produced.
	store.commit("settings/UPDATE_TRANSIENT", step);
	// Give the new setting a full window to prove itself before stepping again,
	// whichever watcher it woke.
	monitorBadWindows = 0;
	resetMonitorWindow();
}

// A size change after it settles costs a rebuild (WebGPU bakes its target in) or a re-plan plus
// a fresh set of render targets (WebGL2, up to ~390 MiB of half-float textures for the HQ chain at
// 4K), so the viewport has to settle first: one update per settled size, not one per resize event
// while a window edge is being dragged. A media element's own `resize` — an HLS variant switch —
// shares the timer for the same reason.
const VIEWPORT_SETTLE_MS = 250;
let viewportTimer: ReturnType<typeof setTimeout> | undefined;
/** The intrinsic size the current pipeline was built for, so a resize can be compared. */
let lastVideoSize = { width: 0, height: 0 };

function scheduleTargetUpdate() {
	if (viewportTimer !== undefined) {
		clearTimeout(viewportTimer);
	}
	viewportTimer = setTimeout(() => {
		viewportTimer = undefined;
		if (!renderer || !props.video || !canvas) {
			return;
		}
		if (capturedTarget) {
			const video = props.video;
			const size = targetSize(video, supersample());
			if (
				video.videoWidth === lastVideoSize.width &&
				video.videoHeight === lastVideoSize.height &&
				canvas.width === size.width &&
				canvas.height === size.height
			) {
				return;
			}
			// The WebGPU presets capture their target size when the pipeline is built, so entering
			// fullscreen (or resizing the window) has to rebuild them — otherwise the canvas keeps
			// the old resolution and the browser stretches it, which loses exactly what the tier
			// bought.
			void start();
			return;
		}
		// The WebGL2 chains read the canvas size every frame and re-plan in place, so the target is
		// all that has to move. Nothing is re-linked: the programs are cached per GL context.
		sizeCanvas(props.video, canvas, supersample());
		renderer.redraw?.();
	}, VIEWPORT_SETTLE_MS);
}

function handleViewportChange() {
	if (!renderer || !props.video || !canvas) {
		return;
	}
	scheduleTargetUpdate();
}

function stopRenderers() {
	generation++;
	startAbort?.abort();
	startAbort = undefined;
	// Whatever was preparing is either gone or about to be replaced by the next start.
	endPreparing();
	if (viewportTimer !== undefined) {
		clearTimeout(viewportTimer);
		viewportTimer = undefined;
	}
	renderer?.stop();
	renderer = null;
	canvas = null;
	capturedTarget = false;
	webGpuVariant = null;
	reportEnhancementBackend(null);
	enhancementPacing.value = null;
	if (monitorElement && monitorFrame !== undefined) {
		monitorElement.cancelVideoFrameCallback(monitorFrame);
		monitorFrame = undefined;
	}
	monitorElement = null;
}

/**
 * Where to go when the current tier cannot run, and what to tell the viewer. Each
 * WebGPU tier falls back to the next lighter one before giving up the enhancement.
 */
function failureFallback(): { settings: Partial<SettingsState>; message: string } {
	if (effectiveMode() === "anime4k-ultra") {
		return {
			settings: { upscaleMode: "anime4k" },
			message: "room.upscale.anime4k-ultra-fallback",
		};
	}
	if (effectiveMode() === "anime4k-quality") {
		return {
			settings: { upscaleMode: "anime4k" },
			message: "room.upscale.anime4k-quality-fallback",
		};
	}
	if (effectiveMode() === "anime4k") {
		return {
			settings: { upscaleMode: "sharpen" },
			// Only claim a missing WebGPU when it is really missing; anything else is the
			// tier failing, and the reason is kept for the playback details panel.
			message:
				"gpu" in navigator
					? "room.upscale.anime4k-fallback"
					: "room.upscale.webgpu-fallback",
		};
	}
	if (effectiveMode() === "film") {
		// A failed clean chain usually means the driver refused its half-float targets;
		// the plain sharpen tier is the one that has always worked everywhere.
		return { settings: { upscaleMode: "sharpen" }, message: "room.upscale.film-fallback" };
	}
	return { settings: { upscaleMode: "off" }, message: "room.upscale.failed" };
}

function fallBackFromFailure(): void {
	const { settings, message } = failureFallback();
	stopRenderers();
	reportEnhancementTarget(null);
	toast.add({
		style: ToastStyle.Error,
		level: "critical",
		content: i18n.global.t(message),
		duration: 6000,
	});
	store.commit("settings/UPDATE_TRANSIENT", settings);
}

async function start() {
	// The floating window shows the raw video, so a chain started now would draw a picture the
	// room has covered; the watcher below starts it again when PiP closes.
	if (pictureInPictureActive.value) {
		stopRenderers();
		return;
	}
	stopRenderers();
	// Whatever the previous tier reported is stale from here on; the renderer about to be
	// built reports its own target once it has drawn its first frame.
	reportEnhancementTarget(null);
	// The tier this start actually builds: Save-Data may have turned the requested AI tier into
	// the WebGL sharpening chain.
	const mode = effectiveMode();
	if (needsPreparation(mode)) {
		// First frame for this tier is a download and a pipeline compile away.
		beginPreparing();
	}
	const video = props.video;
	// Remember the size this pipeline is built for, so `onVideoResize` can tell a real
	// variant switch from the element re-reporting the size it already has.
	lastVideoSize = { width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0 };
	// The WebGPU attempt needs a canvas that has never handed out a WebGL2 context, so the
	// tier's family decides which one is taken first; a WebGL2 fallback takes its own below.
	const aiTier = mode === "anime4k" || mode === "anime4k-quality";
	let element = video && acquireCanvas(aiTier ? "webgpu" : "webgl2");
	if (!video || !element) {
		endPreparing();
		return;
	}
	// Sized optimistically: a WebGPU preset bakes this size into its pipeline, and it is the one
	// backend that can afford the CNN floor. A WebGL2 fallback takes the floor back below.
	sizeCanvas(video, element, cnnTier());
	const current = ++generation;
	const abort = new AbortController();
	startAbort = abort;
	const onFatal = (message: string) => {
		if (current !== generation) {
			return;
		}
		// A lost WebGL context cannot serve the lighter tier either. Let it take a fresh
		// canvas instead of installing another renderer on the same dead context.
		if (element === canvases.webgl2 && existingContext(element)?.isContextLost()) {
			canvases.webgl2 = null;
			element.remove();
		}
		reportEnhancementError(message);
		fallBackFromFailure();
	};
	// Hold the result locally until the generation check: assigning straight to `renderer`
	// lets a slow start clobber the renderer a newer one already installed, after which
	// nothing holds a reference to stop it and its frame loop and device leak.
	let created: UpscaleRenderer | null = null;
	// Only the WebGPU presets bake the output size in; every other driver re-plans per frame.
	let captured = false;
	let variant: Anime4KVariant | null = null;
	try {
		if (mode === "anime4k-ultra") {
			// Offered only where WebGPU is unavailable, so this is the heavy chain on WebGL2.
			const { startAnime4KUltraRenderer } = await import("@/util/upscale/anime4k-ultra");
			if (current !== generation) {
				return;
			}
			created = startAnime4KUltraRenderer(video, element, onFatal);
		} else if (mode === "anime4k" || mode === "anime4k-quality") {
			// Probe the WebGPU path before importing the driver: the driver pulls a 3.4 MB chunk,
			// and on the platforms that never hand out an adapter (Firefox outside Windows and
			// Nightly, blocklisted drivers) — or that hand out one which cannot write the
			// rgba16float storage textures the Anime4K pipelines need, which is what Firefox's
			// Windows builds have been doing — that download is wasted: the WebGL2 chain below is
			// the tier that actually runs there.
			const { canRunWebGPUEnhancement } = await import("@/util/upscale/webgpu-probe");
			if (current !== generation) {
				return;
			}
			const usable = await canRunWebGPUEnhancement(video);
			if (current !== generation) {
				return;
			}
			if (usable) {
				// WebGPU reports most setup mistakes through error scopes instead of exceptions, so
				// a browser with a partial implementation throws here rather than at the first
				// drawn frame.
				const { startAnime4KRenderer } = await import("@/util/upscale/anime4k");
				if (current !== generation) {
					// Skip building a GPU device only to throw it away.
					return;
				}
				try {
					variant = selectWebGpuVariant();
					created = await startAnime4KRenderer(
						video,
						element,
						variant,
						onFatal,
						abort.signal,
					);
					captured = created !== null;
				} catch (err) {
					if (current !== generation || abort.signal.aborted) {
						return;
					}
					// The same network runs on WebGL2, which every browser has. Only reachable
					// for the tiers that need a GPU: the plain tiers above are already WebGL2.
					console.warn("WebGPU Anime4K unavailable, using the WebGL2 chain:", err);
					created = null;
				}
			}
			if (!created) {
				if (current !== generation) {
					return;
				}
				// The WebGPU attempt may have claimed its own canvas, and a canvas only ever hands
				// out one context type, so the WebGL2 chain takes the WebGL2 one.
				const webglCanvas = acquireCanvas("webgl2");
				if (!webglCanvas) {
					endPreparing();
					return;
				}
				// This second canvas is brand new, so it still holds the 300x150 default. The
				// WebGL2 chain sizes its whole pipeline from the canvas, so without this it drew
				// a 2:1 picture the browser then letterboxed over the 16:9 video. No CNN floor:
				// this backend renders every pass of the chain at whatever the canvas holds.
				sizeCanvas(video, webglCanvas, false);
				if (mode === "anime4k-quality") {
					// The heavy tier runs the same A+A (HQ) chain the WebGPU "quality" preset does,
					// so the two AI tiers differ on WebGL2 the way they do on a WebGPU device.
					const { startAnime4KUltraRenderer } =
						await import("@/util/upscale/anime4k-ultra");
					if (current !== generation) {
						return;
					}
					created = startAnime4KUltraRenderer(video, webglCanvas, onFatal);
				} else {
					const { startAnime4KWebGLRenderer } =
						await import("@/util/upscale/anime4k-webgl");
					if (current !== generation) {
						return;
					}
					created = startAnime4KWebGLRenderer(video, webglCanvas, undefined, onFatal);
				}
				element = webglCanvas;
			}
		} else if (mode === "film") {
			// Live action: clean the source's compression artifacts before the upscale.
			const { startFilmRenderer } = await import("@/util/upscale/film");
			if (current !== generation) {
				return;
			}
			created = startFilmRenderer(
				video,
				element,
				{
					getStrength: () => store.state.settings.upscaleStrength,
				},
				onFatal,
			);
		} else {
			const { startSharpenRenderer } = await import("@/util/upscale/cas");
			if (current !== generation) {
				return;
			}
			created = startSharpenRenderer(
				video,
				element,
				() => store.state.settings.upscaleStrength,
				onFatal,
			);
		}
	} catch (err) {
		if (current !== generation) {
			return;
		}
		console.warn("Video enhancement unavailable:", err);
		reportEnhancementError(err instanceof Error ? err.message : String(err));
		fallBackFromFailure();
		return;
	}
	if (current !== generation) {
		created?.stop();
		return;
	}
	renderer = created;
	canvas = element;
	capturedTarget = captured;
	webGpuVariant = captured ? variant : null;
	// Neither the stream nor the layout waits for a driver download. There was no
	// active renderer to resize during setup, so remeasure before showing the preset.
	const output = captured ? targetSize(video, supersample()) : null;
	if (
		output &&
		(output.width !== canvas.width ||
			output.height !== canvas.height ||
			lastVideoSize.width !== video.videoWidth ||
			lastVideoSize.height !== video.videoHeight ||
			variant !== selectWebGpuVariant())
	) {
		canvas.style.visibility = "hidden";
		void start();
		return;
	}
	canvas.style.visibility = "";
	// The tier is drawing (or is about to on its next frame): nothing left to wait for.
	endPreparing();
	reportEnhancementBackend(captured ? "webgpu" : "webgl2");
	if (!captured) {
		// A WebGL2 chain started after the optimistic sizing above. Take the CNN floor back
		// before its first planned frame: at 1.25x the target sits 4% past Anime4K's 1.2x gate,
		// which runs the x2 stage and renders all 46 passes of the HQ chain at 4K for a picture
		// that is then squeezed into a 1350p canvas. The chain re-plans from the canvas, so this
		// costs one re-size rather than a rebuild.
		lastVideoSize = { width: video.videoWidth, height: video.videoHeight };
		const { width, height } = canvas;
		sizeCanvas(video, canvas, false);
		if (width !== canvas.width || height !== canvas.height) {
			created?.redraw?.();
		}
	}
	// A tier that started cleanly clears the last failure; the panel shows whichever
	// cause is still current. The target label is not cleared here: the renderers report it
	// on their first drawn frame, and start() has already drawn that frame by now.
	reportEnhancementError(null);
	// The tier may have changed, so any evidence gathered before this point describes
	// another pipeline.
	monitorBadWindows = 0;
	resetMonitorWindow();
	lastFrameAt = Number.NEGATIVE_INFINITY;
	monitorSkipWindow = true;
	monitorGapSkip = true;
	scheduleMonitor();
}

function onLoadedMetadata() {
	void start();
}

/**
 * The media element fires `resize` when its intrinsic video size changes without a new
 * resource being loaded: an HLS ladder switching variant, or a manual quality change. The
 * WebGL2 chains read the source and canvas sizes every frame and re-plan in place, so only a
 * canvas resize is needed there. The WebGPU presets capture their target size when the
 * pipeline is built (and read `videoWidth/videoHeight` once in `startAnime4KRenderer`), so
 * they are the only tier that has to rebuild.
 */
function onVideoResize() {
	const video = props.video;
	if (!renderer || !video || !canvas) {
		return;
	}
	const width = video.videoWidth;
	const height = video.videoHeight;
	if (width === lastVideoSize.width && height === lastVideoSize.height) {
		if (capturedTarget && canvas.style.visibility === "hidden") {
			renderer.redraw?.();
			if (canvas) {
				canvas.style.visibility = "";
			}
		}
		return;
	}
	// WebGPU skips mismatched uploads. Reveal the native frames while the stream settles.
	if (capturedTarget) {
		canvas.style.visibility = "hidden";
	} else {
		lastVideoSize = { width, height };
	}
	// One variant switch is one update: the WebGL2 canvas gets the variant's own aspect (the
	// chain re-plans on the next frame), a WebGPU preset is rebuilt. Both wait out a ladder that
	// is still settling.
	scheduleTargetUpdate();
}

function restartMeasurement() {
	enhancementPacing.value = null;
	// A seek moves the media clock: the frames before and after it sit at different places in
	// the media, so the clock difference between them is not a frame the renderer failed to
	// keep up with. Room-sync hard seeks, other viewers' seeks and manual drags all land here.
	// The window restarts, and the one after it — the seek's own rebuffering — goes unjudged.
	monitorBadWindows = 0;
	resetMonitorWindow();
	monitorSkipWindow = true;
	lastFrameAt = Number.NEGATIVE_INFINITY;
}

function attachVideo(video: HTMLVideoElement | undefined) {
	if (video) {
		if (typeof ResizeObserver !== "undefined") {
			// Sidebar drags and theater mode change the box without resizing the window.
			boxObserver = new ResizeObserver(handleViewportChange);
			boxObserver.observe(video);
		}
		video.addEventListener("loadedmetadata", onLoadedMetadata);
		video.addEventListener("seeking", restartMeasurement);
		video.addEventListener("waiting", restartMeasurement);
		video.addEventListener("pause", restartMeasurement);
		document.addEventListener("visibilitychange", restartMeasurement);
		video.addEventListener("resize", onVideoResize);
	}
}

function detachVideo(video: HTMLVideoElement | undefined) {
	if (video) {
		boxObserver?.disconnect();
		boxObserver = undefined;
		video.removeEventListener("loadedmetadata", onLoadedMetadata);
		video.removeEventListener("seeking", restartMeasurement);
		video.removeEventListener("waiting", restartMeasurement);
		video.removeEventListener("pause", restartMeasurement);
		document.removeEventListener("visibilitychange", restartMeasurement);
		video.removeEventListener("resize", onVideoResize);
	}
}

watch(
	() => props.video,
	(video, oldVideo) => {
		detachVideo(oldVideo);
		attachVideo(video);
		void start();
	},
);

watch(
	() => props.mode,
	mode => {
		// A tier picked by hand outranks the save-data correction; only the video settings ever
		// select an AI tier, while the degrade ladder only ever steps down from one.
		if (needsPreparation(mode)) {
			saveDataCorrection = false;
		}
		void start();
	},
);

// Firefox keeps painting the page's picture next to its PiP copy. OmniPlayer covers it, and no
// part of the chain can reach the floating window (it carries the raw video), so the renderer is
// stopped for as long as the window is up and rebuilt when it closes.
watch(pictureInPictureActive, active => {
	if (active) {
		stopRenderers();
		reportEnhancementTarget(null);
		return;
	}
	void start();
});

watch(
	() => store.state.settings.upscaleAutoDegrade,
	() => {
		if (webGpuVariant && webGpuVariant !== selectWebGpuVariant()) {
			void start();
		}
	},
);

watch(
	() => store.state.settings.upscaleScale,
	() => {
		const video = props.video;
		if (!video || !canvas) {
			return;
		}
		if (capturedTarget) {
			// The WebGPU presets capture their target size when the pipeline is built.
			void start();
			return;
		}
		// Every other driver reads the canvas size every frame, so a resize is enough.
		sizeCanvas(video, canvas, supersample());
		renderer?.redraw?.();
	},
);

watch(
	() => store.state.settings.upscaleStrength,
	() => renderer?.redraw?.(),
);

// Cover changes the displayed pixel size as well as the crop. WebGL chains re-plan for
// the new canvas in place; WebGPU presets capture their output size and must be rebuilt.
watch(
	() => store.state.settings.videoFillMode,
	() => {
		const video = props.video;
		if (video && canvas) {
			if (capturedTarget) {
				void start();
				return;
			}
			sizeCanvas(video, canvas, supersample());
			renderer?.redraw?.();
		}
	},
);

/**
 * The AI tiers are a bandwidth decision before they are a picture decision: the WebGPU driver
 * alone is 945 KB gzipped, and the first frame waits for that download plus a pipeline compile.
 * A visitor whose browser has been asked to save data therefore starts on the WebGL sharpening
 * chain instead of Anime4K.
 *
 * The correction is transient on purpose. The stored setting keeps the tier the visitor chose on
 * a connection where it was affordable, the video settings show the tier that actually renders,
 * and nothing the visitor picks afterwards is overridden: this runs once, on mount, for the tier
 * inherited from an earlier visit — a tier picked in the settings now is a fresh choice.
 */
let saveDataNoticeShown = false;

function applySaveDataPreference(): boolean {
	// The correction belongs to one mount: a new layer starts from the tier it was handed.
	saveDataCorrection = false;
	if (!needsPreparation(props.mode)) {
		return false;
	}
	const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
		.connection;
	if (connection?.saveData !== true) {
		return false;
	}
	if (!saveDataNoticeShown) {
		// Once per session: the layer remounts with every video, and the reason does not change.
		saveDataNoticeShown = true;
		toast.add({
			style: ToastStyle.Neutral,
			level: "critical",
			content: i18n.global.t("room.upscale.savedata-sharpen"),
			duration: 8000,
		});
	}
	saveDataCorrection = true;
	store.commit("settings/UPDATE_TRANSIENT", { upscaleMode: "sharpen" });
	return true;
}

onMounted(async () => {
	attachVideo(props.video);
	window.addEventListener("resize", handleViewportChange);
	document.addEventListener("fullscreenchange", handleViewportChange);
	// The correction below re-renders the parent, and the mode watcher is what starts the
	// lighter tier; starting here first would build the AI tier we just decided against.
	if (applySaveDataPreference()) {
		const inherited = props.mode;
		await nextTick();
		if (props.mode !== inherited) {
			return;
		}
	}
	void start();
});

onBeforeUnmount(() => {
	window.removeEventListener("resize", handleViewportChange);
	document.removeEventListener("fullscreenchange", handleViewportChange);
	detachVideo(props.video);
	stopRenderers();
	if (canvases.webgl2) {
		try {
			const gl = existingContext(canvases.webgl2);
			gl?.getExtension("WEBGL_lose_context")?.loseContext();
		} catch {
			// Best effort GPU context teardown.
		}
		canvases.webgl2 = null;
	}
	canvases.webgpu = null;
	// The panel would otherwise keep showing the last tier's target after the layer is gone.
	reportEnhancementTarget(null);
});
</script>

<style scoped>
.upscale-layer {
	position: absolute;
	inset: 0;
	pointer-events: none;
}

.upscale-canvas-host {
	position: absolute;
	inset: 0;
}

.upscale-preparing {
	position: absolute;
	top: 8%;
	left: 4%;
	display: flex;
	align-items: center;
	gap: 8px;
	max-width: 70%;
	padding: 6px 10px;
	border-radius: 999px;
	background: rgb(0 0 0 / 0.62);
	color: #fff;
	font-size: clamp(11px, 1.5vw, 14px);
	line-height: 1.3;
	text-shadow: 0 1px 2px rgb(0 0 0 / 0.8);
}

.upscale-preparing-label {
	white-space: nowrap;
}

.upscale-preparing-hint {
	color: rgb(255 255 255 / 0.78);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.upscale-preparing::before {
	content: "";
	flex: none;
	width: 8px;
	height: 8px;
	border-radius: 50%;
	background: currentcolor;
	animation: upscale-preparing-pulse 1.2s ease-in-out infinite;
}

@keyframes upscale-preparing-pulse {
	0%,
	100% {
		opacity: 0.3;
	}

	50% {
		opacity: 1;
	}
}

@media (max-width: 600px) {
	/* The explanation turns a corner chip into a wall of text on a phone. */
	.upscale-preparing-hint {
		display: none;
	}
}
</style>

<!-- biome-ignore lint/suspicious/useScopedStyles: the canvas is built in script, so it never receives this component's scope id and a scoped rule would not match it. -->
<style>
.upscale-canvas {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: contain;
	object-position: 50% 50%;
}
</style>
