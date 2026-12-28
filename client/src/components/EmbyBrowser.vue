<template>
	<UiDialog v-model="isOpen" max-width="1280" scrollable>
		<UiCard class="ms-dialog-card" data-cy="emby-dialog">
			<header class="ms-header">
				<div class="ms-header-left">
					<UiIcon :icon="mdiServerNetwork" class="ms-header-icon" />
					<span class="ms-header-title">{{ t("emby-browser.title") }}</span>
					<button
						v-if="connected"
						type="button"
						class="ms-server-chip"
						data-cy="emby-account-chip"
						:title="t('emby-browser.switch-server')"
						@click="disconnect"
					>
						<span class="ms-server-dot" :class="`ms-dot-${serverKind}`"></span>
						<span class="ms-server-chip-text">
							{{ serverBrandLabel }} · {{ serverName }}
						</span>
						<span class="ms-server-chip-user">{{ userName }}</span>
					</button>
				</div>

				<div v-if="connected" class="ms-header-search">
					<UiInput
						v-model="search"
						:placeholder="t('emby-browser.search-placeholder')"
						density="compact"
						variant="outlined"
						hide-details
						clearable
						data-cy="emby-search"
						@click:clear="clearSearch"
						@keydown.enter.prevent="runImmediateSearch"
					>
						<template #prepend-inner>
							<UiIcon :icon="mdiMagnify" size="18" />
						</template>
					</UiInput>
				</div>

				<div class="ms-header-actions">
					<template v-if="connected">
						<UiButton
							size="small"
							:variant="
								showTranscoderSettings || transcoderConfigured ? 'tonal' : 'text'
							"
							:color="transcoderConfigured ? 'success' : undefined"
							:prepend-icon="mdiSwapHorizontal"
							data-cy="emby-transcoder-toggle"
							@click="showTranscoderSettings = !showTranscoderSettings"
						>
							<span class="ms-hide-xs">{{
								t("emby-browser.transcoder-toggle")
							}}</span>
							<span v-if="transcoderConfigured" class="ms-transcoder-dot"></span>
						</UiButton>
						<UiButton
							size="small"
							variant="text"
							:prepend-icon="mdiSwapVertical"
							data-cy="emby-disconnect"
							@click="disconnect"
						>
							<span class="ms-hide-xs">{{ t("emby-browser.switch-server") }}</span>
						</UiButton>
					</template>
					<UiButton
						icon
						variant="text"
						size="small"
						:aria-label="t('emby-browser.close')"
						data-cy="emby-close"
						@click="isOpen = false"
					>
						<UiIcon :icon="mdiClose" />
					</UiButton>
				</div>
			</header>

			<UiDivider />

			<div class="ms-body">
				<UiAlert
					v-if="isPublicUnprotectedRoom"
					type="warning"
					variant="tonal"
					density="compact"
					class="ms-top-alert"
					data-cy="emby-public-room-warning"
				>
					{{ t("emby-browser.public-room-warning") }}
				</UiAlert>

				<UiAlert
					v-if="error"
					type="error"
					variant="tonal"
					closable
					class="ms-top-alert"
					data-cy="emby-error"
					@click:close="error = ''"
				>
					{{ error }}
				</UiAlert>

				<div v-if="!connected" class="ms-connect-scroll">
					<EmbyConnectForm
						@started="error = ''"
						@connected="onConnected"
						@failed="error = $event"
					/>
				</div>

				<template v-else>
					<div v-if="showTranscoderSettings" class="ms-transcoder-drawer">
						<EmbyTranscoderSettings
							:configured="transcoderConfigured"
							:initial="transcoderConfig"
							@update:config="transcoderConfig = $event"
						/>
					</div>

					<nav class="ms-nav-strip" data-cy="media-nav-strip">
						<div class="ms-nav-pills" role="tablist">
							<button
								type="button"
								role="tab"
								class="ms-nav-pill"
								:class="{
									'ms-nav-pill-active': activeNav === 'home' && !isSearching,
								}"
								:aria-selected="activeNav === 'home' && !isSearching"
								data-cy="media-tab-home"
								@click="selectHomeTab"
							>
								<UiIcon :icon="mdiHomeVariantOutline" size="16" />
								{{ t("emby-browser.tab-home") }}
							</button>
							<button
								v-for="view in views"
								:key="view.Id"
								type="button"
								role="tab"
								class="ms-nav-pill"
								:class="{
									'ms-nav-pill-active': activeNav === view.Id && !isSearching,
								}"
								:aria-selected="activeNav === view.Id && !isSearching"
								:data-cy="`media-tab-${view.Id}`"
								@click="selectLibraryTab(view.Id)"
							>
								{{ view.Name }}
							</button>
						</div>

						<div class="ms-nav-controls">
							<span
								v-if="resultsLabel && activeNav !== 'home'"
								class="ms-results-count"
								data-cy="emby-results-count"
							>
								{{ resultsLabel }}
							</span>
							<UiButton
								v-if="isSearching"
								size="small"
								variant="text"
								data-cy="emby-clear-search"
								@click="clearSearch"
							>
								{{ t("emby-browser.clear-search") }}
							</UiButton>
							<select
								v-if="activeNav !== 'home' || isSearching"
								v-model="sortPreset"
								class="ms-compact-select"
								:aria-label="t('emby-browser.sort-label')"
								data-cy="media-sort-select"
								@change="reloadLibrary"
							>
								<option value="latest">{{ t("emby-browser.sort-latest") }}</option>
								<option value="name">{{ t("emby-browser.sort-name") }}</option>
								<option value="year">{{ t("emby-browser.sort-year") }}</option>
								<option value="rating">{{ t("emby-browser.sort-rating") }}</option>
							</select>
							<select
								v-if="activeNav !== 'home' && !isSearching"
								v-model="typeFilter"
								class="ms-compact-select"
								:aria-label="t('emby-browser.filter-label')"
								data-cy="media-type-filter"
								@change="reloadLibrary"
							>
								<option value="all">{{ t("emby-browser.filter-all") }}</option>
								<option value="Movie">{{ t("emby-browser.filter-movies") }}</option>
								<option value="Series">
									{{ t("emby-browser.filter-series") }}
								</option>
							</select>
						</div>
					</nav>

					<div
						class="ms-workspace"
						:class="{ 'ms-workspace-with-inspector': Boolean(selected) }"
					>
						<main class="ms-canvas">
							<MediaSeriesView
								v-if="seriesContext"
								:series-name="seriesContext.name"
								:series-item="seriesContext.item"
								:poster-url="
									seriesContext.item ? poster(seriesContext.item) : undefined
								"
								:backdrop-url="
									seriesContext.item ? backdrop(seriesContext.item) : undefined
								"
								:seasons="seasons"
								:selected-season-id="selectedSeasonId"
								:episodes="items"
								:selected-id="selected?.Id"
								:loading-episodes="loading"
								:batch-queueing="batchQueueing"
								:batch-done="batchDone"
								:batch-total="batchTotal"
								:episode-thumb="poster"
								@back="leaveSeries"
								@select-season="selectSeason"
								@select-episode="select"
								@queue-season="queueEpisodesBatch"
							/>

							<template v-else-if="activeNav === 'home' && !isSearching">
								<div
									v-if="loadingHome"
									class="ms-poster-grid"
									data-cy="emby-loading"
								>
									<div v-for="n in 10" :key="n" class="ms-skeleton"></div>
								</div>
								<template v-else>
									<section
										v-if="resumeItems.length > 0"
										class="ms-shelf"
										data-cy="media-shelf-resume"
									>
										<div class="ms-shelf-head">
											<h3>{{ t("emby-browser.shelf-resume") }}</h3>
										</div>
										<div class="ms-resume-grid">
											<button
												v-for="item in resumeItems"
												:key="item.Id"
												type="button"
												class="ms-resume-card"
												:class="{
													'ms-card-selected': selected?.Id === item.Id,
												}"
												:data-cy="`emby-item-${item.Id}`"
												@click="select(item)"
											>
												<div class="ms-resume-thumb-wrap">
													<img
														v-if="backdrop(item) || poster(item)"
														:src="backdrop(item) || poster(item)"
														alt=""
														class="ms-resume-thumb"
														loading="lazy"
													/>
													<div v-else class="ms-poster-empty">
														<UiIcon
															:icon="mdiMovieOpenOutline"
															size="28"
														/>
													</div>
													<div class="ms-resume-play-hover">
														<UiIcon :icon="mdiPlay" size="22" />
													</div>
													<div
														v-if="playedPercent(item) > 0"
														class="ms-progress-track"
													>
														<div
															class="ms-progress-fill"
															:style="{
																width: `${playedPercent(item)}%`,
															}"
														></div>
													</div>
												</div>
												<div class="ms-resume-info">
													<span
														v-if="item.SeriesName"
														class="ms-card-sub"
													>
														{{ item.SeriesName }}
														<template
															v-if="formatEmbyEpisodeCode(item)"
														>
															· {{ formatEmbyEpisodeCode(item) }}
														</template>
													</span>
													<span class="ms-card-title">{{
														item.Name
													}}</span>
												</div>
											</button>
										</div>
									</section>

									<section
										v-if="latestItems.length > 0"
										class="ms-shelf"
										data-cy="media-shelf-latest"
									>
										<div class="ms-shelf-head">
											<h3>{{ t("emby-browser.shelf-latest") }}</h3>
											<UiButton
												v-if="views.length > 0"
												size="small"
												variant="text"
												@click="selectLibraryTab(views[0].Id)"
											>
												{{ t("emby-browser.browse-all") }}
											</UiButton>
										</div>
										<div class="ms-poster-grid" data-cy="emby-grid">
											<button
												v-for="item in latestItems"
												:key="item.Id"
												type="button"
												class="ms-poster-card"
												:class="{
													'ms-card-selected': selected?.Id === item.Id,
												}"
												:aria-pressed="selected?.Id === item.Id"
												:data-cy="`emby-item-${item.Id}`"
												@click="select(item)"
											>
												<div class="ms-poster-frame">
													<img
														v-if="poster(item)"
														:src="poster(item)"
														alt=""
														class="ms-poster-img"
														loading="lazy"
													/>
													<div v-else class="ms-poster-empty">
														<UiIcon
															:icon="mdiMovieOpenOutline"
															size="32"
														/>
													</div>
													<span
														v-if="item.Type === 'Series'"
														class="ms-poster-tag"
													>
														{{ t("emby-browser.series-badge") }}
													</span>
													<span
														v-else-if="
															typeof item.CommunityRating ===
																'number' && item.CommunityRating > 0
														"
														class="ms-poster-rating"
													>
														★ {{ item.CommunityRating.toFixed(1) }}
													</span>
												</div>
												<span class="ms-card-title">{{ item.Name }}</span>
												<span class="ms-card-meta">{{
													itemMeta(item)
												}}</span>
											</button>
										</div>
									</section>

									<div
										v-if="
											resumeItems.length === 0 &&
											latestItems.length === 0 &&
											items.length === 0
										"
										class="ms-empty-state"
										data-cy="emby-empty"
									>
										<UiIcon :icon="mdiMovieOpenOutline" size="34" />
										<p>{{ t("emby-browser.empty") }}</p>
										<UiButton
											variant="tonal"
											size="small"
											data-cy="emby-retry"
											@click="loadHome"
										>
											{{ t("emby-browser.retry-check") }}
										</UiButton>
									</div>
								</template>
							</template>

							<template v-else>
								<div v-if="loading" class="ms-poster-grid" data-cy="emby-loading">
									<div v-for="n in 12" :key="n" class="ms-skeleton"></div>
								</div>
								<div
									v-else-if="items.length === 0"
									class="ms-empty-state"
									data-cy="emby-empty"
								>
									<UiIcon :icon="mdiMovieOpenOutline" size="34" />
									<p>{{ t("emby-browser.empty") }}</p>
									<UiButton
										variant="tonal"
										size="small"
										data-cy="emby-retry"
										@click="reloadLibrary"
									>
										{{ t("emby-browser.retry-check") }}
									</UiButton>
								</div>
								<template v-else>
									<div class="ms-poster-grid" data-cy="emby-grid">
										<button
											v-for="item in items"
											:key="item.Id"
											type="button"
											class="ms-poster-card"
											:class="{
												'ms-card-selected': selected?.Id === item.Id,
											}"
											:aria-pressed="selected?.Id === item.Id"
											:data-cy="`emby-item-${item.Id}`"
											@click="select(item)"
										>
											<div class="ms-poster-frame">
												<img
													v-if="poster(item)"
													:src="poster(item)"
													alt=""
													class="ms-poster-img"
													loading="lazy"
												/>
												<div v-else class="ms-poster-empty">
													<UiIcon :icon="mdiMovieOpenOutline" size="32" />
												</div>
												<span
													v-if="item.Type === 'Series'"
													class="ms-poster-tag"
												>
													{{ t("emby-browser.series-badge") }}
												</span>
												<span
													v-else-if="
														typeof item.CommunityRating === 'number' &&
														item.CommunityRating > 0
													"
													class="ms-poster-rating"
												>
													★ {{ item.CommunityRating.toFixed(1) }}
												</span>
											</div>
											<span v-if="item.SeriesName" class="ms-card-sub">
												{{ item.SeriesName }}
											</span>
											<span class="ms-card-title">{{ item.Name }}</span>
											<span class="ms-card-meta">{{ itemMeta(item) }}</span>
										</button>
									</div>

									<div v-if="items.length < total" class="ms-load-more">
										<UiButton
											variant="tonal"
											:loading="loadingMore"
											@click="loadMore"
										>
											{{ t("emby-browser.load-more") }}
										</UiButton>
									</div>
								</template>
							</template>
						</main>

						<aside v-if="selected" class="ms-inspector-rail">
							<MediaInspectorDrawer
								:item="selected"
								:hero-image="backdrop(selected) || poster(selected)"
								:summary="selectedSummary"
								:preparing="preparing"
								:creating-transcode-session="creatingTranscodeSession"
								:busy="busy"
								:play-now-requested="playNowRequested"
								:has-source="Boolean(selectedSource)"
								:selected-reason="selectedReason"
								:selected-direct-only="selectedDirectOnly"
								:compatibility-warnings="compatibilityWarnings"
								:transcoder-configured="transcoderConfigured"
								:has-raw-direct-url="Boolean(selectedRawDirectUrl)"
								:use-transcoder="useTranscoder"
								:can-use-transcoder="canUseTranscoderForSelection"
								:can-submit="canSubmitSelection"
								:version-items="versionSelectItems"
								:selected-version-id="selectedVersionId"
								:audio-track-items="audioTrackSelectItems"
								:selected-audio-index="selectedAudioIndex"
								:show-subtitle-select="
									selectedSource?.service === 'direct' ||
									canUseTranscoderForSelection
								"
								:subtitle-items="subtitleSelectItems"
								:selected-subtitle-url="selectedSubtitleUrl"
								@close="clearSelection"
								@add="add"
								@update:use-transcoder="useTranscoder = $event"
								@update:selected-version-id="onVersionChange"
								@update:selected-audio-index="selectedAudioIndex = $event"
								@update:selected-subtitle-url="selectedSubtitleUrl = $event"
							/>
						</aside>
					</div>
				</template>
			</div>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiClose,
	mdiHomeVariantOutline,
	mdiMagnify,
	mdiMovieOpenOutline,
	mdiPlay,
	mdiServerNetwork,
	mdiSwapHorizontal,
	mdiSwapVertical,
} from "@mdi/js";
import type { VideoAdd } from "ott-common/models/video.js";
import { API } from "@/common-http";
import { Visibility } from "ott-common/models/types";
import { serverErrorMessage } from "@/util/server-error";
import { useRoomStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import {
	buildEmbyCompatibilityWarnings,
	describeEmbyError,
	embySubtitleSelectItems,
} from "@/util/emby-browser";
import {
	buildEmbyRawDirectUrl,
	clearEmbySession,
	EmbyError,
	embyItemBackdropUrl,
	embyItemImageUrl,
	embyItemToVideoAdd,
	extractEmbyAudioTracks,
	extractEmbySubtitles,
	formatEmbyEpisodeCode,
	formatEmbyRuntime,
	getEmbyPlaybackInfo,
	getEmbyViews,
	getMediaLatestItems,
	getMediaResumeItems,
	getSeriesEpisodes,
	getSeriesSeasons,
	isCurrentBrowserLikelyNonChromium,
	listEmbyItems,
	loadEmbyMemorySession,
	loadEmbyPersistedSession,
	mediaServerKindLabel,
	pickDefaultEmbySubtitle,
	pickPlayableEmbySource,
	saveEmbySession,
	summarizeEmbyItemMedia,
	summarizeEmbyPlaybackMedia,
	type EmbyAudioTrack,
	type EmbyItem,
	type EmbyMediaSource,
	type EmbyMediaSummary,
	type EmbyPlaybackInfo,
	type EmbySubtitleTrack,
	type EmbyView,
	type MediaServerKind,
	type PlayableEmbySource,
} from "@/util/emby";
import {
	createTranscoderSession,
	loadTranscoderConfig,
	normalizeTranscoderUrl,
} from "@/util/transcoder";
import EmbyConnectForm, { type EmbyConnectPayload } from "./EmbyConnectForm.vue";
import EmbyTranscoderSettings from "./EmbyTranscoderSettings.vue";
import MediaInspectorDrawer from "./MediaInspectorDrawer.vue";
import MediaSeriesView from "./MediaSeriesView.vue";

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{
	"update:modelValue": [value: boolean];
	"added": [video: VideoAdd];
}>();

const { t, locale } = useI18n();
const roomStore = useRoomStore();
const roomapi = useRoomApi(useConnection());

const isOpen = computed({
	get: () => props.modelValue,
	set: next => emit("update:modelValue", next),
});

const isPublicUnprotectedRoom = computed(
	() => roomStore.visibility === Visibility.Public && !roomStore.hasPassword,
);

const server = ref("");
const serverName = ref("");
const serverKind = ref<MediaServerKind>("unknown");
const userName = ref("");
const token = ref("");
const userId = ref("");
const connected = ref(false);
const error = ref("");

const views = ref<EmbyView[]>([]);
const activeNav = ref<string>("home");
const search = ref("");
const sortPreset = ref<"latest" | "name" | "year" | "rating">("latest");
const typeFilter = ref<"all" | "Movie" | "Series">("all");

const resumeItems = ref<EmbyItem[]>([]);
const latestItems = ref<EmbyItem[]>([]);
const loadingHome = ref(false);

const items = ref<EmbyItem[]>([]);
const total = ref(0);
const loading = ref(false);
const loadingMore = ref(false);

const seriesContext = ref<{ id: string; name: string; item?: EmbyItem }>();
const seasons = ref<EmbyItem[]>([]);
const selectedSeasonId = ref("");
const batchQueueing = ref(false);
const batchDone = ref(0);
const batchTotal = ref(0);

const selected = ref<EmbyItem>();
const selectedPlayback = ref<EmbyPlaybackInfo>();
const selectedVersionId = ref("");
const selectedSource = ref<PlayableEmbySource>();
const selectedMediaSource = ref<EmbyMediaSource>();
const selectedReason = ref("");
const selectedDirectOnly = ref(false);
const availableSubtitles = ref<EmbySubtitleTrack[]>([]);
const availableAudioTracks = ref<EmbyAudioTrack[]>([]);
const selectedAudioIndex = ref<number | undefined>();
const selectedSubtitleUrl = ref("");
const preparing = ref(false);
const busy = ref(false);
const playNowRequested = ref(false);
const creatingTranscodeSession = ref(false);
const playbackSummary = ref<EmbyMediaSummary>();

const transcoderConfig = ref(loadTranscoderConfig());
const showTranscoderSettings = ref(false);
const useTranscoder = ref(false);

const serverBrandLabel = computed(() => mediaServerKindLabel(serverKind.value));
const isSearching = computed(() => search.value.trim().length > 0);

const transcoderConfigured = computed(() => {
	const raw = transcoderConfig.value.url.trim();
	if (raw === "") {
		return false;
	}
	try {
		return normalizeTranscoderUrl(raw) !== "";
	} catch {
		return false;
	}
});

const selectedRawDirectUrl = computed(() => {
	if (!selected.value || !selectedMediaSource.value || !connected.value) {
		return undefined;
	}
	return buildEmbyRawDirectUrl(
		server.value,
		token.value,
		selected.value,
		selectedMediaSource.value,
	);
});

const canUseTranscoderForSelection = computed(
	() => transcoderConfigured.value && Boolean(selectedRawDirectUrl.value) && useTranscoder.value,
);

const canSubmitSelection = computed(
	() => Boolean(selectedSource.value) || canUseTranscoderForSelection.value,
);

const resultsLabel = computed(() => {
	if (total.value === 0) {
		return "";
	}
	return t("emby-browser.results-count", { shown: items.value.length, total: total.value });
});

const selectedSummary = computed<EmbyMediaSummary | undefined>(() => {
	if (!selected.value) {
		return undefined;
	}
	return playbackSummary.value ?? summarizeEmbyItemMedia(selected.value);
});

const compatibilityWarnings = computed(() =>
	buildEmbyCompatibilityWarnings(selectedSummary.value, isCurrentBrowserLikelyNonChromium(), t),
);

const versionSelectItems = computed(() => {
	const sources = selectedPlayback.value?.MediaSources ?? [];
	return sources
		.filter(
			(s): s is EmbyMediaSource & { Id: string } => typeof s.Id === "string" && s.Id !== "",
		)
		.map((s, idx) => {
			const video = s.MediaStreams?.find(st => st.Type === "Video");
			const res = video?.Height ? `${video.Height}p` : "";
			const base = s.Name?.trim() || `${t("emby-browser.version-fallback")} ${idx + 1}`;
			const extra = [s.Container?.toUpperCase(), res].filter(Boolean).join(" · ");
			return {
				title: extra ? `${base} (${extra})` : base,
				value: s.Id,
			};
		});
});

const subtitleSelectItems = computed(() =>
	embySubtitleSelectItems(availableSubtitles.value, t("emby-browser.subtitle-none")),
);

const audioTrackSelectItems = computed(() =>
	availableAudioTracks.value.map(track => ({ title: track.label, value: track.index })),
);

const defaultAudioIndex = computed(
	() =>
		(availableAudioTracks.value.find(track => track.isDefault) ?? availableAudioTracks.value[0])
			?.index,
);

watch(selectedAudioIndex, value => {
	if (
		value !== undefined &&
		transcoderConfigured.value &&
		selectedRawDirectUrl.value &&
		value !== defaultAudioIndex.value
	) {
		useTranscoder.value = true;
	}
});

watch(useTranscoder, enabled => {
	if (!enabled && defaultAudioIndex.value !== undefined) {
		selectedAudioIndex.value = defaultAudioIndex.value;
	}
});

let listGeneration = 0;
let prepareGeneration = 0;
let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;

watch(search, (next, prev) => {
	if (!connected.value || next === prev) {
		return;
	}
	if (searchDebounceTimer !== undefined) {
		clearTimeout(searchDebounceTimer);
	}
	if (next.trim() === "") {
		if (activeNav.value === "home" && !seriesContext.value) {
			return;
		}
		reloadLibrary();
		return;
	}
	searchDebounceTimer = setTimeout(() => {
		seriesContext.value = undefined;
		reloadLibrary();
	}, 320);
});

function sortParams(): { sortBy: string; sortOrder: "Ascending" | "Descending" } {
	switch (sortPreset.value) {
		case "latest":
			return { sortBy: "DateCreated,SortName", sortOrder: "Descending" };
		case "year":
			return { sortBy: "ProductionYear,SortName", sortOrder: "Descending" };
		case "rating":
			return { sortBy: "CommunityRating,SortName", sortOrder: "Descending" };
		default:
			return { sortBy: "SortName", sortOrder: "Ascending" };
	}
}

function clearSelection(): void {
	prepareGeneration++;
	preparing.value = false;
	selected.value = undefined;
	selectedPlayback.value = undefined;
	selectedVersionId.value = "";
	selectedSource.value = undefined;
	selectedMediaSource.value = undefined;
	selectedReason.value = "";
	selectedDirectOnly.value = false;
	availableSubtitles.value = [];
	availableAudioTracks.value = [];
	selectedAudioIndex.value = undefined;
	selectedSubtitleUrl.value = "";
	useTranscoder.value = false;
	playbackSummary.value = undefined;
}

function resetList(): void {
	listGeneration++;
	items.value = [];
	total.value = 0;
	clearSelection();
}

function poster(item: EmbyItem): string | undefined {
	if (!connected.value) {
		return undefined;
	}
	return embyItemImageUrl(server.value, token.value, item);
}

function backdrop(item: EmbyItem): string | undefined {
	if (!connected.value) {
		return undefined;
	}
	return embyItemBackdropUrl(server.value, token.value, item);
}

function playedPercent(item: EmbyItem): number {
	const pct = item.UserData?.PlayedPercentage;
	if (typeof pct === "number" && Number.isFinite(pct) && pct > 0) {
		return Math.min(100, Math.round(pct));
	}
	return 0;
}

function itemMeta(item: EmbyItem): string {
	const parts: string[] = [];
	const code = formatEmbyEpisodeCode(item);
	if (code !== "") {
		parts.push(code);
	}
	if (typeof item.ProductionYear === "number") {
		parts.push(String(item.ProductionYear));
	}
	const runtime = formatEmbyRuntime(item.RunTimeTicks);
	if (runtime !== "") {
		parts.push(runtime);
	}
	return parts.join(" · ");
}

async function loadHome(): Promise<void> {
	if (!connected.value) {
		return;
	}
	const gen = ++listGeneration;
	loadingHome.value = true;
	error.value = "";
	try {
		const [resume, latest] = await Promise.all([
			getMediaResumeItems(server.value, token.value, userId.value, 12),
			getMediaLatestItems(server.value, token.value, userId.value, { limit: 24 }),
		]);
		if (gen !== listGeneration) {
			return;
		}
		resumeItems.value = resume;
		latestItems.value = latest;
		// If server doesn't expose /Resume or /Latest (e.g. minimal server or mock), fall back
		// seamlessly to the first library view so the user never lands on a blank page.
		if (resume.length === 0 && latest.length === 0 && views.value.length > 0) {
			activeNav.value = views.value[0].Id;
			syncSessionCache();
			await loadLibrary(false);
		} else {
			syncSessionCache();
		}
	} catch (value) {
		if (gen === listGeneration) {
			if (value instanceof EmbyError && value.kind === "unauthorized") {
				disconnect();
				error.value = describeEmbyError(value, t);
				return;
			}
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (gen === listGeneration) {
			loadingHome.value = false;
		}
	}
}

async function loadLibrary(append: boolean): Promise<void> {
	if (!connected.value) {
		return;
	}
	const gen = ++listGeneration;
	if (append) {
		loadingMore.value = true;
	} else {
		loading.value = true;
	}
	error.value = "";
	try {
		const trimmedSearch = search.value.trim();
		const { sortBy, sortOrder } = sortParams();
		const parentId =
			trimmedSearch === "" && activeNav.value !== "home" ? activeNav.value : undefined;
		const itemTypes =
			trimmedSearch !== ""
				? "Movie,Series,Episode"
				: typeFilter.value === "all"
					? "Movie,Series"
					: typeFilter.value;
		const result = await listEmbyItems(server.value, token.value, userId.value, {
			parentId,
			search: trimmedSearch,
			startIndex: append ? items.value.length : 0,
			itemTypes,
			sortBy,
			sortOrder,
		});
		if (gen !== listGeneration) {
			return;
		}
		items.value = append ? [...items.value, ...result.items] : result.items;
		total.value = result.total;
		syncSessionCache();
	} catch (value) {
		if (gen === listGeneration) {
			if (value instanceof EmbyError && value.kind === "unauthorized") {
				disconnect();
				error.value = describeEmbyError(value, t);
				return;
			}
			console.error("Media item request failed:", value);
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (gen === listGeneration) {
			loading.value = false;
			loadingMore.value = false;
		}
	}
}

function reloadLibrary(): void {
	resetList();
	void loadLibrary(false);
}

function runImmediateSearch(): void {
	if (searchDebounceTimer !== undefined) {
		clearTimeout(searchDebounceTimer);
	}
	seriesContext.value = undefined;
	reloadLibrary();
}

function clearSearch(): void {
	if (searchDebounceTimer !== undefined) {
		clearTimeout(searchDebounceTimer);
	}
	search.value = "";
	if (activeNav.value === "home" && !seriesContext.value) {
		void loadHome();
	} else {
		reloadLibrary();
	}
}

function selectHomeTab(): void {
	search.value = "";
	seriesContext.value = undefined;
	activeNav.value = "home";
	clearSelection();
	syncSessionCache();
	void loadHome();
}

function selectLibraryTab(viewId: string): void {
	search.value = "";
	seriesContext.value = undefined;
	activeNav.value = viewId;
	syncSessionCache();
	reloadLibrary();
}

function loadMore(): void {
	void loadLibrary(true);
}

async function openSeries(item: EmbyItem): Promise<void> {
	seriesContext.value = { id: item.Id, name: item.Name, item };
	seasons.value = [];
	selectedSeasonId.value = "";
	resetList();
	const gen = ++listGeneration;
	loading.value = true;
	error.value = "";
	try {
		const loadedSeasons = await getSeriesSeasons(
			server.value,
			token.value,
			userId.value,
			item.Id,
		);
		if (gen !== listGeneration) {
			return;
		}
		seasons.value = loadedSeasons;
		const firstSeasonId = loadedSeasons[0]?.Id ?? "";
		selectedSeasonId.value = firstSeasonId;
		const episodes = await getSeriesEpisodes(
			server.value,
			token.value,
			userId.value,
			item.Id,
			firstSeasonId || undefined,
		);
		if (gen !== listGeneration) {
			return;
		}
		items.value = episodes;
		total.value = episodes.length;
		syncSessionCache();
	} catch (value) {
		if (gen === listGeneration) {
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (gen === listGeneration) {
			loading.value = false;
		}
	}
}

async function selectSeason(seasonId: string): Promise<void> {
	if (!seriesContext.value || selectedSeasonId.value === seasonId) {
		return;
	}
	selectedSeasonId.value = seasonId;
	resetList();
	const gen = ++listGeneration;
	loading.value = true;
	error.value = "";
	try {
		const episodes = await getSeriesEpisodes(
			server.value,
			token.value,
			userId.value,
			seriesContext.value.id,
			seasonId,
		);
		if (gen !== listGeneration) {
			return;
		}
		items.value = episodes;
		total.value = episodes.length;
	} catch (value) {
		if (gen === listGeneration) {
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (gen === listGeneration) {
			loading.value = false;
		}
	}
}

function leaveSeries(): void {
	seriesContext.value = undefined;
	seasons.value = [];
	selectedSeasonId.value = "";
	clearSelection();
	if (activeNav.value === "home" && !isSearching.value) {
		void loadHome();
	} else {
		reloadLibrary();
	}
}

function applyPlaybackSelection(
	item: EmbyItem,
	playback: EmbyPlaybackInfo,
	versionId?: string,
): void {
	const result = pickPlayableEmbySource(server.value, playback, item, {
		token: token.value,
		preferredMediaSourceId: versionId || undefined,
	});
	playbackSummary.value = summarizeEmbyPlaybackMedia(item, playback, result);
	const mediaSource =
		result.source?.source ??
		(versionId ? playback.MediaSources?.find(s => s.Id === versionId) : undefined) ??
		playback.MediaSources?.[0] ??
		item.MediaSources?.[0];
	selectedMediaSource.value = mediaSource;
	selectedVersionId.value = mediaSource?.Id ?? "";
	if (mediaSource) {
		const tracks = extractEmbySubtitles(server.value, token.value, item, mediaSource);
		availableSubtitles.value = tracks;
		selectedSubtitleUrl.value =
			pickDefaultEmbySubtitle(tracks, String(locale.value))?.url ?? "";
		const audioTracks = extractEmbyAudioTracks(mediaSource);
		availableAudioTracks.value = audioTracks;
		selectedAudioIndex.value = (audioTracks.find(track => track.isDefault) ?? audioTracks[0])
			?.index;
	} else {
		availableSubtitles.value = [];
		selectedSubtitleUrl.value = "";
		availableAudioTracks.value = [];
		selectedAudioIndex.value = undefined;
	}
	if (result.source) {
		selectedSource.value = result.source;
		selectedReason.value = "";
		selectedDirectOnly.value = false;
		useTranscoder.value =
			transcoderConfigured.value && result.source.limitedCompatibility === true;
	} else {
		selectedSource.value = undefined;
		selectedReason.value = result.reason ?? "unknown";
		selectedDirectOnly.value = result.directOnly === true;
		useTranscoder.value = transcoderConfigured.value && Boolean(mediaSource);
	}
}

function onVersionChange(nextVersionId: string): void {
	if (!selected.value || !selectedPlayback.value) {
		return;
	}
	selectedVersionId.value = nextVersionId;
	applyPlaybackSelection(selected.value, selectedPlayback.value, nextVersionId);
}

async function select(item: EmbyItem): Promise<void> {
	if (item.Type === "Series") {
		await openSeries(item);
		return;
	}
	if (selected.value?.Id === item.Id) {
		return;
	}
	selected.value = item;
	selectedPlayback.value = undefined;
	selectedVersionId.value = "";
	selectedSource.value = undefined;
	selectedMediaSource.value = undefined;
	selectedReason.value = "";
	selectedDirectOnly.value = false;
	availableSubtitles.value = [];
	availableAudioTracks.value = [];
	selectedAudioIndex.value = undefined;
	selectedSubtitleUrl.value = "";
	useTranscoder.value = false;
	playbackSummary.value = undefined;
	preparing.value = true;
	const gen = ++prepareGeneration;
	try {
		const playback = await getEmbyPlaybackInfo(
			server.value,
			token.value,
			userId.value,
			item.Id,
		);
		if (gen !== prepareGeneration) {
			return;
		}
		selectedPlayback.value = playback;
		applyPlaybackSelection(item, playback);
	} catch (value) {
		if (gen === prepareGeneration) {
			console.error("Playback info failed:", value);
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (gen === prepareGeneration) {
			preparing.value = false;
		}
	}
}

async function buildVideoForItem(
	item: EmbyItem,
	options: {
		source?: PlayableEmbySource;
		mediaSource?: EmbyMediaSource;
		useGateway: boolean;
		subtitleUrl?: string;
		audioIndex?: number;
		audioTracks?: EmbyAudioTrack[];
	},
): Promise<VideoAdd | undefined> {
	const rawDirectUrl = options.mediaSource
		? buildEmbyRawDirectUrl(server.value, token.value, item, options.mediaSource)
		: undefined;
	if (options.useGateway && rawDirectUrl) {
		const mediaSource = options.mediaSource;
		const ticks = mediaSource?.RunTimeTicks ?? item.RunTimeTicks;
		const durationSeconds =
			typeof ticks === "number" && Number.isFinite(ticks) && ticks > 0
				? ticks / 10_000_000
				: undefined;
		const videoStream = mediaSource?.MediaStreams?.find(s => s.Type === "Video");
		const tracks = options.audioTracks ?? [];
		const selectedAudio =
			tracks.find(track => track.index === options.audioIndex) ??
			tracks.find(track => track.isDefault) ??
			tracks[0];
		const session = await createTranscoderSession(
			transcoderConfig.value.url,
			transcoderConfig.value.token,
			{
				sourceUrl: rawDirectUrl,
				durationSeconds,
				videoCodec: videoStream?.Codec,
				audioCodec: selectedAudio?.codec,
				audioStreamIndex: selectedAudio?.index,
				mode: transcoderConfig.value.mode,
				subtitleUrl: options.subtitleUrl || undefined,
			},
		);
		const width =
			typeof videoStream?.Width === "number" && videoStream.Width > 0
				? videoStream.Width
				: undefined;
		const height =
			typeof videoStream?.Height === "number" && videoStream.Height > 0
				? videoStream.Height
				: undefined;
		const finalSubtitle = session.subtitleUrl || undefined;
		const code = item.Type === "Episode" ? formatEmbyEpisodeCode(item) : "";
		const title = code
			? [item.SeriesName, item.Name?.includes(code) ? "" : code, item.Name]
					.filter(Boolean)
					.join(" ")
			: item.Name;
		return {
			service: "hls",
			id: session.hlsUrl,
			...(finalSubtitle ? { subtitleUrl: finalSubtitle } : {}),
			metadata: {
				title: title || serverBrandLabel.value,
				description: `${serverBrandLabel.value} · ${serverName.value}`,
				mime: "application/x-mpegURL",
				length:
					session.duration > 0
						? Math.ceil(session.duration)
						: durationSeconds
							? Math.ceil(durationSeconds)
							: undefined,
				width,
				height,
				cors: true,
			},
		};
	}
	if (!options.source) {
		return undefined;
	}
	return embyItemToVideoAdd({
		server: server.value,
		serverName: serverName.value,
		serverKind: serverKind.value,
		token: token.value,
		item,
		source: options.source,
		subtitleUrl: options.subtitleUrl || undefined,
	});
}

async function add(playNow: boolean): Promise<void> {
	const item = selected.value;
	const source = selectedSource.value;
	const useGateway = canUseTranscoderForSelection.value;
	const rawDirectUrl = selectedRawDirectUrl.value;
	if (!item || (!source && (!useGateway || !rawDirectUrl)) || busy.value) {
		return;
	}
	busy.value = true;
	playNowRequested.value = playNow;
	error.value = "";
	try {
		if (useGateway && rawDirectUrl) {
			creatingTranscodeSession.value = true;
		}
		const video = await buildVideoForItem(item, {
			source,
			mediaSource: selectedMediaSource.value,
			useGateway,
			subtitleUrl: selectedSubtitleUrl.value || undefined,
			audioIndex: selectedAudioIndex.value,
			audioTracks: availableAudioTracks.value,
		});
		if (!video) {
			return;
		}
		if (playNow) {
			roomapi.playNow(video);
		} else {
			await API.post(`/room/${roomStore.name}/queue`, video);
		}
		toast.add({
			style: ToastStyle.Success,
			content: t(playNow ? "emby-browser.play-requested" : "emby-browser.added"),
			duration: 3000,
		});
		emit("added", video);
		clearSelection();
	} catch (value) {
		console.error("Could not add media item:", value);
		const responseError = (
			value as { response?: { data?: { error?: { name?: unknown; message?: unknown } } } }
		).response?.data?.error;
		error.value =
			responseError !== undefined
				? serverErrorMessage(responseError)
				: describeEmbyError(value, t);
	} finally {
		busy.value = false;
		playNowRequested.value = false;
		creatingTranscodeSession.value = false;
	}
}

async function queueEpisodesBatch(episodes: EmbyItem[]): Promise<void> {
	if (batchQueueing.value || episodes.length === 0) {
		return;
	}
	const capped = episodes.slice(0, 20);
	batchQueueing.value = true;
	batchDone.value = 0;
	batchTotal.value = capped.length;
	error.value = "";
	let addedCount = 0;
	try {
		for (const ep of capped) {
			const playback = await getEmbyPlaybackInfo(
				server.value,
				token.value,
				userId.value,
				ep.Id,
			);
			const result = pickPlayableEmbySource(server.value, playback, ep, {
				token: token.value,
			});
			const mediaSource =
				result.source?.source ?? playback.MediaSources?.[0] ?? ep.MediaSources?.[0];
			const subs = mediaSource
				? extractEmbySubtitles(server.value, token.value, ep, mediaSource)
				: [];
			const defaultSub = pickDefaultEmbySubtitle(subs, String(locale.value))?.url;
			const audioTracks = extractEmbyAudioTracks(mediaSource);
			const shouldGateway =
				transcoderConfigured.value &&
				Boolean(mediaSource) &&
				(!result.source || result.source.limitedCompatibility === true);
			const video = await buildVideoForItem(ep, {
				source: result.source,
				mediaSource,
				useGateway: shouldGateway,
				subtitleUrl: defaultSub,
				audioTracks,
			});
			if (video) {
				await API.post(`/room/${roomStore.name}/queue`, video);
				emit("added", video);
				addedCount++;
			}
			batchDone.value++;
		}
		if (addedCount > 0) {
			toast.add({
				style: ToastStyle.Success,
				content: t("emby-browser.queue-season-done", { count: addedCount }),
				duration: 3500,
			});
		}
	} catch (value) {
		error.value = describeEmbyError(value, t);
	} finally {
		batchQueueing.value = false;
	}
}

function syncSessionCache(): void {
	if (!connected.value || !server.value || !token.value || !userId.value) {
		return;
	}
	saveEmbySession({
		server: server.value,
		serverName: serverName.value,
		serverKind: serverKind.value,
		userName: userName.value,
		token: token.value,
		userId: userId.value,
		selectedView: activeNav.value,
		views: views.value,
		items: items.value,
		resumeItems: resumeItems.value,
		latestItems: latestItems.value,
		total: total.value,
		search: search.value,
		seriesContext: seriesContext.value,
	});
}

let restoringSession = false;

async function restoreSessionIfAvailable(): Promise<void> {
	if (connected.value || restoringSession) {
		return;
	}
	const memory = loadEmbyMemorySession();
	if (memory) {
		server.value = memory.server;
		serverName.value = memory.serverName;
		serverKind.value = memory.serverKind ?? "unknown";
		userName.value = memory.userName;
		token.value = memory.token;
		userId.value = memory.userId;
		views.value = [...memory.views];
		activeNav.value = memory.selectedView || "home";
		items.value = [...memory.items];
		resumeItems.value = [...(memory.resumeItems ?? [])];
		latestItems.value = [...(memory.latestItems ?? [])];
		total.value = memory.total;
		search.value = memory.search;
		seriesContext.value = memory.seriesContext ? { ...memory.seriesContext } : undefined;
		connected.value = true;
		if (
			activeNav.value === "home" &&
			!seriesContext.value &&
			resumeItems.value.length === 0 &&
			latestItems.value.length === 0
		) {
			await loadHome();
		} else if (
			activeNav.value !== "home" &&
			items.value.length === 0 &&
			views.value.length > 0
		) {
			await loadLibrary(false);
		}
		return;
	}
	const persisted = loadEmbyPersistedSession();
	if (!persisted) {
		return;
	}
	restoringSession = true;
	loading.value = true;
	error.value = "";
	try {
		const loadedViews = await getEmbyViews(persisted.server, persisted.token, persisted.userId);
		server.value = persisted.server;
		serverName.value = persisted.serverName;
		serverKind.value = persisted.serverKind ?? "unknown";
		userName.value = persisted.userName;
		token.value = persisted.token;
		userId.value = persisted.userId;
		views.value = loadedViews;
		activeNav.value =
			persisted.selectedView === "home" ||
			loadedViews.some(v => v.Id === persisted.selectedView)
				? persisted.selectedView
				: "home";
		connected.value = true;
		resetList();
		syncSessionCache();
		if (activeNav.value === "home") {
			await loadHome();
		} else {
			await loadLibrary(false);
		}
	} catch (value) {
		if (value instanceof EmbyError && value.kind === "unauthorized") {
			clearEmbySession();
		} else {
			console.warn("Could not restore saved media server session:", value);
		}
	} finally {
		restoringSession = false;
		loading.value = false;
	}
}

async function onConnected(payload: EmbyConnectPayload): Promise<void> {
	error.value = "";
	server.value = payload.server;
	serverName.value = payload.serverName;
	serverKind.value = payload.serverKind;
	userName.value = payload.userName;
	token.value = payload.token;
	userId.value = payload.userId;
	views.value = payload.views;
	activeNav.value = "home";
	connected.value = true;
	resetList();
	syncSessionCache();
	await loadHome();
}

function disconnect(): void {
	clearEmbySession();
	connected.value = false;
	token.value = "";
	userId.value = "";
	userName.value = "";
	serverName.value = "";
	serverKind.value = "unknown";
	views.value = [];
	activeNav.value = "home";
	resumeItems.value = [];
	latestItems.value = [];
	search.value = "";
	seriesContext.value = undefined;
	seasons.value = [];
	selectedSeasonId.value = "";
	showTranscoderSettings.value = false;
	resetList();
}

onMounted(() => {
	void restoreSessionIfAvailable();
});

onBeforeUnmount(() => {
	if (searchDebounceTimer !== undefined) {
		clearTimeout(searchDebounceTimer);
	}
});

watch(
	() => props.modelValue,
	open => {
		if (!open) {
			return;
		}
		error.value = "";
		if (!connected.value) {
			void restoreSessionIfAvailable();
		}
	},
);
</script>

<style scoped>
.ms-dialog-card {
	display: flex;
	flex-direction: column;
	height: min(86vh, 840px);
	max-height: 92vh;
	min-height: 0;
	overflow: hidden;
}

.ms-header {
	flex-shrink: 0;
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 12px 16px 12px 20px;
}

.ms-header-left {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
}

.ms-header-icon {
	color: rgb(var(--v-theme-primary));
	flex-shrink: 0;
}

.ms-header-title {
	font-size: 1.05rem;
	font-weight: 650;
	white-space: nowrap;
}

.ms-server-chip {
	display: inline-flex;
	align-items: center;
	gap: 7px;
	max-width: 300px;
	padding: 4px 11px;
	border-radius: 999px;
	border: 1px solid rgba(var(--v-border-color), 0.28);
	background: rgba(var(--v-theme-on-surface), 0.04);
	color: inherit;
	font-size: 0.8rem;
	cursor: pointer;
	transition:
		background-color 140ms ease,
		border-color 140ms ease;
}

.ms-server-chip:hover {
	background: rgba(var(--v-theme-primary), 0.1);
	border-color: rgba(var(--v-theme-primary), 0.4);
}

.ms-server-dot {
	width: 7px;
	height: 7px;
	border-radius: 50%;
	flex-shrink: 0;
	background: rgb(var(--v-theme-primary));
}

.ms-dot-jellyfin {
	background: #aa5cc3;
}

.ms-dot-emby {
	background: #52b54b;
}

.ms-dot-airtrove {
	background: #f38020;
}

.ms-server-chip-text {
	font-weight: 600;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-server-chip-user {
	color: rgba(var(--v-theme-on-surface), 0.6);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-header-search {
	flex: 1 1 240px;
	max-width: 360px;
	margin-left: auto;
}

.ms-header-actions {
	display: flex;
	align-items: center;
	gap: 4px;
	margin-left: auto;
	flex-shrink: 0;
}

.ms-header-search + .ms-header-actions {
	margin-left: 0;
}

.ms-transcoder-dot {
	display: inline-block;
	width: 6px;
	height: 6px;
	margin-left: 6px;
	border-radius: 50%;
	background: rgb(var(--v-theme-success));
}

.ms-body {
	flex: 1 1 auto;
	min-height: 0;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	padding: 14px 20px 18px;
}

.ms-top-alert {
	flex-shrink: 0;
	margin-bottom: 12px;
}

.ms-connect-scroll {
	flex: 1 1 auto;
	overflow-y: auto;
	padding-bottom: 12px;
}

.ms-transcoder-drawer {
	flex-shrink: 0;
	margin-bottom: 4px;
}

/* ---------- nav strip ---------- */

.ms-nav-strip {
	flex-shrink: 0;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-bottom: 14px;
	flex-wrap: wrap;
}

.ms-nav-pills {
	display: flex;
	align-items: center;
	gap: 6px;
	overflow-x: auto;
	scrollbar-width: none;
	max-width: 100%;
}

.ms-nav-pill {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 6px 13px;
	border-radius: 999px;
	border: 1px solid transparent;
	background: rgba(var(--v-theme-on-surface), 0.045);
	color: rgba(var(--v-theme-on-surface), 0.78);
	font-size: 0.84rem;
	font-weight: 500;
	white-space: nowrap;
	cursor: pointer;
	transition:
		background-color 140ms ease,
		color 140ms ease,
		border-color 140ms ease;
}

.ms-nav-pill:hover {
	background: rgba(var(--v-theme-primary), 0.12);
	color: rgb(var(--v-theme-on-surface));
}

.ms-nav-pill-active {
	background: rgb(var(--v-theme-primary));
	color: rgb(var(--v-theme-on-primary));
	font-weight: 600;
}

.ms-nav-controls {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-left: auto;
}

.ms-results-count {
	font-size: 0.78rem;
	font-family: var(--font-mono, monospace);
	color: rgba(var(--v-theme-on-surface), 0.56);
}

.ms-compact-select {
	height: 30px;
	padding: 0 10px;
	border-radius: 8px;
	border: 1px solid rgba(var(--v-border-color), 0.3);
	background: rgba(var(--v-theme-on-surface), 0.04);
	color: rgb(var(--v-theme-on-surface));
	font-size: 0.8rem;
	cursor: pointer;
}

.ms-compact-select option {
	background: rgb(var(--v-theme-surface));
	color: rgb(var(--v-theme-on-surface));
}

/* ---------- workspace ---------- */

.ms-workspace {
	flex: 1 1 auto;
	min-height: 0;
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: 18px;
}

.ms-workspace-with-inspector {
	grid-template-columns: minmax(0, 1fr) 360px;
}

.ms-canvas {
	min-width: 0;
	min-height: 0;
	overflow-y: auto;
	overscroll-behavior: contain;
	padding-right: 4px;
}

.ms-inspector-rail {
	min-width: 0;
	min-height: 0;
	height: 100%;
}

/* ---------- shelves ---------- */

.ms-shelf {
	margin-bottom: 22px;
}

.ms-shelf-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin-bottom: 10px;
}

.ms-shelf-head h3 {
	margin: 0;
	font-size: 0.96rem;
	font-weight: 650;
	letter-spacing: 0.01em;
}

.ms-resume-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(216px, 1fr));
	gap: 12px;
}

.ms-resume-card {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 0;
	border: 1px solid transparent;
	border-radius: 10px;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
	transition: transform 150ms ease;
}

.ms-resume-card:hover {
	transform: translateY(-2px);
}

.ms-resume-thumb-wrap {
	position: relative;
	aspect-ratio: 16 / 9;
	border-radius: 10px;
	overflow: hidden;
	background: rgba(var(--v-theme-on-surface), 0.08);
	border: 2px solid transparent;
}

.ms-card-selected .ms-resume-thumb-wrap,
.ms-card-selected .ms-poster-frame {
	border-color: rgb(var(--v-theme-primary));
	box-shadow: 0 0 0 3px rgba(var(--v-theme-primary), 0.22);
}

.ms-resume-thumb {
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.ms-resume-play-hover {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	background: rgba(0, 0, 0, 0.32);
	color: #fff;
	opacity: 0;
	transition: opacity 150ms ease;
}

.ms-resume-card:hover .ms-resume-play-hover {
	opacity: 1;
}

.ms-progress-track {
	position: absolute;
	left: 0;
	right: 0;
	bottom: 0;
	height: 3px;
	background: rgba(255, 255, 255, 0.28);
}

.ms-progress-fill {
	height: 100%;
	background: rgb(var(--v-theme-primary));
}

.ms-resume-info {
	display: flex;
	flex-direction: column;
	gap: 2px;
	padding-inline: 2px;
}

/* ---------- poster grid ---------- */

.ms-poster-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(146px, 1fr));
	gap: 16px 14px;
}

.ms-poster-card {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 0;
	border: 0;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
	transition: transform 160ms var(--ease-cinema, ease);
}

.ms-poster-card:hover {
	transform: translateY(-3px);
}

.ms-poster-card:focus-visible .ms-poster-frame {
	outline: 2px solid rgb(var(--v-theme-primary));
	outline-offset: 2px;
}

.ms-poster-frame {
	position: relative;
	aspect-ratio: 2 / 3;
	border-radius: 10px;
	overflow: hidden;
	background: rgba(var(--v-theme-on-surface), 0.07);
	border: 2px solid transparent;
	box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
	transition:
		border-color 140ms ease,
		box-shadow 140ms ease;
}

.ms-poster-img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.ms-poster-empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	color: rgba(var(--v-theme-on-surface), 0.35);
}

.ms-poster-tag,
.ms-poster-rating {
	position: absolute;
	top: 7px;
	right: 7px;
	padding: 2px 7px;
	border-radius: 6px;
	background: rgba(10, 13, 18, 0.78);
	backdrop-filter: blur(6px);
	font-size: 0.7rem;
	font-weight: 650;
	color: #fff;
}

.ms-poster-rating {
	color: #f5c451;
	font-family: var(--font-mono, monospace);
}

.ms-card-sub {
	font-size: 0.75rem;
	color: rgba(var(--v-theme-on-surface), 0.58);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-card-title {
	font-size: 0.88rem;
	font-weight: 600;
	line-height: 1.32;
	overflow: hidden;
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
}

.ms-card-meta {
	font-size: 0.76rem;
	color: rgba(var(--v-theme-on-surface), 0.56);
	font-family: var(--font-mono, monospace);
}

.ms-skeleton {
	aspect-ratio: 2 / 3;
	border-radius: 10px;
	background: rgba(var(--v-theme-on-surface), 0.06);
	animation: ms-pulse 1.5s ease-in-out infinite;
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

.ms-empty-state {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 10px;
	min-height: 220px;
	color: rgba(var(--v-theme-on-surface), 0.62);
	text-align: center;
}

.ms-load-more {
	display: flex;
	justify-content: center;
	padding: 18px 0 6px;
}

@media (max-width: 960px) {
	.ms-dialog-card {
		height: 92vh;
	}

	.ms-header {
		flex-wrap: wrap;
		gap: 8px;
		padding: 10px 14px;
	}

	.ms-header-search {
		order: 3;
		flex: 1 0 100%;
		max-width: none;
		margin-left: 0;
	}

	.ms-workspace-with-inspector {
		grid-template-columns: minmax(0, 1fr);
		position: relative;
	}

	.ms-inspector-rail {
		position: absolute;
		inset: auto 0 0 0;
		height: min(68%, 480px);
		z-index: 4;
		box-shadow: 0 -10px 32px rgba(0, 0, 0, 0.45);
	}
}

@media (max-width: 600px) {
	.ms-hide-xs {
		display: none;
	}

	.ms-poster-grid {
		grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
		gap: 12px 10px;
	}
}
</style>
