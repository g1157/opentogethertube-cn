<template>
	<div
		ref="sliderWrap"
		class="progress-slider-wrap"
		@pointermove="onPointerMove"
		@pointerdown="onPointerDown"
		@pointerup="onPointerUp"
		@pointercancel="resetSeekPreview"
		@pointerleave="onPointerLeave"
	>
		<!-- The slider's own arrow-key handling is off and the room's shortcuts take over:
		     focusing the bar (which a click or drag does) used to hand the arrows to 0.1s
		     micro-steps that the sync dead band discarded, so the bar appeared not to move.
		     The data-player-shortcuts marker keeps it out of the shortcuts' focus guard. -->
		<vue-slider
			id="videoSlider"
			ref="slider"
			:interval="0.1"
			:lazy="true"
			:model-value="hasSource ? currentPosition : 0"
			:max="sliderMax"
			:disabled="sliderDisabled"
			:clickable="!sliderDisabled"
			:process="getSliderProcesses"
			@change="sliderChange"
			:drag-on-click="!sliderDisabled"
			tooltip="none"
			:duration="0"
			:use-keyboard="false"
			data-player-shortcuts="on"
		/>
		<div
			ref="seekPreviewRef"
			id="seek-preview"
			:class="{ hide: !seekPreviewVisible }"
			:style="{
				left: `${seekPreviewLeft}px`,
			}"
		>
			<span>{{ seekPreviewTimestamp }}</span>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { ref, type Ref, computed, inject } from "vue";
import VueSlider from "vue-slider-component";
import { useStore } from "@/store";
import { secondsToTimestamp } from "@/util/timestamp";
import { resolveVideoLength } from "@/util/video-length";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { PlayerActionsKey } from "@/util/player-actions";
import { useI18n } from "vue-i18n";
import "vue-slider-component/theme/default.css";
import "./slider-tweaks.scss";
import { useGrants } from "../composables/grants";
import { useSliderHandleAttrs } from "./slider-a11y";

const props = withDefaults(
	defineProps<{
		currentPosition?: number;
	}>(),
	{
		currentPosition: 0,
	},
);

const store = useStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const actions = inject(PlayerActionsKey, undefined);

const sliderWrap = ref<HTMLElement | null>(null);
const slider = ref<{ $el?: HTMLElement } | null>(null);
const seekPreviewRef = ref<HTMLElement | null>(null);
const { t } = useI18n();

const hasSource = computed(() => Boolean(store.state.room.currentSource?.id));

/** The length the slider runs on: the server's value, or the locally measured duration when
 * the source's metadata probe failed (see resolveVideoLength). */
const effectiveLength = computed(() =>
	resolveVideoLength(store.state.room.currentSource?.length, store.state.playerDuration),
);

useSliderHandleAttrs(slider, () => ({
	"aria-label": t("player.progress"),
	"aria-valuetext": hasSource.value
		? `${secondsToTimestamp(props.currentPosition)} / ${secondsToTimestamp(effectiveLength.value ?? 0)}`
		: secondsToTimestamp(0),
}));

/**
 * vue-slider-component requires (props.max - props.min) to be divisible by props.interval.
 * Some videos have an irregular length (e.g. 100.117), which will break the slider unless rounded (e.g. after rounding, 100.1).
 * This function rounds the video length to 1 decimal place.
 * The video length is then used by the slider to define the maximum value (props.max).
 */
const normalisedVideoLength = computed((): number => {
	if (effectiveLength.value !== null) {
		return Math.round(effectiveLength.value * 10) / 10;
	} else {
		return 0;
	}
});

/** vue-slider-component divides by (max - min) on pointer events; keep max > 0 even when empty. */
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

function sliderChange(value: number) {
	if (sliderDisabled.value) {
		return;
	}
	if (actions) {
		actions.seek(value);
	} else {
		roomapi.seek(value);
	}
}

/**
 * Computes the `process` property of the playback position slider.
 * Used to show colored intervals in the slider.
 * Intervals will be layered in the order of they are listed. The last interval will appear on the top.
 * Values are from 0 to 100, regardless of min and max values of the slider.
 */
function getSliderProcesses(dotsPos: number[]) {
	if (!hasSource.value || effectiveLength.value === null || normalisedVideoLength.value <= 0) {
		return [];
	}
	const processes: [number, number, { backgroundColor: string }][] = [];

	const bufferedColor = "rgba(var(--v-theme-primary), 0.35)";
	// show buffered spans
	const bufferSpans = store.state.playerBufferSpans;
	const length = effectiveLength.value;
	if (bufferSpans && length !== null) {
		for (let i = 0; i < bufferSpans.length; i++) {
			const start = (bufferSpans.start(i) / length) * 100;
			const end = (bufferSpans.end(i) / length) * 100;
			processes.push([start, end, { backgroundColor: bufferedColor }]);
		}
	} else if (store.state.playerBufferPercent) {
		processes.push([
			0,
			store.state.playerBufferPercent * 100,
			{ backgroundColor: bufferedColor },
		]);
	}

	// show seek preview, if present
	if (seekPreviewPercent.value !== null) {
		processes.push([
			0,
			seekPreviewPercent.value * 100,
			{ backgroundColor: "rgba(var(--v-theme-secondary), 0.55)" },
		]);
	}

	// show video progress
	processes.push([0, dotsPos[0], { backgroundColor: "rgb(var(--v-theme-primary))" }]);

	// show sponsorblock segments
	const colorMap = new Map([
		["sponsor", "#00d400"],
		["selfpromo", "#ffff00"],
		["interaction", "#cc00ff"],
		["intro", "#00ffff"],
		["outro", "#0202ed"],
	]);
	if (store.state.room.videoSegments) {
		for (const segment of store.state.room.videoSegments) {
			const start = (segment.startTime / segment.videoDuration) * 100;
			const end = (segment.endTime / segment.videoDuration) * 100;
			processes.push([
				start,
				end,
				{ backgroundColor: colorMap.get(segment.category) ?? "#ff0000" },
			]);
		}
	}

	return processes;
}

// computed as a clamped percentage [0, 1] of the slider width
const seekPreviewPercent: Ref<number | null> = ref(null);
const seekPreviewTimestamp = ref("");
const seekPreviewLeft = ref(0);
const railActive = ref(false);
const pointerDragging = ref(false);
const seekPreviewVisible = computed(() => railActive.value && !sliderDisabled.value);

function updateSeekPreview(e: PointerEvent) {
	if (sliderDisabled.value) {
		resetSeekPreview();
		return;
	}
	const wrap = sliderWrap.value;
	if (!wrap) {
		return;
	}
	const rotated = wrap.closest(".player-rotated") !== null;
	const rect = wrap.getBoundingClientRect();
	const trackLength = rotated ? rect.height : rect.width;
	if (trackLength <= 0) {
		return;
	}
	const rawOffset = rotated ? e.clientY - rect.top : e.clientX - rect.left;
	const clampedOffset = Math.min(trackLength, Math.max(0, rawOffset));
	const percent = clampedOffset / trackLength;
	railActive.value = true;
	seekPreviewPercent.value = percent;
	seekPreviewTimestamp.value = secondsToTimestamp(percent * (effectiveLength.value ?? 0));

	const previewWidth = seekPreviewRef.value?.offsetWidth ?? 56;
	const half = previewWidth / 2;
	const layoutWidth = wrap.clientWidth > 0 ? wrap.clientWidth : trackLength;
	seekPreviewLeft.value = Math.min(
		Math.max(half, percent * layoutWidth),
		Math.max(half, layoutWidth - half),
	);
}

function onPointerDown(e: PointerEvent) {
	if (sliderDisabled.value) {
		return;
	}
	pointerDragging.value = true;
	updateSeekPreview(e);
}

function onPointerMove(e: PointerEvent) {
	if (e.pointerType === "mouse" || pointerDragging.value) {
		updateSeekPreview(e);
	}
}

function onPointerUp(e: PointerEvent) {
	pointerDragging.value = false;
	if (e.pointerType !== "mouse") {
		resetSeekPreview();
	}
}

function onPointerLeave() {
	if (!pointerDragging.value) {
		resetSeekPreview();
	}
}

function resetSeekPreview() {
	pointerDragging.value = false;
	seekPreviewPercent.value = null;
	railActive.value = false;
}
</script>

<style lang="scss" scoped>
.progress-slider-wrap {
	position: relative;
	width: 100%;
	padding: 6px 0 4px;
}

.progress-slider-wrap :deep(.vue-slider-rail) {
	height: 4px;
	background-color: rgb(255 255 255 / 0.24);
	border-radius: 999px;
	transition: height 140ms ease;
}

.progress-slider-wrap:hover :deep(.vue-slider-rail),
.progress-slider-wrap:focus-within :deep(.vue-slider-rail) {
	height: 6px;
}

.progress-slider-wrap :deep(.vue-slider-dot-handle) {
	background-color: rgb(var(--v-theme-primary));
	box-shadow:
		0 0 0 2px rgb(0 0 0 / 0.45),
		0 0 10px rgb(var(--v-theme-primary) / 0.65);
	transition: transform 140ms ease;
}

.progress-slider-wrap:hover :deep(.vue-slider-dot-handle) {
	transform: scale(1.18);
}

#seek-preview {
	position: absolute;
	bottom: calc(100% + 8px);
	transform: translateX(-50%);
	background: rgb(10 10 12 / 0.88);
	backdrop-filter: blur(8px);
	border: 1px solid rgb(255 255 255 / 0.16);
	border-radius: 6px;
	color: #fff;
	font-family: var(--font-mono);
	font-size: 12px;
	font-variant-numeric: tabular-nums;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 3px 8px;
	text-align: center;
	pointer-events: none;
	white-space: nowrap;
	transition: opacity 120ms ease;
}

.hide {
	opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
	.progress-slider-wrap :deep(.vue-slider-rail),
	.progress-slider-wrap :deep(.vue-slider-dot-handle),
	#seek-preview {
		transition: none;
	}
}
</style>
