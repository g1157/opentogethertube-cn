<template>
	<div class="danmaku-panel">
		<div v-if="!danmakuAvailable" class="danmaku-unavailable">
			{{ $t("room.danmaku.unavailable") }}
		</div>
		<div class="danmaku-page-switch">
			<UiBtnToggle
				v-model="page"
				mandatory
				variant="text"
				density="compact"
				color="primary"
				class="danmaku-pages"
			>
				<UiButton value="basic" size="small" data-cy="danmaku-page-basic">
					{{ $t("room.danmaku.page-basic") }}
				</UiButton>
				<UiButton value="sources" size="small" data-cy="danmaku-page-sources">
					{{ $t("room.danmaku.page-sources") }}
				</UiButton>
			</UiBtnToggle>
		</div>
		<template v-if="page === 'basic'">
			<div class="danmaku-page danmaku-basic-page">
				<div class="danmaku-row danmaku-row-slider">
					<div class="danmaku-row-top">
						<span class="danmaku-row-label">{{ $t("room.danmaku.opacity") }}</span>
						<span class="danmaku-row-value">{{ opacityPercent }}%</span>
					</div>
					<UiSlider
						v-model="danmakuOpacity"
						:min="0.1"
						:max="1"
						:step="0.05"
						color="primary"
						density="compact"
						hide-details
						data-cy="danmaku-opacity"
					/>
				</div>
				<div class="danmaku-row">
					<span class="danmaku-row-label">{{ $t("room.danmaku.font-size") }}</span>
					<UiBtnToggle
						v-model="danmakuFontSize"
						mandatory
						variant="text"
						density="compact"
						color="primary"
						class="danmaku-chips"
					>
						<UiButton
							v-for="size in DANMAKU_FONT_SIZE_OPTIONS"
							:key="size"
							:value="size"
							size="x-small"
							:data-cy="`danmaku-font-${size}`"
						>
							{{ $t(`room.danmaku.font-size-${size}`) }}
						</UiButton>
					</UiBtnToggle>
				</div>
				<div class="danmaku-row">
					<span class="danmaku-row-label">{{ $t("room.danmaku.speed") }}</span>
					<UiBtnToggle
						v-model="danmakuSpeed"
						mandatory
						variant="text"
						density="compact"
						color="primary"
						class="danmaku-chips danmaku-speed-chips"
					>
						<UiButton
							v-for="speed in DANMAKU_SPEED_OPTIONS"
							:key="speed"
							:value="speed"
							size="x-small"
							:data-cy="`danmaku-speed-${speed}`"
						>
							{{ speed }}
						</UiButton>
					</UiBtnToggle>
				</div>
				<div class="danmaku-row">
					<span class="danmaku-row-label">{{ $t("room.danmaku.area") }}</span>
					<UiBtnToggle
						v-model="danmakuDisplayArea"
						mandatory
						variant="text"
						density="compact"
						color="primary"
						class="danmaku-chips"
					>
						<UiButton
							v-for="area in DANMAKU_AREAS"
							:key="area"
							:value="area"
							size="x-small"
							:data-cy="`danmaku-area-${area}`"
						>
							{{ $t(`room.danmaku.area-${area}`) }}
						</UiButton>
					</UiBtnToggle>
				</div>
				<div class="danmaku-row">
					<span class="danmaku-row-label">{{ $t("room.danmaku.density") }}</span>
					<UiBtnToggle
						v-model="danmakuDensity"
						mandatory
						variant="text"
						density="compact"
						color="primary"
						class="danmaku-chips"
					>
						<UiButton
							v-for="density in DANMAKU_DENSITY_OPTIONS"
							:key="density"
							:value="density"
							size="x-small"
							:data-cy="`danmaku-density-${density}`"
						>
							{{ $t(`room.danmaku.density-${density}`) }}
						</UiButton>
					</UiBtnToggle>
				</div>
				<div class="danmaku-row danmaku-row-stack">
					<span class="danmaku-row-label">{{ $t("room.danmaku.blocking") }}</span>
					<UiBtnToggle
						v-model="blockedTypes"
						multiple
						variant="text"
						density="compact"
						color="primary"
						class="danmaku-chips danmaku-block-chips"
					>
						<UiButton value="scroll" size="x-small" data-cy="danmaku-block-scroll">
							{{ $t("room.danmaku.block-scroll") }}
						</UiButton>
						<UiButton value="top" size="x-small" data-cy="danmaku-block-top">
							{{ $t("room.danmaku.block-top") }}
						</UiButton>
						<UiButton value="bottom" size="x-small" data-cy="danmaku-block-bottom">
							{{ $t("room.danmaku.block-bottom") }}
						</UiButton>
						<UiButton value="colored" size="x-small" data-cy="danmaku-block-colored">
							{{ $t("room.danmaku.block-colored") }}
						</UiButton>
					</UiBtnToggle>
				</div>
				<div class="danmaku-row">
					<span class="danmaku-row-label">{{ $t("room.danmaku.anti-collision") }}</span>
					<UiSwitch
						v-model="danmakuAntiCollision"
						color="primary"
						density="compact"
						hide-details
						class="danmaku-switch"
						data-cy="danmaku-anti-collision"
					/>
				</div>
			</div>
		</template>
		<DanmakuSourcesPanel v-else />
	</div>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useSettingsStore } from "@/store";
import {
	DANMAKU_AREAS,
	DANMAKU_DENSITY_OPTIONS,
	DANMAKU_FONT_SIZE_OPTIONS,
	DANMAKU_SPEED_OPTIONS,
} from "@/stores/settings";
import { useDanmaku } from "../composables";
import DanmakuSourcesPanel from "./DanmakuSourcesPanel.vue";

const settingsStore = useSettingsStore();
const page = ref<"basic" | "sources">("basic");
const danmaku = useDanmaku();
const danmakuAvailable = computed(() => danmaku.available.value);

/** The panel has two pages: appearance settings and the comment sources. */
const danmakuOpacity = computed({
	get: () => settingsStore.danmakuOpacity,
	set: value => settingsStore.update({ danmakuOpacity: value }),
});
const opacityPercent = computed(() => Math.round(settingsStore.danmakuOpacity * 100));
const danmakuFontSize = computed({
	get: () => settingsStore.danmakuFontSize,
	set: value => settingsStore.update({ danmakuFontSize: value }),
});
const danmakuSpeed = computed({
	get: () => settingsStore.danmakuSpeed,
	set: value => settingsStore.update({ danmakuSpeed: value }),
});
const danmakuDisplayArea = computed({
	get: () => settingsStore.danmakuDisplayArea,
	set: value => settingsStore.update({ danmakuDisplayArea: value }),
});
const danmakuDensity = computed({
	get: () => settingsStore.danmakuDensity,
	set: value => settingsStore.update({ danmakuDensity: value }),
});
const danmakuAntiCollision = computed({
	get: () => settingsStore.danmakuAntiCollision,
	set: value => settingsStore.update({ danmakuAntiCollision: value }),
});
/** The four block switches act as one chip group. */
const blockedTypes = computed({
	get: () => {
		const settings = settingsStore;
		const types: string[] = [];
		if (settings.danmakuBlockScroll) {
			types.push("scroll");
		}
		if (settings.danmakuBlockTop) {
			types.push("top");
		}
		if (settings.danmakuBlockBottom) {
			types.push("bottom");
		}
		if (settings.danmakuBlockColored) {
			types.push("colored");
		}
		return types;
	},
	set: (types: unknown) => {
		const selected = Array.isArray(types) ? types : [];
		settingsStore.update({
			danmakuBlockScroll: selected.includes("scroll"),
			danmakuBlockTop: selected.includes("top"),
			danmakuBlockBottom: selected.includes("bottom"),
			danmakuBlockColored: selected.includes("colored"),
		});
	},
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: the panel is rendered inside different menus, so its rows cannot carry a single scope id. -->
<style lang="scss">
/* The panel already pads itself; Vuetify's 8px top and bottom on the wrapping list pushed
   the menu past its max height and gave the whole panel a scrollbar. */
.danmaku-panel-list.ott-list {
	padding: 0;
}

.danmaku-panel {
	display: flex;
	flex-direction: column;
	gap: 0;
	padding: 8px 12px 10px;
	font-size: 0.85rem;

	/* The menu content is the only scroll container. The panel itself never scrolls, so the
	   bottom rows (anti-collision) stay in flow and are reachable without nested scrollbars. */
	.danmaku-page {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-height: 0;
	}

	.danmaku-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 30px;
	}

	.danmaku-row-label {
		flex: 0 0 auto;
		white-space: nowrap;
		font-size: 0.8rem;
		line-height: 1.25;
		opacity: 0.9;
	}

	.danmaku-row-value {
		flex: 0 0 auto;
		min-width: 34px;
		text-align: right;
		font-size: 0.8rem;
		font-variant-numeric: tabular-nums;
		opacity: 0.6;
	}

	.danmaku-switch {
		flex: 0 0 auto;
		margin: 0;
	}

	/* One quiet track with equal-width segments. The buttons are text variants so they do
	   not draw their own border, background or shadow inside the track. */
	.danmaku-chips.ott-btn-toggle {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		align-items: stretch;
		gap: 2px;
		flex: 1 1 0;
		min-width: 0;
		width: auto;
		height: auto;
		padding: 2px;
		border: 1px solid var(--line);
		border-radius: 9px;
		background: color-mix(in srgb, var(--foreground) 5%, transparent);
		box-shadow: none;
	}

	.danmaku-chips .ott-btn {
		width: 100%;
		min-width: 0;
		height: 26px;
		min-height: 26px;
		padding: 0 4px;
		border: 0 !important;
		border-radius: 6px !important;
		background: transparent !important;
		box-shadow: none !important;
		color: var(--muted-foreground);
		font-size: 0.76rem;
		font-weight: 550;
		line-height: 1;
		letter-spacing: normal;
		text-transform: none;
	}

	.danmaku-chips .ott-btn:hover {
		background: color-mix(in srgb, var(--foreground) 8%, transparent) !important;
		color: var(--foreground);
	}

	.danmaku-chips .ott-btn[aria-pressed="true"],
	.danmaku-chips .ott-btn[aria-pressed="true"]:hover {
		background: color-mix(in srgb, var(--primary) 18%, transparent) !important;
		color: var(--primary) !important;
		font-weight: 650;
	}

	/* Six speed stops share one line: numbers only, equal-width blocks. */
	.danmaku-speed-chips .ott-btn {
		padding: 0 2px;
		font-size: 0.74rem;
	}

	.danmaku-row-slider {
		flex-direction: column;
		align-items: stretch;
		gap: 2px;

		.danmaku-row-top {
			display: flex;
			align-items: center;
			justify-content: space-between;
		}

		.ott-slider {
			margin: 0;
		}
	}

	/* Four blocking switches read as a tidy 2 x 2 grid instead of a 3 + 1 orphan row. */
	.danmaku-row-stack {
		flex-direction: column;
		align-items: stretch;
		gap: 4px;
	}

	.danmaku-block-chips.ott-btn-toggle {
		grid-auto-flow: row;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-auto-columns: auto;
		flex: none;
		width: 100%;
	}

	.danmaku-block-chips .ott-btn {
		padding: 0 8px;
	}

	/* A slider that shares its row with the label and the value. */
	.danmaku-slider-row {
		.danmaku-inline-slider {
			flex: 1 1 auto;
			margin: 0;
		}

		/* The exact-value field beside the slider; narrow, so the slider keeps its room. */
		.danmaku-offset-field {
			flex: 0 0 62px;

			.ott-field-box {
				min-height: 30px;
				padding: 0 6px;
				font-size: 0.78rem;
			}

			input[type="number"] {
				appearance: textfield;
				-moz-appearance: textfield;
			}

			input[type="number"]::-webkit-inner-spin-button,
			input[type="number"]::-webkit-outer-spin-button {
				appearance: none;
				margin: 0;
			}
		}
	}

	.danmaku-match-label {
		flex: 1 1 auto;
		min-width: 0;
		text-align: right;
		font-size: 0.72rem;
		line-height: 1.35;
		opacity: 0.75;
	}

	.danmaku-match-empty {
		opacity: 0.55;
	}

	.danmaku-match-pending {
		align-items: center;
		gap: 8px;

		.danmaku-match-label {
			text-align: left;
			opacity: 0.65;
		}
	}

	.danmaku-page-switch {
		display: flex;
		justify-content: center;
		padding-bottom: 6px;

		.danmaku-pages.ott-btn-toggle {
			display: grid;
			grid-auto-flow: column;
			grid-auto-columns: minmax(0, 1fr);
			gap: 2px;
			width: 100%;
			height: auto;
			padding: 2px;
			border: 1px solid var(--line);
			border-radius: 9px;
			background: color-mix(in srgb, var(--foreground) 5%, transparent);

			.ott-btn {
				width: 100%;
				height: 26px;
				min-height: 26px;
				min-width: 0;
				padding: 0 8px;
				border: 0 !important;
				border-radius: 6px !important;
				background: transparent !important;
				box-shadow: none !important;
				color: var(--muted-foreground);
				font-size: 0.78rem;
				letter-spacing: 0.01em;
				text-transform: none;
			}

			.ott-btn[aria-pressed="true"] {
				background: var(--primary) !important;
				color: var(--primary-foreground) !important;
				font-weight: 650;
			}
		}
	}

	.danmaku-section {
		& + .danmaku-section {
			margin-top: 6px;
			padding-top: 6px;
			border-top: 1px solid var(--line);
		}

		.danmaku-section-title {
			margin: 0 0 2px;
			color: var(--signal);
			font-family: var(--font-mono);
			font-size: 0.68rem;
			font-weight: 600;
			letter-spacing: 0.14em;
			opacity: 0.9;
		}
	}

	.danmaku-search-inline {
		display: flex;
		align-items: center;
		gap: 6px;

		.ott-field {
			flex: 1 1 auto;
			min-width: 0;
		}

		.ott-btn {
			flex: 0 0 auto;
		}
	}

	.danmaku-count {
		flex: 0 0 auto;
		font-size: 0.72rem;
		font-variant-numeric: tabular-nums;
		opacity: 0.6;
	}

	.danmaku-slim-field {
		.ott-field-box {
			min-height: 30px;
			padding-top: 0;
			padding-bottom: 0;
			font-size: 0.8rem;
		}
	}

	.danmaku-match-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}

	.danmaku-sources {
		.danmaku-row {
			min-height: 28px;
		}

		.danmaku-row,
		.danmaku-search-inline {
			margin-top: 4px;
		}
	}

	.danmaku-search-view {
		height: min(340px, 52vh);
		min-height: 240px;
		overflow: hidden;

		.danmaku-search-view-head {
			display: flex;
			align-items: center;
			gap: 6px;
			min-height: 26px;

			.danmaku-search-view-title {
				flex: 1 1 auto;
				min-width: 0;
				overflow: visible;
				white-space: normal;
				line-height: 1.3;
				color: var(--signal);
				font-family: var(--font-mono);
				font-size: 0.7rem;
				letter-spacing: 0.08em;
				opacity: 0.9;
			}
		}

		.danmaku-search-body {
			display: flex;
			flex-direction: column;
			flex: 1 1 auto;
			min-height: 0;
		}

		.danmaku-search-results {
			flex: 1 1 auto;
			min-height: 0;
			overflow-y: auto;
			background: transparent;

			/* Show an anime's name in full; the list is the one place the full title
			   matters more than a tidy single line. */
			.ott-list-item {
				height: auto;
				min-height: 34px;
				padding: 6px 8px;
			}

			.ott-list-item-title {
				overflow: visible;
				white-space: normal;
				text-overflow: clip;
				word-break: break-word;
				font-size: 0.82rem;
				line-height: 1.4;
			}

			.ott-list-item-subtitle {
				overflow: visible;
				white-space: normal;
				text-overflow: clip;
				font-size: 0.7rem;
				line-height: 1.3;
				opacity: 0.65;
			}
		}
	}

	.danmaku-search-empty {
		margin-top: 6px;
		font-size: 0.75rem;
		opacity: 0.6;
	}

	.danmaku-line-label {
		margin: 4px 0 2px;
		font-size: 0.75rem;
		opacity: 0.7;
	}

	.danmaku-line-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;

		.ott-btn {
			min-width: 0;
			padding: 0 8px;
			text-transform: none;
		}
	}

	.danmaku-unavailable {
		opacity: 0.7;
		padding: 4px 0;
	}
}
</style>
