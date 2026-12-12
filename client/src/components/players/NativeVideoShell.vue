<template>
	<div
		class="native-video-shell"
		:class="[playerClass, { 'video-fill-cover': fillMode === 'cover', 'video-mirror': mirror }]"
	>
		<video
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
		<slot name="overlay"></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useStore } from "@/store";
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

const store = useStore();
const videoElem = ref<HTMLVideoElement | undefined>();
const subtitleCanvasHost = ref<HTMLDivElement | undefined>();

// Sources without CORS headers cannot be read into a WebGL2/WebGPU texture without tainting it.
const effectiveUpscaleMode = computed(() =>
	props.crossorigin ? store.state.settings.upscaleMode : "off",
);
const fillMode = computed(() => store.state.settings.videoFillMode);
const mirror = computed(() => store.state.settings.videoMirror);

defineExpose({
	videoElem,
	subtitleCanvasHost,
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: shared shell styles apply across child canvases -->
<style lang="scss">
.native-video-shell {
	position: relative;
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

.native-video-shell .jassub-canvas-host,
.native-video-shell .jassub-canvas {
	position: absolute;
	inset: 0;
	pointer-events: none;
}

.native-video-shell.video-fill-cover video,
.native-video-shell.video-fill-cover .upscale-canvas {
	object-fit: cover;
}

.native-video-shell.video-mirror video,
.native-video-shell.video-mirror .upscale-canvas {
	transform: scaleX(-1);
}
</style>
