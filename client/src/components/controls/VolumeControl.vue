<template>
	<UiButton
		icon
		variant="text"
		size="small"
		class="media-control"
		:disabled="disabled"
		:aria-label="muteLabel"
		@click="toggleMute"
		data-cy="volume-toggle"
	>
		<UiIcon :icon="volumeIcon" />
		<UiTooltip activator="parent" location="bottom" :disabled="!canHover">
			<span>{{ muteLabel }}</span>
		</UiTooltip>
	</UiButton>
	<div class="volume">
		<UiSlider
			:model-value="volume.volume.value"
			:disabled="disabled"
			:aria-label="t('player.volume')"
			:aria-valuetext="`${Math.round(volume.volume.value)}%`"
			color="primary"
			track-color="rgba(255, 255, 255, 0.28)"
			hide-details
			density="compact"
			:min="0"
			:max="100"
			:step="1"
			:ripple="false"
			thumb-label="hover"
			@update:model-value="changed"
			data-cy="volume-slider"
		>
			<template #thumb-label="{ modelValue }">{{ Math.round(modelValue) }}%</template>
		</UiSlider>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { useVolume } from "../composables";
import { mdiVolumeHigh, mdiVolumeMedium, mdiVolumeLow, mdiVolumeOff } from "@mdi/js";

withDefaults(
	defineProps<{
		disabled?: boolean;
	}>(),
	{
		disabled: false,
	},
);

const emit = defineEmits(["update:volume"]);

const { t } = useI18n();
const volume = useVolume();
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");

/** The button announces what it will do, so mute and unmute must not share a name. */
const muteLabel = computed(() =>
	volume.isMuted.value ? t("player.volume-unmute") : t("player.volume-mute"),
);

const volumeIcon = computed(() => {
	const volumeLevel = volume.volume.value;
	if (volume.isMuted.value || volumeLevel === 0) {
		return mdiVolumeOff;
	}

	if (volumeLevel >= 66) {
		return mdiVolumeHigh;
	} else if (volumeLevel >= 33) {
		return mdiVolumeMedium;
	} else {
		return mdiVolumeLow;
	}
});

function changed(value: number) {
	emit("update:volume", value);
	volume.volume.value = value;
}

function toggleMute() {
	volume.isMuted.value = !volume.isMuted.value;
}
</script>

<style lang="scss" scoped>
@use "./media-controls.scss";
@use "../../variables.scss";

.volume {
	display: flex;
	align-items: center;
	width: 150px;
	margin-left: 10px;
	margin-right: 20px;

	:deep(.ott-slider) {
		margin: 0;
	}

	@media (max-width: variables.$md-max) {
		width: 100px;
	}
}
</style>
