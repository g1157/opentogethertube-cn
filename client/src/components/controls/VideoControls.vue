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
				<VolumeControl v-if="!compact" :disabled="!hasSource" />
				<TimestampDisplay
					:current-position="truePosition"
					:disabled="!hasSource"
					data-cy="timestamp-display"
				/>
				<div class="grow"><!-- Spacer --></div>
				<ClosedCaptionsSwitcher v-if="!compact" />
				<DanmakuSwitcher :disabled="!hasSource" />
				<DanmakuSettingsMenu v-if="!compact" />
				<QualitySwitcher v-if="!compact" />
				<PlaybackRateSwitcher v-if="!compact" :disabled="!hasSource" />
				<VideoSettings
					:compact="compact"
					@show-shortcuts="emit('show-shortcuts')"
					@show-stats="emit('show-stats')"
				/>
				<PictureInPictureButton v-if="!compact" />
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
import { useStore } from "@/store";

const emit = defineEmits(["show-shortcuts", "show-stats", "resize"]);
const controlsBar = ref<HTMLElement | null>(null);
useResizeObserver(controlsBar, entries => {
	const height = entries[0]?.target.getBoundingClientRect().height;
	if (height) {
		emit("resize", Math.ceil(height));
	}
});
const controls = inject(PlayerControlsActivityKey, undefined);
const store = useStore();
const mobilePortrait = useMediaQuery(`${COMPACT_CONTROLS_MAX_QUERY} and (orientation: portrait)`);
const compact = computed(() => mobilePortrait.value && !store.state.fullscreen);
const hasSource = computed(() => Boolean(store.state.room.currentSource?.id));
const hoverKey = Symbol("player:hover");
const dragKey = Symbol("player:drag");
const focusKey = Symbol("player:focus");
const hovered = ref(false);
let pointerPressed = false;
watch(
	[hovered, () => store.state.fullscreen],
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

<!-- biome-ignore lint/suspicious/useScopedStyles: shared child control layout rules -->
<style lang="scss">
@use "./media-controls.scss";

$media-control-background: var(--v-theme-media-control-background, (0, 0, 0));

.video-controls-wrapper .grow {
	flex-grow: 1;
}

.video-controls {
	position: relative;
	min-height: media-controls.$video-controls-height;
	transition:
		opacity 0.2s ease,
		visibility 0.2s ease;
	z-index: var(--z-player-controls, 100);
	padding: 10px 14px 12px;
	width: 100%;

	&.hide {
		pointer-events: none;
		visibility: hidden;
	}

	&.in-video {
		position: absolute;
		bottom: 0;

		background: linear-gradient(
			to top,
			rgba($media-control-background, 0.82) 0%,
			rgba($media-control-background, 0.48) 58%,
			rgba($media-control-background, 0) 100%
		);
		transition:
			opacity 0.2s ease,
			visibility 0.2s ease;

		&.hide {
			opacity: 0;
			transition:
				opacity 0.35s ease,
				visibility 0.35s ease;
			bottom: 0;
		}
	}

	&.outside-video {
		background: rgb($media-control-background);
		border-top: 1px solid rgb(255 255 255 / 0.1);
		border-radius: 0 0 8px 8px;

		&.hide {
			opacity: 0.72;
			pointer-events: auto;
			visibility: visible;
		}
	}

	.controls-row2 {
		display: flex;
		// Wrap instead of scrolling: a horizontally scrollable row let wheel and
		// trackpad gestures drag the whole control strip sideways, and hid whatever
		// did not fit. Wrapped rows just take a second line.
		flex-wrap: wrap;
		row-gap: 4px;
		align-items: center;

		> * {
			flex-shrink: 0;
		}
	}

	&.compact-controls {
		padding: 6px 8px;
		min-height: 0;
	}
}

@media (prefers-reduced-motion: reduce) {
	.video-controls,
	.video-controls.in-video,
	.video-controls.in-video.hide {
		transition: none;
	}
}

/*
 * On 320px screens the compact row did not fit: the fullscreen button wrapped onto a
 * second line and the control bar covered a quarter of the picture. The duration next
 * to the position is the part that can go.
 */
@media (max-width: 360px) {
	.video-controls {
		.video-length,
		.video-length-separator {
			display: none;
		}
	}
}

/*
 * On portrait phones/tablets whose browser does not lock orientation into landscape on
 * fullscreen, keep controls tidy instead of wrapping into three rows.
 */
@media (max-width: 960px) and (orientation: portrait) {
	.player-fullscreen:not(.player-rotated) .video-controls {
		padding: 6px 8px calc(6px + env(safe-area-inset-bottom));

		.controls-row2 {
			row-gap: 2px;
			column-gap: 2px;
		}

		.volume {
			display: none;
		}

		.v-btn.media-control {
			width: 36px;
			height: 36px;
			min-width: 36px;
		}
	}
}
</style>
