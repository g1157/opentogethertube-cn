<template>
	<v-btn
		variant="text"
		icon
		:disabled="disabled || !available"
		:aria-pressed="enabled"
		class="media-control"
		data-cy="danmaku-toggle"
		:aria-label="$t('room.danmaku.title')"
		@click="toggleDanmaku()"
	>
		<!-- The same glyph girigiri's player uses: the character, struck through when off. -->
		<span class="danmaku-toggle-glyph" :class="{ 'is-off': !enabled }" aria-hidden="true"
			>弹</span
		>
		<v-tooltip activator="parent" location="top" :disabled="!canHover">
			<span>{{ $t("room.danmaku.title") }}</span>
			<kbd class="ott-kbd-hint">D</kbd>
		</v-tooltip>
	</v-btn>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useDanmaku } from "../composables";
import { useStore } from "@/store";

withDefaults(
	defineProps<{
		disabled?: boolean;
	}>(),
	{
		disabled: false,
	},
);

const store = useStore();
const { available } = useDanmaku();
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");

const enabled = computed(() => store.state.settings.danmakuEnabled);

function toggleDanmaku() {
	store.commit("settings/UPDATE", { danmakuEnabled: !enabled.value });
}
</script>

<style lang="scss" scoped>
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
