<template>
	<div class="ms-series-view" data-cy="emby-series-bar">
		<div class="ms-series-hero">
			<img
				v-if="backdropUrl"
				:src="backdropUrl"
				alt=""
				class="ms-series-backdrop"
				loading="lazy"
			/>
			<div class="ms-series-scrim"></div>
			<div class="ms-series-hero-inner">
				<div class="ms-series-top-row">
					<UiButton
						size="small"
						variant="tonal"
						:prepend-icon="mdiArrowLeft"
						class="ms-series-back"
						data-cy="emby-series-back"
						@click="emit('back')"
					>
						{{ t("emby-browser.back-to-library") }}
					</UiButton>
					<UiSpacer />
					<UiButton
						v-if="episodes.length > 0"
						size="small"
						variant="tonal"
						color="primary"
						:loading="batchQueueing"
						:disabled="loadingEpisodes || batchQueueing"
						:prepend-icon="mdiPlaylistPlus"
						data-cy="media-queue-season"
						@click="emit('queue-season', episodes)"
					>
						{{
							batchQueueing
								? t("emby-browser.queue-season-progress", {
										done: batchDone,
										total: batchTotal,
									})
								: t("emby-browser.queue-season", { count: episodes.length })
						}}
					</UiButton>
				</div>

				<div class="ms-series-identity">
					<img
						v-if="posterUrl"
						:src="posterUrl"
						alt=""
						class="ms-series-poster"
						loading="lazy"
					/>
					<div class="ms-series-meta">
						<h2 class="ms-series-title">{{ seriesName }}</h2>
						<div class="ms-series-chips">
							<span v-if="seriesItem?.ProductionYear" class="ms-series-chip">
								{{ seriesItem.ProductionYear }}
							</span>
							<span
								v-if="
									typeof seriesItem?.CommunityRating === 'number' &&
									seriesItem.CommunityRating > 0
								"
								class="ms-series-chip ms-series-rating"
							>
								<UiIcon :icon="mdiStar" size="13" />
								{{ seriesItem.CommunityRating.toFixed(1) }}
							</span>
							<span v-if="seasons.length > 0" class="ms-series-chip">
								{{ t("emby-browser.season-count", { count: seasons.length }) }}
							</span>
						</div>
						<p v-if="seriesItem?.Overview" class="ms-series-overview">
							{{ seriesItem.Overview }}
						</p>
					</div>
				</div>
			</div>
		</div>

		<div v-if="seasons.length > 0" class="ms-season-tabs" data-cy="media-season-tabs">
			<button
				v-for="season in seasons"
				:key="season.Id"
				type="button"
				class="ms-season-pill"
				:class="{ 'ms-season-pill-active': selectedSeasonId === season.Id }"
				:data-cy="`media-season-${season.Id}`"
				@click="emit('select-season', season.Id)"
			>
				{{ season.Name }}
				<span v-if="typeof season.ChildCount === 'number'" class="ms-season-count">
					{{ season.ChildCount }}
				</span>
			</button>
		</div>

		<div v-if="loadingEpisodes" class="ms-episode-skeletons" data-cy="emby-loading">
			<div v-for="n in 6" :key="n" class="ms-episode-skeleton"></div>
		</div>
		<div v-else-if="episodes.length === 0" class="ms-episode-empty" data-cy="emby-empty">
			<UiIcon :icon="mdiMovieOpenOutline" size="28" />
			<p>{{ t("emby-browser.empty") }}</p>
		</div>
		<div v-else class="ms-episode-list" data-cy="emby-grid">
			<div
				v-for="(ep, idx) in episodes"
				:key="ep.Id"
				role="button"
				tabindex="0"
				class="ms-episode-row"
				:class="{ 'ms-episode-row-selected': selectedId === ep.Id }"
				:aria-pressed="selectedId === ep.Id"
				:data-cy="`emby-item-${ep.Id}`"
				@click="emit('select-episode', ep)"
				@keydown.enter.prevent="emit('select-episode', ep)"
				@keydown.space.prevent="emit('select-episode', ep)"
			>
				<div class="ms-ep-thumb-wrap">
					<img
						v-if="episodeThumb(ep)"
						:src="episodeThumb(ep)"
						alt=""
						class="ms-ep-thumb"
						loading="lazy"
					/>
					<div v-else class="ms-ep-thumb-empty">
						<UiIcon :icon="mdiPlayCircleOutline" size="24" />
					</div>
					<span v-if="episodeNumber(ep, idx)" class="ms-ep-badge">
						{{ episodeNumber(ep, idx) }}
					</span>
					<div
						v-if="playedPercent(ep) > 0"
						class="ms-ep-progress-track"
						aria-hidden="true"
					>
						<div
							class="ms-ep-progress-fill"
							:style="{ width: `${playedPercent(ep)}%` }"
						></div>
					</div>
				</div>

				<div class="ms-ep-info">
					<div class="ms-ep-head">
						<span class="ms-ep-title">{{ ep.Name }}</span>
						<span v-if="episodeRuntime(ep)" class="ms-ep-runtime">
							{{ episodeRuntime(ep) }}
						</span>
					</div>
					<p v-if="ep.Overview" class="ms-ep-overview">{{ ep.Overview }}</p>
				</div>

				<div class="ms-ep-quick-actions" @click.stop>
					<UiButton
						icon
						size="small"
						variant="text"
						:title="t('emby-browser.queue-from-here')"
						:disabled="batchQueueing"
						@click="emit('queue-season', episodes.slice(idx))"
					>
						<UiIcon :icon="mdiPlaylistPlay" size="18" />
					</UiButton>
				</div>
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { useI18n } from "vue-i18n";
import {
	mdiArrowLeft,
	mdiMovieOpenOutline,
	mdiPlayCircleOutline,
	mdiPlaylistPlay,
	mdiPlaylistPlus,
	mdiStar,
} from "@mdi/js";
import { formatEmbyEpisodeCode, formatEmbyRuntime, type EmbyItem } from "@/util/emby";

defineProps<{
	seriesName: string;
	seriesItem?: EmbyItem;
	posterUrl?: string;
	backdropUrl?: string;
	seasons: EmbyItem[];
	selectedSeasonId: string;
	episodes: EmbyItem[];
	selectedId?: string;
	loadingEpisodes: boolean;
	batchQueueing: boolean;
	batchDone: number;
	batchTotal: number;
	episodeThumb: (item: EmbyItem) => string | undefined;
}>();

const emit = defineEmits<{
	"back": [];
	"select-season": [seasonId: string];
	"select-episode": [episode: EmbyItem];
	"queue-season": [episodes: EmbyItem[]];
}>();

const { t } = useI18n();

function episodeNumber(item: EmbyItem, idx: number): string {
	const code = formatEmbyEpisodeCode(item);
	if (code) {
		return code;
	}
	if (typeof item.IndexNumber === "number" && item.IndexNumber > 0) {
		return `E${String(item.IndexNumber).padStart(2, "0")}`;
	}
	return `E${String(idx + 1).padStart(2, "0")}`;
}

function episodeRuntime(item: EmbyItem): string {
	return formatEmbyRuntime(item.RunTimeTicks);
}

function playedPercent(item: EmbyItem): number {
	const pct = item.UserData?.PlayedPercentage;
	if (typeof pct === "number" && Number.isFinite(pct) && pct > 0) {
		return Math.min(100, Math.round(pct));
	}
	return 0;
}
</script>

<style scoped>
.ms-series-view {
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.ms-series-hero {
	position: relative;
	border-radius: var(--r-lg, 14px);
	overflow: hidden;
	border: 1px solid rgba(var(--v-border-color), 0.22);
	background: rgba(var(--v-theme-on-surface), 0.05);
}

.ms-series-backdrop {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
	filter: blur(2px);
	transform: scale(1.03);
	opacity: 0.45;
}

.ms-series-scrim {
	position: absolute;
	inset: 0;
	background: linear-gradient(
		180deg,
		rgba(10, 13, 18, 0.5) 0%,
		rgba(10, 13, 18, 0.88) 70%,
		rgba(10, 13, 18, 0.96) 100%
	);
}

.ms-series-hero-inner {
	position: relative;
	z-index: 1;
	padding: 14px 16px 16px;
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.ms-series-top-row {
	display: flex;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
}

.ms-series-identity {
	display: flex;
	align-items: flex-end;
	gap: 14px;
}

.ms-series-poster {
	width: 72px;
	aspect-ratio: 2 / 3;
	object-fit: cover;
	border-radius: 8px;
	box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
	flex-shrink: 0;
}

.ms-series-meta {
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.ms-series-title {
	margin: 0;
	font-size: 1.25rem;
	font-weight: 650;
	color: #fff;
	line-height: 1.25;
}

.ms-series-chips {
	display: flex;
	align-items: center;
	gap: 10px;
	flex-wrap: wrap;
}

.ms-series-chip {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	font-size: 0.8rem;
	color: rgba(255, 255, 255, 0.78);
	font-family: var(--font-mono, monospace);
}

.ms-series-rating {
	color: #f5c451;
	font-weight: 600;
}

.ms-series-overview {
	margin: 0;
	font-size: 0.84rem;
	line-height: 1.5;
	color: rgba(255, 255, 255, 0.74);
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.ms-season-tabs {
	display: flex;
	align-items: center;
	gap: 8px;
	overflow-x: auto;
	padding-bottom: 2px;
	scrollbar-width: thin;
}

.ms-season-pill {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 6px 14px;
	border-radius: 999px;
	border: 1px solid rgba(var(--v-border-color), 0.25);
	background: rgba(var(--v-theme-on-surface), 0.04);
	color: rgba(var(--v-theme-on-surface), 0.78);
	font-size: 0.84rem;
	font-weight: 500;
	white-space: nowrap;
	cursor: pointer;
	transition:
		background-color 140ms ease,
		border-color 140ms ease,
		color 140ms ease;
}

.ms-season-pill:hover {
	background: rgba(var(--v-theme-primary), 0.12);
	color: rgb(var(--v-theme-on-surface));
}

.ms-season-pill-active {
	background: rgb(var(--v-theme-primary));
	border-color: rgb(var(--v-theme-primary));
	color: rgb(var(--v-theme-on-primary));
	font-weight: 600;
}

.ms-season-count {
	font-size: 0.74rem;
	opacity: 0.78;
	font-family: var(--font-mono, monospace);
}

.ms-episode-list {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-episode-row {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 8px 10px;
	border-radius: var(--r-md, 10px);
	border: 1px solid transparent;
	background: rgba(var(--v-theme-on-surface), 0.025);
	cursor: pointer;
	transition:
		background-color 140ms ease,
		border-color 140ms ease,
		transform 140ms ease;
}

.ms-episode-row:hover {
	background: rgba(var(--v-theme-primary), 0.08);
	border-color: rgba(var(--v-theme-primary), 0.25);
}

.ms-episode-row:focus-visible {
	outline: 2px solid rgb(var(--v-theme-primary));
	outline-offset: 2px;
}

.ms-episode-row-selected {
	background: rgba(var(--v-theme-primary), 0.14);
	border-color: rgb(var(--v-theme-primary));
}

.ms-ep-thumb-wrap {
	position: relative;
	width: 128px;
	aspect-ratio: 16 / 9;
	border-radius: 7px;
	overflow: hidden;
	background: rgba(var(--v-theme-on-surface), 0.08);
	flex-shrink: 0;
}

.ms-ep-thumb {
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.ms-ep-thumb-empty {
	width: 100%;
	height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	color: rgba(var(--v-theme-on-surface), 0.35);
}

.ms-ep-badge {
	position: absolute;
	left: 6px;
	bottom: 6px;
	padding: 2px 6px;
	border-radius: 5px;
	background: rgba(0, 0, 0, 0.72);
	color: #fff;
	font-family: var(--font-mono, monospace);
	font-size: 0.7rem;
	font-weight: 600;
}

.ms-ep-progress-track {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 0;
	height: 3px;
	background: rgba(255, 255, 255, 0.25);
}

.ms-ep-progress-fill {
	height: 100%;
	background: rgb(var(--v-theme-primary));
}

.ms-ep-info {
	flex: 1 1 auto;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.ms-ep-head {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 10px;
}

.ms-ep-title {
	font-size: 0.94rem;
	font-weight: 600;
	color: rgb(var(--v-theme-on-surface));
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-ep-runtime {
	flex-shrink: 0;
	font-family: var(--font-mono, monospace);
	font-size: 0.76rem;
	color: rgba(var(--v-theme-on-surface), 0.58);
}

.ms-ep-overview {
	margin: 0;
	font-size: 0.8rem;
	line-height: 1.45;
	color: rgba(var(--v-theme-on-surface), 0.65);
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.ms-ep-quick-actions {
	flex-shrink: 0;
	opacity: 0.72;
}

.ms-episode-row:hover .ms-ep-quick-actions {
	opacity: 1;
}

.ms-episode-skeletons {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-episode-skeleton {
	height: 82px;
	border-radius: var(--r-md, 10px);
	background: rgba(var(--v-theme-on-surface), 0.06);
	animation: ms-pulse 1.5s ease-in-out infinite;
}

.ms-episode-empty {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 8px;
	min-height: 140px;
	color: rgba(var(--v-theme-on-surface), 0.65);
}

@keyframes ms-pulse {
	0%,
	100% {
		opacity: 0.5;
	}
	50% {
		opacity: 1;
	}
}

@media (max-width: 640px) {
	.ms-ep-thumb-wrap {
		width: 104px;
	}

	.ms-series-poster {
		display: none;
	}
}
</style>
