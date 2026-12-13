<template>
	<v-menu
		v-if="supported"
		v-model="isMenuOpen"
		location="top end"
		origin="auto"
		:offset="8"
		:width="260"
		:min-width="0"
		:max-width="260"
		:max-height="420"
		:close-on-content-click="true"
		scroll-strategy="reposition"
		content-class="quality-menu-overlay"
	>
		<template #activator="{ props }">
			<v-btn
				v-bind="props"
				variant="text"
				class="media-control quality-switcher"
				data-cy="quality-toggle"
				:aria-label="$t('room.quality')"
			>
				{{ display }}
				<v-tooltip activator="parent" location="top" :disabled="!canHover || isMenuOpen">
					{{ $t("room.quality") }}
				</v-tooltip>
			</v-btn>
		</template>

		<v-list v-if="isMenuOpen" class="menu-content quality-menu-list" density="compact">
			<QualityMenuPanel @select="isMenuOpen = false" />
		</v-list>
	</v-menu>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useI18n } from "vue-i18n";
import { useStore } from "@/store";
import { useQualities } from "../composables";
import { usePlayerControlsActivity } from "@/util/player-controls";
import { getFriendlyResolutionLabel } from "@/util/misc";
import QualityMenuPanel from "./QualityMenuPanel.vue";

const { t } = useI18n();
const store = useStore();
const qualities = useQualities();
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const isMenuOpen = ref(false);
// The menu counts as player activity, so the control bar does not hide out from under it.
usePlayerControlsActivity(isMenuOpen);

watch([() => store.state.fullscreen, () => store.state.settings.roomLayout], () => {
	isMenuOpen.value = false;
});

const supported = computed(
	() => qualities.isQualitySupported.value && qualities.videoTracks.value.length > 0,
);

const TRAILING_P = /p$/i;

const display = computed(() => {
	const currentTrack = qualities.currentVideoTrack.value;
	if (qualities.isAutoQualitySupported.value && currentTrack === -1) {
		return t("player.settings.auto");
	}
	const currentQuality = qualities.videoTracks.value[currentTrack];
	if (!currentQuality) {
		return t("player.settings.auto");
	}
	const labelText = currentQuality.label != null ? String(currentQuality.label).trim() : "";
	const raw = labelText || String(getFriendlyResolutionLabel(currentQuality) ?? "").trim();
	if (!raw) {
		return t("player.settings.auto");
	}
	return TRAILING_P.test(raw) ? raw : `${raw}p`;
});
</script>

<style lang="scss" scoped>
@use "./media-controls.scss";

.quality-switcher {
	min-width: 0;
	padding: 0 8px;
	text-transform: none;
	font-family: var(--font-mono);
	font-size: 0.78rem;
	font-weight: 500;
	letter-spacing: 0.02em;
}
</style>

<!-- biome-ignore lint/suspicious/useScopedStyles: Vuetify menu overlay portals outside component root -->
<style lang="scss">
@use "./media-controls.scss";

.quality-menu-list {
	background: media-controls.$menu-background;
	border: 1px solid var(--line-strong);
	border-radius: media-controls.$menu-radius;
	backdrop-filter: blur(16px);
	padding: 4px 0;
}
</style>
