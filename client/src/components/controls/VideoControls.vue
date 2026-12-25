<template>
	<div class="video-controls-wrapper">
		<div
			ref="controlsBar"
			:class="{
				'video-controls': true,
				'in-video': mode === 'in-video',
				'outside-video': mode === 'outside-video',
				'hide': !controlsVisible,
				'compact-controls': compact,
				'condensed-controls': condensed,
			}"
			:aria-hidden="!controlsVisible"
			:inert="!controlsVisible || undefined"
			@pointerenter="onPointerEnter"
			@pointerleave="onPointerLeave"
			@pointerdown="onPointerDown"
			@focusin="onFocusIn"
			@focusout="controls?.hold(focusKey, false)"
		>
			<VideoProgressSlider :current-position="sliderPosition" />
			<div class="controls-row2">
				<BasicControls
					:current-position="truePosition"
					:compact="compact"
					:disabled="!hasSource"
				/>
				<!-- eslint-disable-next-line vue/no-v-model-argument -->
				<VolumeControl v-if="!condensed" :disabled="!hasSource" />
				<TimestampDisplay
					:current-position="truePosition"
					:disabled="!hasSource"
					data-cy="timestamp-display"
				/>
				<div class="grow"><!-- Spacer --></div>
				<ClosedCaptionsSwitcher v-if="!compact" :controls-height="barHeight" />
				<DanmakuSwitcher :disabled="!hasSource" />
				<DanmakuSettingsMenu v-if="!condensed" :controls-height="barHeight" />
				<QualitySwitcher v-if="!condensed" />
				<PlaybackRateSwitcher v-if="!condensed" :disabled="!hasSource" />
				<VideoSettings
					:compact="condensed"
					:controls-height="barHeight"
					:sheet="mobilePortrait && !appStore.fullscreen"
					@show-shortcuts="emit('show-shortcuts')"
					@show-stats="emit('show-stats')"
					@show-invite="emit('show-invite')"
				/>
				<PictureInPictureButton v-if="!condensed" />
				<LayoutSwitcher />
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import BasicControls from "./BasicControls.vue";
import ClosedCaptionsSwitcher from "./ClosedCaptionsSwitcher.vue";
import DanmakuSettingsMenu from "./DanmakuSettingsMenu.vue";
import DanmakuSwitcher from "./DanmakuSwitcher.vue";
import QualitySwitcher from "./QualitySwitcher.vue";
import LayoutSwitcher from "./LayoutSwitcher.vue";
import TimestampDisplay from "./TimestampDisplay.vue";
import VideoProgressSlider from "./VideoProgressSlider.vue";
import VolumeControl from "./VolumeControl.vue";
import PlaybackRateSwitcher from "./PlaybackRateSwitcher.vue";
import VideoSettings from "./VideoSettings.vue";
import PictureInPictureButton from "./PictureInPictureButton.vue";
import { computed, inject, onMounted, onUnmounted, ref, watch } from "vue";
import { useMediaQuery, useResizeObserver } from "@vueuse/core";
import { PlayerControlsActivityKey } from "@/util/player-controls";
import { COMPACT_CONTROLS_MAX_QUERY } from "@/util/breakpoints";
import { useRoomStore, useAppStore } from "@/store";

const emit = defineEmits(["show-shortcuts", "show-stats", "show-invite", "resize"]);
const controlsBar = ref<HTMLElement | null>(null);
const barWidth = ref(0);
const barHeight = ref(90);
useResizeObserver(controlsBar, entries => {
	// Layout dimensions stay correct when the iOS fullscreen fallback rotates the element.
	const target = entries[0]?.target as HTMLElement | undefined;
	if (target?.clientWidth) {
		const style = getComputedStyle(target);
		// Reserve extra width consumed by a notch on either edge.
		const inset = (value: string) => Math.max(0, (Number.parseFloat(value) || 0) - 14);
		barWidth.value = target.clientWidth - inset(style.paddingLeft) - inset(style.paddingRight);
	}
	const height = target?.offsetHeight || target?.getBoundingClientRect().height;
	if (height) {
		barHeight.value = Math.ceil(height);
		emit("resize", barHeight.value);
	}
});
const controls = inject(PlayerControlsActivityKey, undefined);
const roomStore = useRoomStore();
const appStore = useAppStore();
const mobilePortrait = useMediaQuery(`${COMPACT_CONTROLS_MAX_QUERY} and (orientation: portrait)`);
// Only use the viewport as a fallback until the first measurement. A desktop with its
// companion panel open can offer less space than a phone in landscape.
const compact = computed(() =>
	barWidth.value ? barWidth.value < 528 : mobilePortrait.value && !appStore.fullscreen,
);
const condensed = computed(() => (barWidth.value ? barWidth.value < 900 : compact.value));
const hasSource = computed(() => Boolean(roomStore.currentSource?.id));
const hoverKey = Symbol("player:hover");
const dragKey = Symbol("player:drag");
const focusKey = Symbol("player:focus");
const hovered = ref(false);
let pointerPressed = false;
watch(
	[hovered, () => appStore.fullscreen],
	([hover, fullscreen]) => controls?.hold(hoverKey, hover && !fullscreen),
	{ flush: "sync" },
);
function onPointerEnter(event: PointerEvent) {
	if (event.pointerType === "mouse") {
		hovered.value = true;
		controls?.activity();
	}
}
function onPointerLeave(event: PointerEvent) {
	if (event.pointerType === "mouse") {
		hovered.value = false;
	}
}
function onPointerDown() {
	pointerPressed = true;
	controls?.hold(focusKey, false);
	controls?.hold(dragKey, true);
}
function onFocusIn(event: FocusEvent) {
	if (
		!pointerPressed &&
		event.target instanceof Element &&
		(event.target.matches(":focus-visible") || event.target.matches('input, [role="slider"]'))
	) {
		controls?.hold(focusKey, true);
	}
	controls?.activity();
}
function releaseDrag() {
	pointerPressed = false;
	controls?.hold(dragKey, false);
}
onMounted(() => {
	window.addEventListener("pointerup", releaseDrag);
	window.addEventListener("pointercancel", releaseDrag);
	window.addEventListener("blur", releaseDrag);
});
onUnmounted(() => {
	window.removeEventListener("pointerup", releaseDrag);
	window.removeEventListener("pointercancel", releaseDrag);
	window.removeEventListener("blur", releaseDrag);
	for (const key of [hoverKey, dragKey, focusKey]) {
		controls?.hold(key, false);
	}
});

withDefaults(
	defineProps<{
		sliderPosition: number;
		truePosition: number;
		controlsVisible?: boolean;
		mode?: "in-video" | "outside-video";
	}>(),
	{
		controlsVisible: false,
		mode: "in-video",
	},
);
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";

$media-control-background: var(--v-theme-media-control-background, (0, 0, 0));

.grow {
	flex-grow: 1;
}

.video-controls {
	position: relative;
	min-height: 0;
	transition:
		opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1),
		visibility 0.22s cubic-bezier(0.22, 1, 0.36, 1);
	z-index: 100;
	padding: 0 max(14px, env(safe-area-inset-right)) max(8px, env(safe-area-inset-bottom))
		max(14px, env(safe-area-inset-left));
	width: 100%;
	color: #fff;
	container-type: inline-size;
	font-variant-numeric: tabular-nums;

	&.hide {
		pointer-events: none;
		visibility: hidden;
	}

	&.in-video {
		position: absolute;
		bottom: 0;

		background: linear-gradient(
			to top,
			rgba($media-control-background, 0.91),
			rgba($media-control-background, 0.68) 58%,
			rgba($media-control-background, 0)
		);
		transition:
			opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1),
			visibility 0.22s cubic-bezier(0.22, 1, 0.36, 1);

		&.hide {
			opacity: 0;
			transition:
				opacity 0.35s cubic-bezier(0.22, 1, 0.36, 1),
				visibility 0.35s cubic-bezier(0.22, 1, 0.36, 1);
			bottom: 0;
		}
	}

	&.outside-video {
		background: rgb($media-control-background);
		border-radius: 0 0 10px 10px;

		&.hide {
			opacity: 0;
			transition:
				opacity 0.35s cubic-bezier(0.22, 1, 0.36, 1),
				visibility 0.35s cubic-bezier(0.22, 1, 0.36, 1);
		}
	}

	.controls-row2 {
		display: flex;
		align-items: center;
		min-height: 44px;

		> * {
			flex-shrink: 0;
		}
	}

	.controls-row2 .ott-btn.media-control {
		width: 44px;
		height: 44px;
		min-width: 44px;
		padding: 0;

		&:focus-visible {
			outline: 2px solid currentColor;
			outline-offset: -3px;
		}
	}

	[data-cy="playback-toggle"] .ott-icon {
		font-size: 30px;
	}

	[data-cy="timestamp-display"] {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 0 10px;
		font-size: 0.875rem;
		font-weight: 500;
		white-space: nowrap;
	}

	.video-length,
	.video-length-separator {
		color: #c2cbd4;
	}

	.volume {
		margin: 0 10px 0 4px;
		width: clamp(70px, 8cqw, 112px);
	}

	&.condensed-controls {
		padding-inline: max(8px, env(safe-area-inset-left)) max(8px, env(safe-area-inset-right));
		padding-bottom: max(4px, env(safe-area-inset-bottom));
		min-height: 0;
	}

	@container (max-width: 359px) or (480px <= width < 560px) {
		.video-length,
		.video-length-separator {
			display: none;
		}

		[data-cy="timestamp-display"] {
			padding-inline: 4px;
		}
	}
}
</style>
