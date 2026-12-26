<template>
	<div
		class="native-video-shell"
		:class="[playerClass, { 'video-fill-cover': fillMode === 'cover', 'video-mirror': mirror }]"
	>
		<video
			:class="{ 'has-caption-layer': captionText }"
			:id="videoId"
			ref="videoElem"
			:key="surfaceGeneration"
			playsinline
			webkit-playsinline
			preload="auto"
			:crossorigin="crossorigin ? 'anonymous' : undefined"
			:poster="poster"
			@loadedmetadata="emit('loadedmetadata')"
			@loadeddata="emit('ready')"
			@canplay="emit('ready')"
			@seeked="emit('ready')"
			@playing="emit('playing')"
			@pause="emit('pause')"
			@waiting="emit('buffering')"
			@stalled="emit('stalled')"
			@loadstart="emit('buffering')"
			@progress="emit('progress')"
			@durationchange="emit('durationchange')"
			@ended="emit('ended')"
			@error="emit('error')"
		>
			<slot name="tracks"></slot>
		</video>
		<UpscaleLayer
			v-if="effectiveUpscaleMode !== 'off'"
			:video="videoElem"
			:mode="enhancementLayerMode(effectiveUpscaleMode)"
		/>
		<div ref="subtitleCanvasHost" v-show="assVisible" class="jassub-canvas-host"></div>
		<DanmakuLayer v-if="videoElem" :video="videoElem" :video-url="videoUrl" />
		<div
			v-if="captionText"
			class="video-captions"
			:class="{
				'large-captions': settingsStore.largeCaptions,
				'boxed-captions': settingsStore.boxedCaptions,
			}"
			dir="auto"
		>
			<span>{{ captionText }}</span>
		</div>
		<slot name="overlay"></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from "vue";
import { useSettingsStore } from "@/store";
import { useVideoCaptions } from "../composables/video-captions";
import { enhancementLayerMode } from "@/stores/settings";
import UpscaleLayer from "./UpscaleLayer.vue";
import DanmakuLayer from "./DanmakuLayer.vue";

interface Props {
	playerClass: string;
	videoUrl: string;
	videoId?: string;
	poster?: string;
	crossorigin?: boolean;
	surfaceGeneration?: number;
	assVisible?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
	videoId: undefined,
	poster: undefined,
	crossorigin: true,
	surfaceGeneration: 0,
	assVisible: false,
});

const emit = defineEmits<{
	loadedmetadata: [];
	ready: [];
	playing: [];
	pause: [];
	buffering: [];
	stalled: [];
	progress: [];
	durationchange: [];
	ended: [];
	error: [];
}>();

const settingsStore = useSettingsStore();
const videoElem = ref<HTMLVideoElement | undefined>();
const subtitleCanvasHost = ref<HTMLDivElement | undefined>();

// Sources without CORS headers cannot be read into a WebGL2/WebGPU texture without tainting it.
const effectiveUpscaleMode = computed(() =>
	props.crossorigin ? settingsStore.upscaleMode : "off",
);
const captionText = useVideoCaptions(videoElem, () => effectiveUpscaleMode.value !== "off");
const fillMode = computed(() => settingsStore.videoFillMode);
const mirror = computed(() => settingsStore.videoMirror);

// Fallback for players that do not dispose their native controller before unmount: a
// removed audio-routed element must be muted, paused and unloaded instead of being left
// to drain its Web Audio tail.
onBeforeUnmount(() => {
	const video = videoElem.value;
	if (!video) {
		return;
	}
	video.muted = true;
	video.pause();
	video.removeAttribute("src");
	video.load();
});

defineExpose({
	videoElem,
	subtitleCanvasHost,
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: shared shell styles apply across child canvases -->
<style lang="scss">
.native-video-shell {
	position: relative;
	container-type: size;
	display: flex;
	align-items: center;
	justify-content: center;
	max-width: 100%;
	max-height: 100%;
	width: 100%;
	height: 100%;
}

.native-video-shell video {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: contain;
	object-position: 50% 50%;
}

.native-video-shell .jassub-canvas-host {
	position: absolute;
	inset: var(--details-top-clearance, 0px) 0 var(--ass-bottom, 0px) var(--details-clearance, 0px);
	pointer-events: none;
}

// The worker renders in video coordinates. Fit the entire transparent plane into
// the unobstructed area so both signs at the top and dialogue at the bottom survive.
.native-video-shell .jassub-canvas {
	display: block;
	width: 100% !important;
	height: 100% !important;
	object-fit: contain;
}

.native-video-shell.video-fill-cover video,
.native-video-shell.video-fill-cover .upscale-canvas {
	object-fit: cover;
}

.native-video-shell.video-mirror video,
.native-video-shell.video-mirror .upscale-canvas {
	transform: scaleX(-1);
}
/* Keep the selected track showing for native controls, PiP and assistive technology.
   Only suppress its paint while the replacement text is actually on screen. */
.native-video-shell video.has-caption-layer::cue {
	color: transparent;
	background-color: transparent;
	text-shadow: none;
}

// Blink paints a separate window behind the cue even with a transparent cue background.
.native-video-shell video.has-caption-layer::-webkit-media-text-track-container {
	opacity: 0;
}

.video-captions {
	position: absolute;
	bottom: var(--caption-clearance, 5%);
	left: max(5%, var(--details-clearance, 0px));
	right: 5%;
	z-index: 1;
	pointer-events: none;
	user-select: none;
	text-align: center;
	font-size: clamp(15px, min(2.65cqw, 5.6cqh), 52px);
	font-weight: 600;
	line-height: 1.3;
	white-space: pre-line;
	overflow-wrap: anywhere;
	text-wrap: balance;
	color: white;
	text-shadow:
		0 1px 3px #000,
		0 2px 6px #000;
	-webkit-text-stroke: 0.075em rgb(0 0 0 / 88%);
	paint-order: stroke fill;

	&.large-captions {
		font-size: clamp(18px, min(3.4cqw, 7.2cqh), 68px);
	}

	&.boxed-captions span {
		padding: 0.02em 0.32em;
		background: rgb(0 0 0 / 76%);
		box-decoration-break: clone;
		-webkit-box-decoration-break: clone;
		border-radius: 0.17em;
	}
}
</style>
