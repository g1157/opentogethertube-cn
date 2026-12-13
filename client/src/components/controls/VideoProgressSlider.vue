<template>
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
		:tooltip-formatter="sliderTooltipFormatter"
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
		id="seek-preview"
		:class="{ hide: !seekPreviewVisible }"
		:style="{
			left: seekPreviewX + 'px',
			top: seekPreviewY + 'px',
		}"
	>
		<span>{{ seekPreviewTimestamp }}</span>
	</div>
</template>

<script lang="ts" setup>
import { ref, type Ref, onMounted, onUpdated, computed, inject } from "vue";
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

withDefaults(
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

/**
 * vue-slider renders its own `role="slider"` handle and forwards no label to it, so a
 * screen reader announces an unnamed slider. The shared helper sets the name when the
 * handle exists and on a language switch — not on every progress tick, which used to
 * query the DOM four times a second while a room played.
 */
const slider = ref<{ $el?: HTMLElement } | null>(null);
const { t } = useI18n();

useSliderHandleAttrs(slider, () => ({ "aria-label": t("player.progress") }));

const hasSource = computed(() => Boolean(store.state.room.currentSource?.id));

/** The length the slider runs on: the server's value, or the locally measured duration when
 * the source's metadata probe failed (see resolveVideoLength). */
const effectiveLength = computed(() =>
	resolveVideoLength(store.state.room.currentSource?.length, store.state.playerDuration),
);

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

const sliderTooltipFormatter = ref(secondsToTimestamp);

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
 * Intervals will be layared in the order of they are listed. The last interval will appear on the top.
 * Values are from 0 to 100, regardless of min and max values of the slider.
 */
function getSliderProcesses(dotsPos: number[]) {
	if (!hasSource.value || effectiveLength.value === null || normalisedVideoLength.value <= 0) {
		return [];
	}
	const processes: [number, number, { backgroundColor: string }][] = [];

	const bufferedColor = "rgba(var(--v-theme-primary), 60%)";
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
	processes.push([
		0,
		(seekPreviewPercent.value ?? 0) * 100,
		{ backgroundColor: "rgba(var(--v-theme-secondary), 70%)" },
	]);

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

// computed as a percentage of the slider width
const seekPreviewPercent: Ref<number | null> = ref(null);
const seekPreviewTimestamp = ref("");
const seekPreviewX = ref(0); // x position of the timestamp
const seekPreviewY = ref(0); // y position of the timestamp
const railHovered = ref(false);
const seekPreviewVisible = computed(() => {
	return railHovered.value;
});

function updateSeekPreview(e) {
	if (sliderDisabled.value) {
		resetSeekPreview();
		return;
	}
	const slider = document.getElementById("videoSlider");
	if (!slider) {
		return;
	}
	railHovered.value = true;
	const sliderRect = slider.getBoundingClientRect();
	const sliderPos = e.clientX - sliderRect.left;
	const sliderY = sliderRect.top;
	seekPreviewPercent.value = sliderPos / sliderRect.width;
	seekPreviewTimestamp.value = secondsToTimestamp(
		seekPreviewPercent.value * (effectiveLength.value ?? 0),
	);
	const seekPreview = document.getElementById("seek-preview");
	if (!seekPreview) {
		return;
	}
	const baseX = sliderPos;
	const seekPreviewRect = seekPreview.getBoundingClientRect();
	seekPreviewX.value = sliderRect.left + baseX - seekPreviewRect.width / 2;
	seekPreviewY.value = sliderY - 14 - seekPreviewRect.height / 2;
}

function resetSeekPreview() {
	seekPreviewPercent.value = null;
	railHovered.value = false;
}

onMounted(() => {
	const slider = document.getElementById("videoSlider");
	if (!slider) {
		return;
	}
	slider.addEventListener("mousemove", updateSeekPreview);
	slider.addEventListener("mouseleave", resetSeekPreview);
});

onUpdated(() => {
	const slider = document.getElementById("videoSlider");
	if (!slider) {
		return;
	}
	slider.removeEventListener("mousemove", updateSeekPreview);
	slider.removeEventListener("mouseleave", resetSeekPreview);
	slider.addEventListener("mousemove", updateSeekPreview);
	slider.addEventListener("mouseleave", resetSeekPreview);
});
</script>

<style lang="scss" scoped>
#seek-preview {
	position: fixed;
	background-color: rgba(0, 0, 0, 0.6);
	color: white;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 2px 6px;
	text-align: center;
	pointer-events: none;
}

.hide {
	opacity: 0;
}
</style>
