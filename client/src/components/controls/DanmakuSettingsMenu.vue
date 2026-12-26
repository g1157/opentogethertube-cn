<template>
	<UiMenu
		v-model="isMenuOpen"
		location="top end"
		origin="auto"
		:offset="8"
		:width="280"
		:min-width="0"
		:max-width="280"
		:max-height="menuMaxHeight"
		:close-on-content-click="false"
		scroll-strategy="reposition"
		content-class="danmaku-settings-overlay"
		:disabled="disabled"
	>
		<template #activator="{ props }">
			<UiButton
				v-bind="props"
				variant="text"
				icon
				:disabled="disabled"
				class="media-control"
				data-cy="danmaku-settings-toggle"
				:aria-label="$t('room.danmaku.settings')"
			>
				<UiIcon :icon="mdiTuneVariant" />
				<UiTooltip activator="parent" location="top" :disabled="!canHover">
					{{ $t("room.danmaku.settings") }}
				</UiTooltip>
			</UiButton>
		</template>

		<UiContainer v-if="isMenuOpen" class="danmaku-settings-menu" data-player-shortcuts="off">
			<UiList class="menu-content danmaku-panel-list" density="compact">
				<DanmakuSettingsPanel />
			</UiList>
		</UiContainer>
	</UiMenu>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useMediaQuery, useWindowSize } from "@vueuse/core";
import { mdiTuneVariant } from "@mdi/js";
import { usePlayerControlsActivity } from "@/util/player-controls";
import { DanmakuSettingsPanel } from "./lazy-danmaku-settings";

const menuProps = withDefaults(
	defineProps<{
		disabled?: boolean;
		controlsHeight?: number;
	}>(),
	{
		disabled: false,
		controlsHeight: 0,
	},
);

const isMenuOpen = ref(false);
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const { height: viewportHeight } = useWindowSize({ type: "visual" });
// Keep the whole panel inside the viewport above the control bar; the menu content is the
// only scroller, so the bottom rows are reachable instead of being clipped twice.
const menuMaxHeight = computed(() =>
	Math.max(
		144,
		Math.min(520, (viewportHeight.value || window.innerHeight) - menuProps.controlsHeight - 28),
	),
);
// The menu counts as player activity, so the control bar does not hide out from under it.
usePlayerControlsActivity(isMenuOpen);
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";

.danmaku-settings-menu {
	/* The UiMenu content owns the border, background and scrolling; this wrapper only
	   provides the panel's full-width layout. */
	background: transparent;
	border: 0;
	border-radius: 0;
	padding: 0;
	width: 100%;
	min-height: 0;
	box-shadow: none;
	overflow: visible;
}
</style>
