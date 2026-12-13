<template>
	<canvas ref="canvasElem" class="danmaku-canvas" aria-hidden="true"></canvas>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import { useStore } from "@/store";
import { DANMAKU_MAX_PER_SECOND } from "@/stores/settings";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { DanmakuEngine, type DanmakuRenderItem } from "@/util/danmaku/engine";
import {
	autoMatch,
	bindingsState,
	danmuApiProvider,
	getBinding,
	getDanmakuApiBase,
	looksLikeRemoteCandidate,
	rememberBinding,
	roomSourceBinding,
	setDanmakuApiBase,
	synthesizeMatchQuery,
	trackUrl,
	type DanmakuBinding,
} from "@/util/danmaku/danmu-api";
import { loadGirigiriTrack } from "@/util/danmaku/girigiri-api";
import { girigiriProvider } from "@/util/danmaku/girigiri";
import { findDanmakuProvider, type DanmakuSource } from "@/util/danmaku/provider";
import { danmakuCanvasDpr } from "@/util/danmaku/canvas-size";
import { shiftDanmakuTime, type DanmakuItem } from "@/util/danmaku/parse";
import type { RoomDanmakuSource } from "ott-common/models/types";
import { useDanmaku } from "../composables";

const props = defineProps<{
	video?: HTMLVideoElement;
	videoUrl: string;
}>();

const store = useStore();
const { available, loadedCount, currentVideoUrl, matching, matchQuery } = useDanmaku();
const canvasElem = ref<HTMLCanvasElement | null>(null);

// girigiri's measured proportions, kept so the picture reads the same: ~19.2px text on a
// 577px-high picture, lanes at 1.1x the font size, an 8s traverse, a thin black outline.
const FONT_RATIO = 0.0333;
const FONT_SIZE_SCALES = { small: 0.8, medium: 1, large: 1.25 } as const;
const MIN_FONT_PX = 12;
const MAX_FONT_PX = 44;
const SCROLL_DURATION_SECONDS = 8;
const MAX_ON_SCREEN = 100;
/**
 * girigiri (and Bilibili behind it) draw danmaku in a CJK UI face with a black outline. The
 * stack prefers the platform's Chinese UI font and falls back to the system face; weight 500
 * keeps the strokes a step lighter than Bilibili's bold look.
 */
const FONT_FAMILY =
	'"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Heiti SC", system-ui, sans-serif';
const FONT_WEIGHT = 500;
/** Outline width as a fraction of the font size, so larger text keeps a readable edge. */
const OUTLINE_WIDTH_RATIO = 0.06;

/**
 * One source for the measuring and drawing passes; a drift between them would put text
 * in the wrong lanes.
 */
function fontSpec(fontPx: number): string {
	return `${FONT_WEIGHT} ${fontPx}px ${FONT_FAMILY}`;
}

let engine: DanmakuEngine | null = null;
let items: DanmakuItem[] | null = null;
let loadGeneration = 0;
let frameRequest = 0;
/** Media time of the last painted frame; an unchanged clock needs no repaint. */
let lastDrawnTime = -1;
/** Track the last "comments loaded" toast was shown for, so moving the offset (which
 * reloads the same track) does not repeat it; a newly bound track still announces itself. */
let lastToastedTrack: string | null = null;
/** What identifies the track `items` came from, and its unshifted comments. An offset
 * edit moves the same track: the shift is applied from these, with no refetch, no blank
 * screen and no repeated announcement. */
let loadedIdentity: string | null = null;
let baseItems: DanmakuItem[] | null = null;
// The clock the comments advance on. video.currentTime steps once per presented frame — a
// 24fps anime steps 24 times a second — so reading it directly made scrolling comments
// judder on a 60/120Hz screen while the picture itself stayed smooth (the decoder
// interpolates, the property does not). Every frame that sees a new media time re-anchors
// here and the wall clock carries the motion in between, so a seek, a pause or a playback
// rate change corrects the clock on the next frame.
let clockMediaTime = Number.NEGATIVE_INFINITY;
let clockAnchoredAt = 0;
let clockRate = 1;
/**
 * How far the extrapolated clock may run past the last media time it saw. Without this cap
 * a stalled video (a rebuffer, a background tab) would let comments keep sliding over a
 * frozen picture.
 */
const MAX_CLOCK_LEAD_SECONDS = 0.25;
let running = false;
let frameWidth = 0;
let frameHeight = 0;
let dpr = 1;
/**
 * Whether the canvas currently holds anything. An idle overlay is taken out of the
 * compositor (display: none): a transparent full-frame layer above the picture still costs
 * a full-frame composite every frame, and on modest GPUs that alone is enough to drop
 * video frames while no comment is even on screen.
 */
let canvasPainted = false;
let measureContext: CanvasRenderingContext2D | null | undefined;

function fontSizePx(): number {
	const scale = FONT_SIZE_SCALES[store.state.settings.danmakuFontSize] ?? 1;
	const base = frameHeight * FONT_RATIO * scale;
	return Math.round(Math.min(MAX_FONT_PX, Math.max(MIN_FONT_PX, base)));
}

/** Measured text widths, keyed by font size and text: a seek re-measures what it primes. */
const measureCache = new Map<string, number>();
const MEASURE_CACHE_MAX = 600;

/** Lane placement needs text widths before anything is drawn, so a scratch context measures. */
function measureText(text: string, fontPx: number): number {
	const key = `${fontPx}\u0000${text}`;
	const cached = measureCache.get(key);
	if (cached !== undefined) {
		return cached;
	}
	let width: number;
	if (measureContext === undefined) {
		measureContext = document.createElement("canvas").getContext("2d");
	}
	if (!measureContext) {
		width = text.length * fontPx * 0.8;
	} else {
		measureContext.font = fontSpec(fontPx);
		width = measureContext.measureText(text).width;
	}
	if (measureCache.size >= MEASURE_CACHE_MAX) {
		measureCache.clear();
	}
	measureCache.set(key, width);
	return width;
}

function engineConfig() {
	const settings = store.state.settings;
	return {
		width: frameWidth,
		height: frameHeight,
		fontPx: fontSizePx(),
		scrollDuration: SCROLL_DURATION_SECONDS,
		speed: settings.danmakuSpeed,
		antiCollision: settings.danmakuAntiCollision,
		maxOnScreen: MAX_ON_SCREEN,
		blockScroll: settings.danmakuBlockScroll,
		blockTop: settings.danmakuBlockTop,
		blockBottom: settings.danmakuBlockBottom,
		blockColored: settings.danmakuBlockColored,
		area: settings.danmakuDisplayArea,
		maxPerSecond: DANMAKU_MAX_PER_SECOND[settings.danmakuDensity],
	};
}

function applyConfig() {
	if (!engine) {
		engine = new DanmakuEngine(engineConfig(), measureText);
		if (items) {
			engine.setItems(items);
		}
		return;
	}
	engine.configure(engineConfig());
}

/**
 * Sizes the canvas to the picture inside the player box. Letterbox bars are excluded, so
 * comments do not run over them; under "cover" the picture fills the box and is cropped
 * instead, and the frame is the whole box.
 */
function sizeCanvas(video: HTMLVideoElement) {
	const canvas = canvasElem.value;
	const box = video.getBoundingClientRect();
	if (!canvas || box.width <= 0 || box.height <= 0) {
		return;
	}
	let width = box.width;
	let height = box.height;
	let left = 0;
	let top = 0;
	if (
		store.state.settings.videoFillMode !== "cover" &&
		video.videoWidth > 0 &&
		video.videoHeight > 0
	) {
		const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
		width = video.videoWidth * scale;
		height = video.videoHeight * scale;
		left = (box.width - width) / 2;
		top = (box.height - height) / 2;
	}
	dpr = danmakuCanvasDpr(window.devicePixelRatio || 1, width, height);
	canvas.style.left = `${left}px`;
	canvas.style.top = `${top}px`;
	canvas.style.width = `${width}px`;
	canvas.style.height = `${height}px`;
	const pixelWidth = Math.max(1, Math.round(width * dpr));
	const pixelHeight = Math.max(1, Math.round(height * dpr));
	if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
		// Assigning either dimension wipes the backing store; the next draw repaints it.
		setCanvasPainted(false);
		canvas.width = pixelWidth;
		canvas.height = pixelHeight;
	}
	frameWidth = width;
	frameHeight = height;
}

interface DanmakuSprite {
	canvas: OffscreenCanvas | HTMLCanvasElement;
	cssWidth: number;
	cssHeight: number;
	padX: number;
	padY: number;
}

const SPRITE_CACHE_MAX = 200;
const spriteCache = new Map<string, DanmakuSprite>();
let spriteCacheFontPx = 0;
let spriteCacheDpr = 0;

function clearSpriteCache() {
	spriteCache.clear();
}

function createOffscreenSurface(
	width: number,
	height: number,
): {
	canvas: OffscreenCanvas | HTMLCanvasElement;
	ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
} {
	if (typeof OffscreenCanvas !== "undefined") {
		try {
			const surface = new OffscreenCanvas(width, height);
			const ctx = surface.getContext("2d");
			if (ctx) {
				return { canvas: surface, ctx };
			}
		} catch {
			// Fall back to HTMLCanvasElement below.
		}
	}
	const surface = document.createElement("canvas");
	surface.width = width;
	surface.height = height;
	return { canvas: surface, ctx: surface.getContext("2d") };
}

function getOrCreateSprite(
	text: string,
	color: string,
	fontPx: number,
	currentDpr: number,
): DanmakuSprite | null {
	if (fontPx !== spriteCacheFontPx || currentDpr !== spriteCacheDpr) {
		spriteCache.clear();
		spriteCacheFontPx = fontPx;
		spriteCacheDpr = currentDpr;
	}
	const key = `${color}\0${text}`;
	const existing = spriteCache.get(key);
	if (existing) {
		spriteCache.delete(key);
		spriteCache.set(key, existing);
		return existing;
	}
	const lineWidth = Math.max(1, fontPx * OUTLINE_WIDTH_RATIO);
	const padX = Math.ceil(lineWidth) + 2;
	const padY = Math.ceil(lineWidth) + 2;
	const textWidth = Math.ceil(measureText(text, fontPx));
	const cssWidth = Math.max(1, textWidth + padX * 2);
	const cssHeight = Math.max(1, Math.ceil(fontPx * 1.35) + padY * 2);
	const pixelWidth = Math.max(1, Math.ceil(cssWidth * currentDpr));
	const pixelHeight = Math.max(1, Math.ceil(cssHeight * currentDpr));
	const { canvas, ctx } = createOffscreenSurface(pixelWidth, pixelHeight);
	if (!ctx) {
		return null;
	}
	ctx.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);
	ctx.font = fontSpec(fontPx);
	ctx.textBaseline = "top";
	ctx.lineJoin = "round";
	ctx.strokeStyle = "#000";
	ctx.lineWidth = lineWidth;
	ctx.strokeText(text, padX, padY);
	ctx.fillStyle = color;
	ctx.fillText(text, padX, padY);

	const sprite: DanmakuSprite = { canvas, cssWidth, cssHeight, padX, padY };
	spriteCache.set(key, sprite);
	while (spriteCache.size > SPRITE_CACHE_MAX) {
		const oldest = spriteCache.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		spriteCache.delete(oldest);
	}
	return sprite;
}

function setCanvasPainted(painted: boolean) {
	canvasPainted = painted;
	const canvas = canvasElem.value;
	if (!canvas) {
		return;
	}
	const display = painted ? "" : "none";
	if (canvas.style.display !== display) {
		canvas.style.display = display;
	}
}

function draw(rendered: DanmakuRenderItem[]) {
	const canvas = canvasElem.value;
	if (!canvas) {
		return;
	}
	if (rendered.length === 0 && !canvasPainted) {
		// Nothing on screen and nothing to erase: no context lookup, no full-frame clear and
		// no texture upload this frame.
		return;
	}
	// The desynchronized (low-latency) hint is deliberately not used: Chromium composites a
	// transparent canvas created with it as opaque black on some Android GPUs
	// (crbug 450752884), which turns this overlay into a black rectangle over the video.
	// The hint only buys latency a text overlay has no use for.
	const context = canvas.getContext("2d");
	if (!context) {
		return;
	}
	context.setTransform(dpr, 0, 0, dpr, 0, 0);
	context.clearRect(0, 0, frameWidth, frameHeight);
	if (rendered.length === 0) {
		setCanvasPainted(false);
		return;
	}
	setCanvasPainted(true);
	const fontPx = fontSizePx();
	context.globalAlpha = store.state.settings.danmakuOpacity;
	let fallbackPrepared = false;
	for (const item of rendered) {
		const sprite =
			typeof context.drawImage === "function"
				? getOrCreateSprite(item.text, item.color, fontPx, dpr)
				: null;
		if (sprite) {
			context.drawImage(
				sprite.canvas,
				Math.round(item.x - sprite.padX),
				Math.round(item.y - sprite.padY),
				sprite.cssWidth,
				sprite.cssHeight,
			);
			continue;
		}
		if (!fallbackPrepared) {
			context.font = fontSpec(fontPx);
			context.textBaseline = "top";
			context.lineJoin = "round";
			context.strokeStyle = "#000";
			context.lineWidth = Math.max(1, fontPx * OUTLINE_WIDTH_RATIO);
			fallbackPrepared = true;
		}
		context.strokeText(item.text, item.x, item.y);
		context.fillStyle = item.color;
		context.fillText(item.text, item.x, item.y);
	}
	context.globalAlpha = 1;
}

function redrawCurrent() {
	const video = props.video;
	if (!video || !engine) {
		return;
	}
	if (!store.state.settings.danmakuEnabled) {
		// Every repaint path (pause, paused seek, resize, opacity) comes through here; a
		// disabled overlay must never put the comments it still holds back on the picture.
		draw([]);
		return;
	}
	draw(engine.tick(video.currentTime));
	lastDrawnTime = video.currentTime;
}

/**
 * The media clock to lay the comments out on: the last observed media time plus the wall
 * clock since it was observed, capped so a stalled video cannot run away from its picture.
 */
function smoothCurrentTime(video: HTMLVideoElement, now: number): number {
	const mediaTime = video.currentTime;
	if (mediaTime !== clockMediaTime) {
		clockMediaTime = mediaTime;
		clockAnchoredAt = now;
		clockRate = video.playbackRate;
		return mediaTime;
	}
	const rate = video.playbackRate;
	if (rate !== clockRate) {
		// Advance the anchor to the extrapolated position before switching slope so a rate
		// change never jumps comments backwards.
		clockMediaTime += Math.min(
			((now - clockAnchoredAt) / 1000) * clockRate,
			MAX_CLOCK_LEAD_SECONDS,
		);
		clockAnchoredAt = now;
		clockRate = rate;
	}
	const lead = Math.min(((now - clockAnchoredAt) / 1000) * clockRate, MAX_CLOCK_LEAD_SECONDS);
	return clockMediaTime + Math.max(0, lead);
}

/**
 * The requestAnimationFrame loop paints at the display's rate and reads the media clock
 * for the schedule itself. Driving it from requestVideoFrameCallback instead — which
 * only fires when the video presents a frame — capped the motion to the source's frame
 * rate (24fps anime juddered on a 60Hz screen) for no benefit: the clock is continuous
 * either way, and the room's speed, rate bends and local seeks already live in it.
 */
function onFrame() {
	frameRequest = 0;
	const video = props.video;
	if (!video || !engine || video.paused) {
		// A paused picture is repainted by whichever handler changes it; the play
		// listener starts the loop again when playback resumes.
		return;
	}
	const clock = smoothCurrentTime(video, performance.now());
	if (clock !== lastDrawnTime) {
		draw(engine.tick(clock));
		lastDrawnTime = clock;
	}
	schedule();
}

function schedule() {
	if (frameRequest !== 0 || !running) {
		return;
	}
	const video = props.video;
	if (!video || video.paused || document.hidden) {
		return;
	}
	frameRequest = requestAnimationFrame(onFrame);
}

function cancelFrame() {
	if (frameRequest === 0) {
		return;
	}
	cancelAnimationFrame(frameRequest);
	frameRequest = 0;
}

function updateRunning() {
	const enabled = store.state.settings.danmakuEnabled && !!items?.length && frameWidth > 0;
	running = enabled && !!props.video && !document.hidden;
	if (running) {
		if (props.video?.paused) {
			// A paused picture cannot advance the loop; show the current moment once.
			redrawCurrent();
			return;
		}
		schedule();
		return;
	}
	cancelFrame();
	if (!enabled) {
		draw([]);
	}
	// A hidden tab keeps its last picture so nothing needs drawing on return; the next
	// frame sees the time jump and the engine re-anchors itself.
}

function onSeeked() {
	const video = props.video;
	if (!video || !engine) {
		return;
	}
	engine.seekTo(video.currentTime);
	// Re-anchored immediately: a paused seek must show the new position without waiting
	// for a frame, and a playing one starts from the same clock on the next frame.
	redrawCurrent();
	schedule();
}

function onPlay() {
	schedule();
}

function onPause() {
	redrawCurrent();
}

function onLoadedMetadata() {
	const video = props.video;
	if (!video) {
		return;
	}
	sizeCanvas(video);
	applyConfig();
	redrawCurrent();
}

function onEmptied() {
	engine?.reset();
	lastDrawnTime = -1;
	draw([]);
}

function onViewportChange() {
	const video = props.video;
	if (!video) {
		return;
	}
	sizeCanvas(video);
	applyConfig();
	redrawCurrent();
	// A first fit is what makes the frame loop possible at all (frameWidth > 0); without
	// this, a track that arrived before the first layout would never start drawing.
	updateRunning();
}

function onVisibilityChange() {
	updateRunning();
}

function attachVideo(video: HTMLVideoElement | undefined) {
	if (!video) {
		return;
	}
	video.addEventListener("play", onPlay);
	video.addEventListener("pause", onPause);
	video.addEventListener("seeked", onSeeked);
	video.addEventListener("loadedmetadata", onLoadedMetadata);
	video.addEventListener("emptied", onEmptied);
}

function detachVideo(video: HTMLVideoElement | undefined) {
	if (!video) {
		return;
	}
	video.removeEventListener("play", onPlay);
	video.removeEventListener("pause", onPause);
	video.removeEventListener("seeked", onSeeked);
	video.removeEventListener("loadedmetadata", onLoadedMetadata);
	video.removeEventListener("emptied", onEmptied);
}

/** Loads the track a stored binding points at, whichever provider it belongs to. */
function loadBindingTrack(binding: DanmakuBinding): Promise<DanmakuItem[] | null> {
	if (binding.provider === "girigiri") {
		if (binding.page) {
			return loadGirigiriTrack(binding.page);
		}
		// A URL-matched girigiri track the visitor edited (its offset, typically) is kept
		// as a binding too, located by the track URL itself.
		return binding.url ? girigiriProvider.load(binding.url) : Promise.resolve(null);
	}
	const url = trackUrl(binding);
	return url ? danmuApiProvider.load(url) : Promise.resolve(null);
}

/** What identifies a track, ignoring the offset an edit moves: provider + its locator. */
function trackIdentityFor(
	effective: DanmakuBinding | null,
	direct: DanmakuSource | null,
): string | null {
	if (effective) {
		const locator =
			effective.page ??
			effective.url ??
			(effective.episodeId !== undefined ? String(effective.episodeId) : null);
		return locator === null ? null : `${effective.provider}:${locator}`;
	}
	return direct ? `${direct.provider.id}:${direct.url}` : null;
}

/** Same video and same track; only the offset moved (the slider's debounced publishes). */
function sameRoomTrack(a: RoomDanmakuSource, b: RoomDanmakuSource): boolean {
	return (
		a.videoUrl === b.videoUrl &&
		a.provider === b.provider &&
		a.page === b.page &&
		a.episodeId === b.episodeId &&
		a.label === b.label
	);
}

/**
 * Second source for videos the URL rules do not know — and for URL-matched tracks that
 * turned out to be missing (a girigiri 404). The self-hosted aggregator answers with a
 * best-effort match that is remembered for the next visit; an explicit binding never
 * gets here, because the user's own choice must not be silently replaced by a match.
 */
async function loadFromAggregator(): Promise<DanmakuItem[] | null> {
	const binding = await autoMatch(props.videoUrl);
	if (!binding) {
		return null;
	}
	const url = trackUrl(binding);
	const loaded = url ? await danmuApiProvider.load(url) : null;
	if (loaded !== null) {
		// Remembered only after a track actually arrived; the reload this triggers reads
		// the same URL back from the fetch cache.
		rememberBinding(props.videoUrl, binding);
	}
	return loaded;
}

async function load() {
	const generation = ++loadGeneration;
	const local = getBinding(props.videoUrl);
	// Priority: the room's shared source wins (bindings publish themselves, so everyone
	// follows the same track), then a track the visitor picked locally, then a
	// matcher-written local entry, then the URL-derived track and the automatic matcher.
	const effective =
		roomSourceBinding(props.videoUrl, store.state.room.danmakuSource) ??
		(local && !local.auto ? local : null) ??
		(local && local.auto ? local : null);
	const direct = findDanmakuProvider(props.videoUrl);
	const aggregator = getDanmakuApiBase() !== "" && looksLikeRemoteCandidate(props.videoUrl);
	available.value = effective !== null || direct !== null || aggregator;
	if (!store.state.settings.danmakuEnabled) {
		return;
	}
	const identity = trackIdentityFor(effective, direct);
	// The offset slider edits one track and re-triggers this loader on every drag. Same
	// track with a new offset: shift the cached comments and swap them in — no refetch, no
	// blank screen, no repeated announcement, and the running comments keep flying.
	if (identity !== null && identity === loadedIdentity && baseItems !== null) {
		items = shiftDanmakuTime(baseItems, effective?.offset ?? 0);
		loadedCount.value = items.length;
		engine?.replaceItems(items);
		redrawCurrent();
		updateRunning();
		return;
	}
	// A different track replaces the picture: blank it, load, then swap the new one in.
	items = null;
	loadedCount.value = 0;
	loadedIdentity = null;
	baseItems = null;
	engine?.setItems([]);
	draw([]);
	updateRunning();
	// A previous source's probe must not leave its indicator behind.
	matching.value = false;
	matchQuery.value = null;
	let loaded: DanmakuItem[] | null = null;
	if (effective) {
		// A chosen track is final: when it fails, the matcher stands down instead of
		// quietly replacing the choice.
		loaded = await loadBindingTrack(effective);
		if (generation !== loadGeneration) {
			return;
		}
	} else {
		loaded = direct ? await direct.provider.load(direct.url) : null;
		if (generation !== loadGeneration) {
			return;
		}
		if (loaded === null && aggregator) {
			// Make the otherwise invisible probe observable: show the query the aggregator
			// is asked until the answer arrives (or the source changes under it).
			matching.value = true;
			matchQuery.value = synthesizeMatchQuery(props.videoUrl);
			try {
				loaded = await loadFromAggregator();
			} finally {
				if (generation === loadGeneration) {
					matching.value = false;
					matchQuery.value = null;
				}
			}
			if (generation !== loadGeneration) {
				return;
			}
		}
	}
	// The matcher may have written a binding while loading; its identity is what a later
	// offset edit will be matched against.
	const resolvedIdentity =
		identity ??
		trackIdentityFor(getBinding(props.videoUrl), null) ??
		(loaded !== null && loaded.length > 0 ? props.videoUrl : null);
	const offset = effective?.offset ?? getBinding(props.videoUrl)?.offset ?? 0;
	items = loaded === null ? [] : shiftDanmakuTime(loaded, offset);
	loadedCount.value = items.length;
	baseItems = items.length > 0 ? loaded : null;
	loadedIdentity = items.length > 0 ? resolvedIdentity : null;
	// Feedback that a track actually arrived; without it the only sign was comments
	// appearing over the picture. Announced once per track: the offset slider reloads the
	// same track on every drag and must not repeat it.
	if (items.length > 0 && resolvedIdentity !== null && resolvedIdentity !== lastToastedTrack) {
		lastToastedTrack = resolvedIdentity;
		toast.add({
			style: ToastStyle.Neutral,
			content: i18n.global.t("room.danmaku.loaded-toast", { count: items.length }),
			duration: 3000,
		});
	}
	engine?.setItems(items);
	updateRunning();
}

// The aggregator's base lives in this device's settings; the layer mirrors it into the
// module before the first lookup and re-resolves whenever it changes.
watch(
	() => store.state.settings.danmakuApiBase,
	base => {
		setDanmakuApiBase(base);
		void load();
	},
	{ immediate: true },
);

// A manual bind (or clear) from the settings panel re-resolves the current video.
watch(bindingsState, () => {
	void load();
});

// The room's shared source can change under everyone; re-resolve and say what happened,
// so a picture whose comments suddenly change has an explanation. The offset slider
// publishes on every drag, so an offset-only change stays silent: the track is the same
// and the comments merely shifted.
watch(
	() => store.state.room.danmakuSource,
	(next, previous) => {
		void load();
		const nextApplies = next?.videoUrl === props.videoUrl;
		const previousApplied = previous?.videoUrl === props.videoUrl;
		if (!nextApplies && !previousApplied) {
			return;
		}
		if (next && previous && sameRoomTrack(next, previous)) {
			return;
		}
		toast.add({
			style: ToastStyle.Neutral,
			content: nextApplies
				? i18n.global.t("room.danmaku.room-source-changed", { label: next?.label ?? "" })
				: i18n.global.t("room.danmaku.room-source-cleared"),
			duration: 4000,
		});
	},
);

watch(
	() => props.videoUrl,
	url => {
		currentVideoUrl.value = url;
		void load();
	},
	{ immediate: true },
);

watch(
	() => props.video,
	(video, oldVideo) => {
		// A pending callback belongs to the old element; release it there before the loop
		// moves to the new one, or its stale handle would freeze scheduling forever.
		cancelFrame();
		detachVideo(oldVideo);
		attachVideo(video);
		if (video) {
			sizeCanvas(video);
			applyConfig();
		}
		updateRunning();
	},
	{ immediate: true },
);

watch(
	() => store.state.settings.danmakuEnabled,
	() => {
		if (store.state.settings.danmakuEnabled && items === null) {
			void load();
			return;
		}
		if (!store.state.settings.danmakuEnabled) {
			// Purge, don't just stop drawing: any later repaint (a pause, a paused seek, a
			// resize) would otherwise put the stale film back over the picture.
			items = null;
			baseItems = null;
			loadedIdentity = null;
			loadedCount.value = 0;
			engine?.setItems([]);
		}
		updateRunning();
	},
);

watch(
	() => [
		store.state.settings.danmakuFontSize,
		store.state.settings.danmakuSpeed,
		store.state.settings.danmakuAntiCollision,
		store.state.settings.danmakuBlockScroll,
		store.state.settings.danmakuBlockTop,
		store.state.settings.danmakuBlockBottom,
		store.state.settings.danmakuBlockColored,
		store.state.settings.danmakuDisplayArea,
		store.state.settings.danmakuDensity,
	],
	() => {
		applyConfig();
		redrawCurrent();
	},
);

// Opacity is applied while drawing, so a change only needs one more frame.
watch(
	() => store.state.settings.danmakuOpacity,
	() => redrawCurrent(),
);

// A different fit moves and resizes the picture area the comments are laid out over.
watch(
	() => store.state.settings.videoFillMode,
	() => onViewportChange(),
);

// Layout changes reach us through the element itself (theater mode, letterboxing, the
// window), plus the two events that only the document sees.
useResizeObserver(
	() => props.video,
	() => onViewportChange(),
);

onMounted(() => {
	window.addEventListener("resize", onViewportChange);
	document.addEventListener("fullscreenchange", onViewportChange);
	document.addEventListener("visibilitychange", onVisibilityChange);
});

onBeforeUnmount(() => {
	loadGeneration++;
	cancelFrame();
	clearSpriteCache();
	detachVideo(props.video);
	window.removeEventListener("resize", onViewportChange);
	document.removeEventListener("fullscreenchange", onViewportChange);
	document.removeEventListener("visibilitychange", onVisibilityChange);
	available.value = false;
});
</script>

<style scoped>
.danmaku-canvas {
	position: absolute;
	pointer-events: none;
}
</style>
