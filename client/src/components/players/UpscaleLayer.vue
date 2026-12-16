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
import { useSettingsStore, useToastStore } from "@/store";
import { pictureInPictureActive } from "@/util/picture-in-picture";
import {
	createUpscaleLifecycle,
	type UpscaleLayerMode,
	type UpscaleLifecycleNotice,
} from "@/util/upscale/lifecycle";

const props = defineProps<{
	video?: HTMLVideoElement;
	mode: UpscaleLayerMode;
}>();

const settingsStore = useSettingsStore();
const toastStore = useToastStore();
const canvasHost = ref<HTMLElement | null>(null);
const preparing = ref(false);

function handleNotice(notice: UpscaleLifecycleNotice) {
	if (notice.kind === "degraded") {
		toastStore.addToast({
			style: ToastStyle.Neutral,
			level: "content",
			content: i18n.global.t(
				notice.integratedGpu
					? "room.upscale.degraded-integrated-gpu"
					: "room.upscale.degraded",
				{
					target: notice.targetMode
						? i18n.global.t(`room.upscale.short.${notice.targetMode}`)
						: `${notice.targetScale}×`,
				},
			),
			duration: 3500,
		});
		return;
	}
	if (notice.kind === "fallback") {
		toastStore.addToast({
			style: ToastStyle.Error,
			level: "critical",
			content: i18n.global.t(notice.messageKey),
			duration: 6000,
		});
		return;
	}
	toastStore.addToast({
		style: ToastStyle.Neutral,
		level: "critical",
		content: i18n.global.t("room.upscale.savedata-sharpen"),
		duration: 8000,
	});
}

const lifecycle = createUpscaleLifecycle({
	getHost: () => canvasHost.value,
	getVideo: () => props.video,
	getMode: () => props.mode,
	getSettings: () => settingsStore,
	isPictureInPictureActive: () => pictureInPictureActive.value,
	afterSaveDataUpdate: () => nextTick(),
	onPreparingChange: value => {
		preparing.value = value;
	},
	onTransientSettings: patch => {
		settingsStore.updateTransient(patch);
	},
	onNotify: handleNotice,
});

watch(
	() => props.video,
	(video, oldVideo) => lifecycle.handleVideoChange(video, oldVideo),
);

watch(
	() => props.mode,
	mode => lifecycle.handleModeChange(mode),
);

// Firefox keeps painting the page's picture next to its PiP copy. OmniPlayer covers it, and no
// part of the chain can reach the floating window (it carries the raw video), so the renderer is
// stopped for as long as the window is up and rebuilt when it closes.
watch(pictureInPictureActive, active => lifecycle.handlePictureInPictureChange(active));

watch(
	() => settingsStore.upscaleAutoDegrade,
	() => lifecycle.handleAutoDegradeChange(),
);

watch(
	() => settingsStore.upscaleScale,
	() => lifecycle.handleScaleChange(),
);

watch(
	() => settingsStore.upscaleStrength,
	() => lifecycle.handleStrengthChange(),
);

// Cover changes the displayed pixel size as well as the crop. WebGL chains re-plan for
// the new canvas in place; WebGPU presets capture their output size and must be rebuilt.
watch(
	() => settingsStore.videoFillMode,
	() => lifecycle.handleFillModeChange(),
);

onMounted(() => {
	void lifecycle.mount();
});

onBeforeUnmount(() => {
	lifecycle.dispose();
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
