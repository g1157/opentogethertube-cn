<template>
	<v-btn
		variant="text"
		icon
		v-if="!isMobile && !store.state.fullscreen"
		@click="rotateRoomLayout"
		class="media-control"
		:aria-label="layoutLabel"
		:aria-pressed="store.state.settings.roomLayout === 'theater'"
	>
		<v-icon
			v-if="store.state.settings.roomLayout === 'theater'"
			style="transform: scaleX(180%)"
			:icon="mdiSquareOutline"
		/>
		<v-icon v-else style="transform: scaleX(130%)" :icon="mdiSquareOutline" />
		<v-tooltip activator="parent" location="top" v-model="layoutTooltip" :disabled="!canHover">
			<span>{{ layoutLabel }}</span>
		</v-tooltip>
	</v-btn>
	<v-btn
		variant="text"
		icon
		@click="toggleFullscreen()"
		class="media-control"
		:aria-label="$t('room.toggle-fullscreen')"
		:aria-pressed="store.state.fullscreen"
	>
		<v-icon :icon="store.state.fullscreen ? mdiFullscreenExit : mdiFullscreen" />
		<v-tooltip
			activator="parent"
			location="top"
			v-model="fullscreenTooltip"
			:disabled="!canHover"
		>
			<span>{{ $t("room.toggle-fullscreen") }}</span>
			<kbd class="ott-kbd-hint">F</kbd>
		</v-tooltip>
	</v-btn>
</template>

<script lang="ts" setup>
import { mdiSquareOutline, mdiFullscreen, mdiFullscreenExit } from "@mdi/js";
import { computed, inject, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useMediaQuery } from "@vueuse/core";
import { useStore } from "@/store";
import { RoomLayoutMode } from "@/stores/settings";
import { PlayerFullscreenKey } from "@/util/player-fullscreen";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";

const store = useStore();
const { t } = useI18n();
const fullscreen = inject(PlayerFullscreenKey);
const layoutTooltip = shallowRef(false);
const fullscreenTooltip = shallowRef(false);
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const isMobile = useMediaQuery(PHONE_MAX_QUERY);
const layoutLabel = computed(() =>
	t(store.state.settings.roomLayout === "theater" ? "room.default-layout" : "room.theater-mode"),
);

watch([isMobile, () => store.state.fullscreen], () => {
	layoutTooltip.value = false;
	fullscreenTooltip.value = false;
});

function toggleFullscreen() {
	fullscreenTooltip.value = false;
	void fullscreen?.toggle();
}

function rotateRoomLayout() {
	const layouts = [RoomLayoutMode.default, RoomLayoutMode.theater];
	const newLayout =
		layouts[(layouts.indexOf(store.state.settings.roomLayout) + 1) % layouts.length];
	store.commit("settings/UPDATE", { roomLayout: newLayout });
	layoutTooltip.value = false;
}
</script>

<style lang="scss" scoped>
@use "./media-controls.scss";
</style>
