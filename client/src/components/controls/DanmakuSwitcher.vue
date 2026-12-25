<template>
	<UiButton
		variant="text"
		icon
		:disabled="disabled || !available"
		class="media-control"
		data-cy="danmaku-toggle"
		:aria-label="$t('room.danmaku.title')"
		@click="toggleDanmaku()"
	>
		<!-- The same glyph girigiri's player uses: the character, struck through when off. -->
		<span class="danmaku-toggle-glyph" :class="{ 'is-off': !enabled }" aria-hidden="true"
			>弹</span
		>
		<UiTooltip activator="parent" location="top" :disabled="!canHover">
			{{ $t("room.danmaku.title") }}
		</UiTooltip>
	</UiButton>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useDanmaku } from "../composables";
import { useSettingsStore } from "@/store";

withDefaults(
	defineProps<{
		disabled?: boolean;
	}>(),
	{
		disabled: false,
	},
);

const settingsStore = useSettingsStore();
const { available } = useDanmaku();
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");

const enabled = computed(() => settingsStore.danmakuEnabled);

function toggleDanmaku() {
	settingsStore.update({ danmakuEnabled: !enabled.value });
}
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";

.danmaku-toggle-glyph {
	position: relative;
	font-size: 1.05rem;
	font-weight: 600;
	line-height: 1;

	&.is-off::after {
		content: "";
		position: absolute;
		left: -4px;
		right: -4px;
		// The strike crosses the middle of the glyph: lifting it to the upper part (which
		// an earlier pass did) left it reading as a line floating above the character.
		top: 50%;
		height: 3px;
		border-radius: 2px;
		background: currentColor;
		transform: translateY(-50%) rotate(-45deg);
		transform-origin: center;
	}
}
</style>
