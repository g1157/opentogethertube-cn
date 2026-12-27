<template>
	<!-- Self-contained pointer-events scrubber replacing vue-slider-component:
	     zero per-tick DOM rebinding, cached track geometry via ResizeObserver, GPU scaleX
	     progress fills, and viewport-clamped relative seek preview tooltip. -->
	<div
		id="videoSlider"
		ref="trackEl"
		class="player-scrubber"
		:class="{
			'is-disabled': sliderDisabled,
			'is-hovered': isHovered,
			'is-dragging': isDragging,
		}"
		role="slider"
		tabindex="0"
		:aria-label="t('player.progress')"
		:aria-valuemin="0"
		:aria-valuemax="sliderMax"
		:aria-valuenow="displayPosition"
		:aria-valuetext="secondsToTimestamp(displayPosition)"
		:aria-disabled="sliderDisabled ? 'true' : 'false'"
		data-player-shortcuts="on"
		@keydown="onSliderKey"
		@pointerenter="onPointerEnter"
		@pointermove="onPointerMove"
		@pointerleave="onPointerLeave"
		@pointerdown="onPointerDown"
		@pointerup="onPointerUp"
		@pointercancel="onPointerCancel"
		@lostpointercapture="onPointerCancel"
	>
		<div class="scrubber-rail">
			<div
				v-for="(span, idx) in bufferSegments"
				:key="`buf-${idx}`"
				class="scrubber-segment scrubber-buffer"
				:style="{ left: `${span.start}%`, width: `${span.width}%` }"
			></div>
			<div
				v-if="hoverPercent !== null && !sliderDisabled"
				class="scrubber-fill scrubber-hover"
				:style="{ transform: `scaleX(${hoverPercent})` }"
			></div>
			<div
				class="scrubber-fill scrubber-played"
				:style="{ transform: `scaleX(${playedFraction})` }"
			></div>
			<div
				v-for="(seg, idx) in sponsorSegments"
				:key="`sb-${idx}`"
				class="scrubber-segment scrubber-sponsor"
				:style="{
					left: `${seg.start}%`,
					width: `${seg.width}%`,
					backgroundColor: seg.color,
				}"
			></div>
		</div>
		<div
			v-if="!sliderDisabled"
			class="scrubber-thumb"
			:style="{ left: `${playedFraction * 100}%` }"
		></div>
		<div
			id="seek-preview"
			ref="previewEl"
			class="seek-preview"
			:class="{ hide: !seekPreviewVisible }"
			:style="{ left: seekPreviewVisible ? `${seekPreviewLeftPx}px` : '50%' }"
			aria-hidden="true"
		>
			<span>{{ seekPreviewTimestamp }}</span>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { ref, computed, inject, nextTick, watch, onMounted, onBeforeUnmount } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore, useRoomStore, useAppStore } from "@/store";
import { secondsToTimestamp } from "@/util/timestamp";
import { resolveVideoLength } from "@/util/video-length";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { playerCoordinates } from "@/util/player-coordinates";
import { PlayerActionsKey } from "@/util/player-actions";
import { useGrants } from "../composables/grants";

const SPONSOR_SEGMENT_COLORS: Record<string, string> = {
	sponsor: "#00d400",
	selfpromo: "#ffff00",
	interaction: "#cc00ff",
	intro: "#00ffff",
	outro: "#0202ed",
};

const props = withDefaults(
	defineProps<{
		currentPosition?: number;
	}>(),
	{
		currentPosition: 0,
	},
);

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const appStore = useAppStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const actions = inject(PlayerActionsKey, undefined);
const { t } = useI18n();

const trackEl = ref<HTMLElement | null>(null);
const previewEl = ref<HTMLElement | null>(null);

const hasSource = computed(() => Boolean(roomStore.currentSource?.id));

const effectiveLength = computed(() =>
	resolveVideoLength(roomStore.currentSource?.length, appStore.playerDuration),
);

const normalisedVideoLength = computed((): number => {
	if (effectiveLength.value !== null) {
		return Math.round(effectiveLength.value * 10) / 10;
	}
	return 0;
});

const sliderMax = computed(() =>
	normalisedVideoLength.value > 0 ? normalisedVideoLength.value : 1,
);

const sliderDisabled = computed(
	() =>
		!hasSource.value ||
		effectiveLength.value === null ||
		normalisedVideoLength.value <= 0 ||
		!granted("playback.seek"),
);

const isHovered = ref(false);
const isDragging = ref(false);
const dragPosition = ref<number | null>(null);
const hoverPercent = ref<number | null>(null);
const seekPreviewLeftPx = ref(0);

// Cached track geometry refreshed on pointerenter & ResizeObserver — zero reflows during pointermove.
let cachedRect: {
	left: number;
	width: number;
	axes: ReturnType<typeof playerCoordinates>;
} | null = null;
let cachedPreviewHalfWidth = 28;
let activePointerId: number | null = null;
let resizeObserver: ResizeObserver | null = null;

function refreshRect() {
	const el = trackEl.value;
	if (!el) {
		cachedRect = null;
		return;
	}
	const rect = el.getBoundingClientRect();
	const axes = playerCoordinates(el);
	const width = axes.width(rect);
	cachedRect = width > 0 ? { left: axes.left(rect), width, axes } : null;
	const pillWidth = previewEl.value?.offsetWidth ?? 0;
	if (pillWidth > 0 && seekPreviewVisible.value) {
		cachedPreviewHalfWidth = pillWidth / 2;
	}
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

function fractionFromPointer(event: PointerEvent): number | null {
	if (!cachedRect || cachedRect.width <= 0) {
		refreshRect();
	}
	if (!cachedRect || cachedRect.width <= 0) {
		return null;
	}
	return clamp01((cachedRect.axes.x(event) - cachedRect.left) / cachedRect.width);
}

function positionFromFraction(fraction: number): number {
	const raw = fraction * sliderMax.value;
	return Math.round(raw * 10) / 10;
}

const displayPosition = computed(() => {
	if (!hasSource.value || effectiveLength.value === null || sliderMax.value <= 0) {
		return 0;
	}
	const raw =
		isDragging.value && dragPosition.value !== null
			? dragPosition.value
			: props.currentPosition;
	return Math.min(Math.max(raw, 0), sliderMax.value);
});

const playedFraction = computed(() => {
	if (!hasSource.value || effectiveLength.value === null || normalisedVideoLength.value <= 0) {
		return 0;
	}
	return clamp01(displayPosition.value / sliderMax.value);
});

const bufferSegments = computed(() => {
	if (!hasSource.value || effectiveLength.value === null || normalisedVideoLength.value <= 0) {
		return [] as Array<{ start: number; width: number }>;
	}
	const length = effectiveLength.value;
	const spans = appStore.playerBufferSpans;
	const out: Array<{ start: number; width: number }> = [];
	if (spans && spans.length > 0) {
		try {
			for (let i = 0; i < spans.length; i++) {
				const start = clamp01(spans.start(i) / length) * 100;
				const end = clamp01(spans.end(i) / length) * 100;
				if (end > start) {
					out.push({ start, width: end - start });
				}
			}
		} catch {
			// Guard against detached host TimeRanges instances.
		}
	}
	if (out.length === 0 && appStore.playerBufferPercent) {
		const width = clamp01(appStore.playerBufferPercent) * 100;
		if (width > 0) {
			out.push({ start: 0, width });
		}
	}
	return out;
});

const sponsorSegments = computed(() => {
	const segments = roomStore.videoSegments;
	if (!hasSource.value || !segments?.length) {
		return [] as Array<{ start: number; width: number; color: string }>;
	}
	const out: Array<{ start: number; width: number; color: string }> = [];
	for (const segment of segments) {
		if (!segment.videoDuration || segment.videoDuration <= 0) {
			continue;
		}
		const start = clamp01(segment.startTime / segment.videoDuration) * 100;
		const end = clamp01(segment.endTime / segment.videoDuration) * 100;
		if (end > start) {
			out.push({
				start,
				width: end - start,
				color: SPONSOR_SEGMENT_COLORS[segment.category] ?? "#ff0000",
			});
		}
	}
	return out;
});

const seekPreviewVisible = computed(
	() =>
		!sliderDisabled.value &&
		(isHovered.value || isDragging.value) &&
		hoverPercent.value !== null,
);

const seekPreviewTimestamp = computed(() => {
	if (hoverPercent.value === null || effectiveLength.value === null) {
		return "";
	}
	return secondsToTimestamp(hoverPercent.value * effectiveLength.value);
});

function placePreview(fraction: number) {
	if (!cachedRect) {
		return;
	}
	const { width } = cachedRect;
	const pad = Math.min(cachedPreviewHalfWidth + 4, width / 2);
	seekPreviewLeftPx.value = Math.min(Math.max(fraction * width, pad), width - pad);
}

function updatePreviewFromEvent(e: PointerEvent) {
	const fraction = fractionFromPointer(e);
	if (fraction === null) {
		return;
	}
	hoverPercent.value = fraction;
	placePreview(fraction);
	if (isDragging.value) {
		dragPosition.value = positionFromFraction(fraction);
	}
}

function commitSeek(value: number) {
	if (sliderDisabled.value) {
		return;
	}
	const clamped = Math.min(Math.max(value, 0), sliderMax.value);
	if (actions) {
		actions.seek(clamped);
	} else {
		roomapi.seek(clamped);
	}
}

// A focused range has its own keyboard semantics. Do not also arm the room's hold-to-speed
// shortcut or let Home/End scroll the document underneath the film.
function onSliderKey(event: KeyboardEvent) {
	if (event.altKey || event.metaKey || event.ctrlKey || isDragging.value) {
		return;
	}
	const step = settingsStore.seekSeconds;
	const target = {
		ArrowLeft: displayPosition.value - step,
		ArrowDown: displayPosition.value - step,
		ArrowRight: displayPosition.value + step,
		ArrowUp: displayPosition.value + step,
		Home: 0,
		End: sliderMax.value,
		PageUp: displayPosition.value + sliderMax.value / 10,
		PageDown: displayPosition.value - sliderMax.value / 10,
	};
	if (!Object.hasOwn(target, event.key)) {
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	commitSeek(target[event.key as keyof typeof target]);
}

function onPointerEnter(e: PointerEvent) {
	if (isDragging.value && activePointerId !== e.pointerId) {
		return;
	}
	if (sliderDisabled.value) {
		return;
	}
	refreshRect();
	isHovered.value = true;
	updatePreviewFromEvent(e);
}

function onPointerMove(e: PointerEvent) {
	if (isDragging.value && activePointerId !== e.pointerId) {
		return;
	}
	if (sliderDisabled.value) {
		isHovered.value = false;
		hoverPercent.value = null;
		return;
	}
	if (!isHovered.value && !isDragging.value) {
		refreshRect();
		isHovered.value = true;
	}
	updatePreviewFromEvent(e);
}

function onPointerLeave(e: PointerEvent) {
	if (isDragging.value && activePointerId !== e.pointerId) {
		return;
	}
	isHovered.value = false;
	if (!isDragging.value) {
		hoverPercent.value = null;
	}
}

function onPointerDown(e: PointerEvent) {
	if (isDragging.value || sliderDisabled.value || e.button !== 0) {
		return;
	}
	refreshRect();
	isDragging.value = true;
	activePointerId = e.pointerId;
	trackEl.value?.setPointerCapture?.(e.pointerId);
	updatePreviewFromEvent(e);
}

function finishDrag() {
	const id = activePointerId;
	activePointerId = null;
	isDragging.value = false;
	dragPosition.value = null;
	if (id != null && trackEl.value?.hasPointerCapture?.(id)) {
		trackEl.value.releasePointerCapture(id);
	}
	if (!isHovered.value) {
		hoverPercent.value = null;
	}
}

function cancelPreview() {
	isHovered.value = false;
	finishDrag();
}

watch(
	() => appStore.fullscreen,
	() => {
		cachedRect = null;
		void nextTick(refreshRect);
	},
);

// Metadata updates are not a new video. Cancel even a transient source or grant change
// before another pointer event can commit against the new timeline.
watch(
	[() => roomStore.currentSource?.service, () => roomStore.currentSource?.id, sliderDisabled],
	cancelPreview,
	{ flush: "sync" },
);

function onPointerUp(e: PointerEvent) {
	if (!isDragging.value || e.pointerId !== activePointerId) {
		return;
	}
	updatePreviewFromEvent(e);
	const target = dragPosition.value;
	finishDrag();
	if (target !== null) {
		commitSeek(target);
	}
}

function onPointerCancel(e: PointerEvent) {
	if (isDragging.value && e.pointerId === activePointerId) {
		cancelPreview();
	}
}

onMounted(() => {
	refreshRect();
	if (typeof ResizeObserver === "function" && trackEl.value) {
		resizeObserver = new ResizeObserver(() => {
			// Keep the current preview inside the rail after rotation, a sidebar
			// resize, or a change from MM:SS to HH:MM:SS.
			if (hoverPercent.value === null) {
				cachedRect = null;
				return;
			}
			const rotated = cachedRect?.axes.rotated;
			refreshRect();
			if (rotated !== cachedRect?.axes.rotated) {
				cancelPreview();
				return;
			}
			placePreview(hoverPercent.value);
		});
		resizeObserver.observe(trackEl.value);
		if (previewEl.value) {
			resizeObserver.observe(previewEl.value);
		}
	}
});

onBeforeUnmount(() => {
	cancelPreview();
	resizeObserver?.disconnect();
	resizeObserver = null;
});

defineExpose({
	commitSeek,
	sliderDisabled,
	sliderMax,
});
</script>

<style lang="scss" scoped>
.player-scrubber {
	--scrubber-accent-color: var(--scrubber-accent, rgb(var(--v-theme-primary)));
	position: relative;
	display: flex;
	align-items: center;
	width: 100%;
	height: 28px;
	cursor: pointer;
	user-select: none;
	touch-action: none;
	outline: none;

	&.is-disabled {
		cursor: default;
		opacity: 0.5;
	}

	&:focus-visible .scrubber-rail {
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--scrubber-accent-color) 55%, transparent),
			inset 0 0 0 1px rgb(255 255 255 / 0.14),
			0 1px 3px rgb(0 0 0 / 0.45);
	}
}

.scrubber-rail {
	position: relative;
	width: 100%;
	height: 4px;
	border-radius: 999px;
	background: rgb(10 12 16 / 0.56);
	box-shadow:
		inset 0 0 0 1px rgb(255 255 255 / 0.14),
		0 1px 3px rgb(0 0 0 / 0.45);
	overflow: hidden;
	transition: height 0.14s cubic-bezier(0.22, 1, 0.36, 1);

	.player-scrubber.is-hovered:not(.is-disabled) &,
	.player-scrubber.is-dragging:not(.is-disabled) & {
		height: 6px;
	}
}

.scrubber-segment,
.scrubber-fill {
	position: absolute;
	top: 0;
	bottom: 0;
	left: 0;
	pointer-events: none;
}

.scrubber-fill {
	width: 100%;
	transform-origin: left center;
	will-change: transform;
}

.scrubber-buffer {
	min-width: 2px;
	background: rgb(255 255 255 / 0.48);
}

.scrubber-hover {
	background: color-mix(in srgb, var(--scrubber-accent-color) 34%, transparent);
}

.scrubber-played {
	background: var(--scrubber-accent-color);
}

.scrubber-sponsor {
	opacity: 0.9;
}

.scrubber-thumb {
	position: absolute;
	top: 50%;
	width: 12px;
	height: 12px;
	border: 1px solid rgb(0 0 0 / 0.45);
	border-radius: 50%;
	background: var(--scrubber-accent-color);
	box-shadow:
		0 0 0 3px color-mix(in srgb, var(--scrubber-accent-color) 25%, transparent),
		0 1px 2px rgb(0 0 0 / 0.5);
	transform: translate(-50%, -50%) scale(0.75);
	pointer-events: none;
	transition: transform 0.14s cubic-bezier(0.22, 1, 0.36, 1);

	.player-scrubber:focus-visible &,
	.player-scrubber.is-hovered &,
	.player-scrubber.is-dragging & {
		transform: translate(-50%, -50%) scale(1);
	}
}

.seek-preview {
	position: absolute;
	bottom: calc(100% + 8px);
	transform: translateX(-50%);
	padding: 4px 9px;
	border: 1px solid rgb(255 255 255 / 0.14);
	border-radius: 6px;
	background: rgb(12 14 18 / 0.88);
	backdrop-filter: blur(8px);
	color: #f2f4f8;
	font-size: 0.78rem;
	font-weight: 600;
	font-variant-numeric: tabular-nums;
	line-height: 1.2;
	white-space: nowrap;
	pointer-events: none;
	transition: opacity 0.12s ease;

	&.hide {
		opacity: 0;
	}
}
</style>
