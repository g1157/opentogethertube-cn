<template>
	<canvas
		ref="canvasElem"
		class="danmaku-canvas"
		aria-hidden="true"
		style="display: none"
	></canvas>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import { useStore } from "@/store";
import { DANMAKU_MAX_PER_SECOND } from "@/stores/settings";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import { DanmakuClock } from "@/util/danmaku/clock";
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
import { danmakuBandDpr, danmakuCanvasBand, danmakuCanvasDpr } from "@/util/danmaku/canvas-size";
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
/** Last time passed to the engine; a fixed comment can outlive many clock ticks. */
let lastTickTime = -1;
/** Track the last "comments loaded" toast was shown for, so moving the offset (which
 * reloads the same track) does not repeat it; a newly bound track still announces itself. */
let lastToastedTrack: string | null = null;
/** What identifies the track `items` came from, and its unshifted comments. An offset
 * edit moves the same track: the shift is applied from these, with no refetch, no blank
 * screen and no repeated announcement. */
let loadedIdentity: string | null = null;
let baseItems: DanmakuItem[] | null = null;
const clock = new DanmakuClock();
let running = false;
let frameWidth = 0;
let frameHeight = 0;
let frameTop = 0;
let frameLeft = 0;
let frameDpr = 1;
let canvasBand: { top: number; height: number } | null = null;
let paintedItems: DanmakuRenderItem[] = [];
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
		// 12px title padding, a 24px line and 6px clearance. Letterboxing already
		// provides some or all of it. Do not move every lane on a pointer movement.
		topInset: Math.max(0, 42 - frameTop),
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
 * Measures the picture inside the player box. Letterbox bars are excluded, so
 * comments do not run over them; under "cover" the picture fills the box and is cropped
 * instead, and the frame is the whole box.
 */
function measureFrame(video: HTMLVideoElement) {
	const box = video.getBoundingClientRect();
	if (!canvasElem.value || box.width <= 0 || box.height <= 0) {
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
	frameDpr = danmakuCanvasDpr(window.devicePixelRatio || 1, width, height);
	frameLeft = left;
	frameTop = top;
	frameWidth = width;
	frameHeight = height;
	canvasBand = null;
}

function fitCanvas(canvas: HTMLCanvasElement, band: { top: number; height: number }) {
	if (canvasBand?.top === band.top && canvasBand.height === band.height) {
		return;
	}
	canvasBand = band;
	canvas.style.left = `${frameLeft}px`;
	canvas.style.top = `${frameTop + band.top}px`;
	canvas.style.width = `${frameWidth}px`;
	canvas.style.height = `${band.height}px`;
	// Only the visible surface changes resolution. Keep glyphs at the frame DPR so a
	// new row cannot flush and rebuild the entire sprite cache in the middle of playback.
	const dpr = danmakuBandDpr(frameDpr, frameWidth, band.height);
	const width = Math.max(1, Math.round(frameWidth * dpr));
	const height = Math.max(1, Math.round(band.height * dpr));
	if (canvas.width !== width) {
		canvas.width = width;
	}
	if (canvas.height !== height) {
		canvas.height = height;
	}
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

function unchanged(rendered: DanmakuRenderItem[]): boolean {
	return (
		rendered.length === paintedItems.length &&
		rendered.every((item, i) => {
			const previous = paintedItems[i];
			return (
				item.x === previous.x &&
				item.y === previous.y &&
				item.text === previous.text &&
				item.color === previous.color
			);
		})
	);
}

function draw(rendered: DanmakuRenderItem[]) {
	const canvas = canvasElem.value;
	if (!canvas || !frameWidth || !frameHeight) {
		return;
	}
	if (rendered.length === 0) {
		// The next visible frame always clears the entire backing store before showing it.
		if (paintedItems.length) {
			canvas.style.display = "none";
			paintedItems = [];
		}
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
	const fontPx = fontSizePx();
	const band = danmakuCanvasBand(rendered, frameHeight, fontPx);
	fitCanvas(canvas, band);
	// Clear in backing pixels, then map picture coordinates onto the rounded bitmap.
	context.setTransform(1, 0, 0, 1, 0, 0);
	context.clearRect(0, 0, canvas.width, canvas.height);
	const scaleY = canvas.height / band.height;
	context.setTransform(canvas.width / frameWidth, 0, 0, scaleY, 0, -band.top * scaleY);
	context.globalAlpha = store.state.settings.danmakuOpacity;
	let fallbackPrepared = false;
	for (const item of rendered) {
		const sprite =
			typeof context.drawImage === "function"
				? getOrCreateSprite(item.text, item.color, fontPx, frameDpr)
				: null;
		if (sprite) {
			// A slow comment can move less than one CSS pixel per refresh. Snapping x
			// would alternate stationary frames with whole-pixel jumps, even at high DPR.
			context.drawImage(
				sprite.canvas,
				item.x - sprite.padX,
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
	if (!paintedItems.length) {
		canvas.style.display = "";
	}
	paintedItems = rendered;
}

function redrawCurrent() {
	const video = props.video;
	// A room seek pauses the element and sets currentTime in the same task. The pause
	// event can already see the target; only seeked should rebuild the lanes there.
	if (!video || !engine || video.seeking) {
		return;
	}
	if (!store.state.settings.danmakuEnabled) {
		// Every repaint path (pause, paused seek, resize, opacity) comes through here; a
		// disabled overlay must never put the comments it still holds back on the picture.
		draw([]);
		return;
	}
	// A resize or settings repaint must not inject a raw sample into a running clock.
	const time = clock.current ?? video.currentTime;
	draw(engine.tick(time));
	lastTickTime = time;
}

// Use the display timestamp, not callback start time (which includes other JS work).
function onFrame(frameMs: number) {
	frameRequest = 0;
	const video = props.video;
	if (
		!video ||
		!engine ||
		video.paused ||
		video.seeking ||
		video.readyState < video.HAVE_FUTURE_DATA
	) {
		clock.reset();
		return;
	}
	const time = clock.tick(frameMs, video.currentTime, video.playbackRate);
	if (time !== lastTickTime) {
		// Keep scheduling spawns and expiry even when only stationary text is visible.
		const rendered = engine.tick(time);
		if (!canvasBand || !unchanged(rendered)) {
			draw(rendered);
		}
		lastTickTime = time;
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
	clock.reset();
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
	if (!video || !engine || video.seeking) {
		return;
	}
	clock.reset();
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
	cancelFrame();
	redrawCurrent();
}

function onLoadedMetadata() {
	const video = props.video;
	if (!video) {
		return;
	}
	measureFrame(video);
	applyConfig();
	redrawCurrent();
}

function onEmptied() {
	cancelFrame();
	engine?.reset();
	lastTickTime = -1;
	draw([]);
}

function onViewportChange() {
	const video = props.video;
	if (!video) {
		return;
	}
	measureFrame(video);
	applyConfig();
	// updateRunning already repaints a paused picture once.
	if (!video.paused) {
		redrawCurrent();
	}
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
	video.addEventListener("playing", onPlay);
	video.addEventListener("waiting", cancelFrame);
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
	video.removeEventListener("playing", onPlay);
	video.removeEventListener("waiting", cancelFrame);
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
			measureFrame(video);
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
