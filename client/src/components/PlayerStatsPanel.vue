<template>
	<div
		class="player-stats"
		role="region"
		:aria-label="$t('player.stats.title')"
		data-cy="player-stats-panel"
	>
		<div class="player-stats-header">
			<span class="player-stats-title">{{ $t("player.stats.title") }}</span>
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
				:aria-pressed="rateBendEnabled"
				@click="toggleRateBend"
			>
				{{ $t("player.stats.rate-bend") }}:
				{{ $t(rateBendEnabled ? "common.on" : "common.off") }}
			</button>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useStore } from "@/store";
import { usePlayerStats } from "./composables/player-stats";

const props = defineProps<{
	/** The live media element, when the current player owns one. */
	videoElement?: HTMLVideoElement;
}>();
const emit = defineEmits(["close"]);
const store = useStore();
const rateBendEnabled = computed(() => store.state.settings.rateBendEnabled);

function toggleRateBend() {
	store.commit("settings/UPDATE", { rateBendEnabled: !rateBendEnabled.value });
}

// Sampling only runs while the panel is mounted.
const { sections } = usePlayerStats(
	() => props.videoElement,
	() => true,
);
</script>

<style scoped>
/*
 * Precision telemetry HUD pinned to top-left over the frame. Stays pointer-events: none
 * on normal desktop heights so the video and gestures stay reachable, and switches to
 * scrollable on compact/mobile viewports so diagnostics are never silently clipped.
 */
.player-stats {
	position: absolute;
	/* Clear the "now playing" bar so the two translucent panels never overlap. */
	top: calc(max(12px, env(safe-area-inset-top)) + 44px);
	left: 0.5rem;
	z-index: var(--z-player-hud, 5);
	max-width: min(16.5rem, calc(100% - 1rem));
	max-height: calc(100% - var(--player-controls-height, 64px) - 56px);
	overflow: hidden;
	padding: 0.35rem 0.55rem 0.4rem;
	border: 1px solid rgb(255 255 255 / 14%);
	border-radius: 6px;
	background: rgb(10 9 8 / 62%);
	backdrop-filter: blur(8px) saturate(125%);
	color: rgb(255 255 255 / 96%);
	text-shadow:
		0 0 3px rgb(0 0 0 / 85%),
		0 1px 2px rgb(0 0 0 / 70%);
	font-size: 0.7rem;
	line-height: 1.32;
	font-variant-numeric: tabular-nums;
	pointer-events: none;
}

.player-stats-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 0.4rem;
	font-weight: 600;
	opacity: 0.96;
}

.player-stats-title {
	font-family: var(--font-mono);
	letter-spacing: 0.04em;
}

.player-stats-close {
	pointer-events: auto;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 24px;
	min-height: 24px;
	border: none;
	border-radius: 4px;
	background: transparent;
	color: inherit;
	font-size: 1rem;
	line-height: 1;
	padding: 0;
	cursor: pointer;
	opacity: 0.8;
}

.player-stats-close:hover {
	opacity: 1;
	background: rgb(255 255 255 / 12%);
}

.player-stats-close:focus-visible,
.player-stats-bend-toggle:focus-visible {
	outline: 2px solid var(--signal, #4fe6df);
	outline-offset: 2px;
	border-radius: 4px;
}

.player-stats-section {
	margin-top: 0.25rem;
}

.player-stats-section-title {
	margin-top: 0.2rem;
	color: var(--signal, #4fe6df);
	opacity: 0.85;
	font-family: var(--font-mono);
	text-transform: uppercase;
	letter-spacing: 0.06em;
	font-size: 0.58rem;
}

.player-stats-row {
	display: flex;
	align-items: baseline;
	gap: 0.35rem;
}

/* The diagnostic toggle is the panel's only interactive row besides the close button. */
.player-stats-action-row {
	margin-top: 0.35rem;
	padding-top: 0.3rem;
	border-top: 1px solid rgb(255 255 255 / 14%);
}

.player-stats-bend-toggle {
	pointer-events: auto;
	border: 1px solid rgb(255 255 255 / 16%);
	border-radius: 4px;
	background: rgb(255 255 255 / 6%);
	color: inherit;
	font: inherit;
	font-family: var(--font-mono);
	padding: 3px 8px;
	min-height: 24px;
	cursor: pointer;
	opacity: 0.9;
}

.player-stats-bend-toggle:hover {
	opacity: 1;
	background: rgb(255 255 255 / 14%);
}

.player-stats-label {
	flex: 0 0 4.6rem;
	opacity: 0.72;
}

.player-stats-value {
	flex: 1 1 auto;
	font-family: var(--font-mono);
	overflow-wrap: anywhere;
}

@media (max-height: 520px) {
	.player-stats {
		overflow-y: auto;
		pointer-events: auto;
		overscroll-behavior: contain;
	}
}

/* On phones the title bar, subtitles and controls crowd the same corner; sit above the
   controls and voice pill instead, where nothing else is drawn. Keep the width in sync with
   PHONE_MAX_QUERY in util/breakpoints.ts. */
@media (max-width: 800px) {
	.player-stats {
		top: auto;
		bottom: calc(var(--player-controls-height, 90px) + 3.25rem);
		max-width: min(14.5rem, calc(100% - 1.25rem));
		max-height: calc(100% - var(--player-controls-height, 90px) - 4.5rem);
		overflow-y: auto;
		pointer-events: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
	}
}
</style>
