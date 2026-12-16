<template>
	<div
		ref="panel"
		class="player-stats"
		:class="{ 'player-stats-docked': docked }"
		data-cy="player-stats-panel"
		data-player-shortcuts="off"
		tabindex="0"
		role="region"
		:aria-label="$t('player.stats.title')"
		@keydown.esc.prevent.stop="emit('close')"
	>
		<div class="player-stats-header">
			<span>{{ $t("player.stats.title") }}</span>
			<button
				type="button"
				class="player-stats-close"
				:aria-label="$t('common.close')"
				@click="emit('close')"
			>
				×
			</button>
		</div>
		<div v-for="section in sections" :key="section.titleKey" class="player-stats-section">
			<div class="player-stats-section-title">{{ $t(section.titleKey) }}</div>
			<div v-for="row in section.rows" :key="row.labelKey" class="player-stats-row">
				<span class="player-stats-label">{{ $t(row.labelKey) }}</span>
				<span class="player-stats-value">
					{{ row.value ?? (row.valueKey ? $t(row.valueKey, row.params ?? {}) : "—") }}
				</span>
			</div>
		</div>
		<!-- The A/B step: bending off makes the same clip play without the continuous rate
		     re-timing. The choice is saved on this device, so it stays off after a reload. -->
		<div class="player-stats-row player-stats-action-row">
			<button
				type="button"
				class="player-stats-bend-toggle"
				:disabled="!rateBendBrowserSupported"
				@click="toggleRateBend"
			>
				{{ $t("player.stats.rate-bend") }}：{{
					$t(
						!rateBendBrowserSupported
							? "player.stats.rate-bend-unsupported"
							: rateBendEnabled
								? "common.on"
								: "common.off",
					)
				}}
			</button>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useSettingsStore } from "@/store";
import { rateBendSupported } from "@/util/webkit-media";
import { usePlayerStats } from "./composables/player-stats";

const props = defineProps<{
	/** The live media element, when the current player owns one. */
	videoElement?: HTMLVideoElement;
	docked?: boolean;
}>();
const emit = defineEmits(["close"]);
const settingsStore = useSettingsStore();
const panel = ref<HTMLElement>();
let opener: HTMLElement | null = null;
onMounted(() => {
	opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	panel.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => {
	if (opener?.isConnected && panel.value?.contains(document.activeElement)) {
		opener.focus({ preventScroll: true });
	}
});
const rateBendBrowserSupported = rateBendSupported();
const rateBendEnabled = computed(() => rateBendBrowserSupported && settingsStore.rateBendEnabled);

function toggleRateBend() {
	if (!rateBendBrowserSupported) {
		return;
	}
	settingsStore.update({ rateBendEnabled: !rateBendEnabled.value });
}

// Sampling only runs while the panel is mounted.
const { sections } = usePlayerStats(
	() => props.videoElement,
	() => true,
);
</script>

<style scoped>
.player-stats {
	--top: max(0.5rem, env(safe-area-inset-top));
	position: absolute;
	top: var(--top);
	left: var(--details-left, 8px);
	z-index: 5;
	width: min(var(--details-width, 17rem), calc(100% - 1rem));
	max-height: min(
		var(--details-height, 100%),
		calc(100% - var(--top) - var(--player-controls-height, 90px) - 0.5rem)
	);
	overflow-y: auto;
	overscroll-behavior: contain;
	touch-action: pan-y;
	scrollbar-width: thin;
	scroll-padding-top: 44px;
	border-radius: 10px;
	background: rgb(5 10 16 / 74%);
	box-shadow: inset 0 0 0 1px rgb(255 255 255 / 12%);
	color: #fff;
	text-shadow: 0 1px 3px #000;
	font-size: 0.78rem;
	line-height: 1.45;
	font-variant-numeric: tabular-nums;
}
.player-stats:focus-visible,
.player-stats button:focus-visible {
	outline: 2px solid white;
	outline-offset: -2px;
}
.player-stats-header {
	position: sticky;
	top: 0;
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding-left: 12px;
	background: rgb(5 10 16 / 90%);
	font-weight: 600;
}
.player-stats button {
	min-height: 44px;
	color: inherit;
	cursor: pointer;
}
.player-stats-close {
	width: 44px;
	font-size: 1.25rem;
}
.player-stats-section {
	padding: 8px 12px;
}
.player-stats-section + .player-stats-section,
.player-stats-action-row {
	border-top: 1px solid rgb(255 255 255 / 20%);
}
.player-stats-section-title {
	font-weight: 650;
	color: #92efe1;
	margin-bottom: 5px;
}
.player-stats-row {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 0.5rem;
	margin-block: 3px;
}
.player-stats-bend-toggle {
	width: 100%;
	font: inherit;

	&:disabled {
		opacity: 0.65;
		cursor: not-allowed;
	}
}
.player-stats button:hover {
	background: rgb(255 255 255 / 12%);
}
.player-stats-label {
	flex: 0 1 48%;
}
.player-stats-value {
	min-width: 0;
	overflow-wrap: anywhere;
	text-align: right;
}
@media (max-width: 600px) {
	.player-stats {
		font-size: 0.75rem;
	}
}
.player-stats-docked {
	position: relative;
	top: auto;
	left: auto;
	width: 100%;
	max-height: clamp(9rem, 36dvh, 22rem);
	margin-block: 8px;
	background: #10161e;
}
</style>
