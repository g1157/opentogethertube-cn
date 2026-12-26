<template>
	<UiDialog v-model="isOpen" max-width="1200" scrollable>
		<UiCard class="emby-card" data-cy="emby-dialog">
			<UiCardTitle class="emby-header">
				<UiIcon :icon="mdiServerNetwork" class="emby-header-icon" />
				<span class="emby-title">{{ t("emby-browser.title") }}</span>
				<UiChip
					v-if="connected"
					size="small"
					variant="tonal"
					class="emby-header-chip"
					data-cy="emby-account-chip"
				>
					{{ userName }} · {{ serverName }}
				</UiChip>
				<UiSpacer />
				<UiButton
					icon
					variant="text"
					:aria-label="t('emby-browser.close')"
					data-cy="emby-close"
					@click="isOpen = false"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</UiCardTitle>
			<UiDivider />

			<UiCardText class="emby-body">
				<UiAlert
					v-if="isPublicUnprotectedRoom"
					type="warning"
					variant="tonal"
					density="compact"
					class="mb-4"
					data-cy="emby-public-room-warning"
				>
					{{ t("emby-browser.public-room-warning") }}
				</UiAlert>

				<UiAlert
					v-if="error"
					type="error"
					variant="tonal"
					closable
					class="mb-4"
					data-cy="emby-error"
					@click:close="error = ''"
				>
					{{ error }}
				</UiAlert>

				<EmbyConnectForm
					v-if="!connected"
					@started="error = ''"
					@connected="onConnected"
					@failed="error = $event"
				/>

				<template v-else>
					<div class="emby-toolbar">
						<UiSelect
							v-model="selectedView"
							:items="views"
							item-title="Name"
							item-value="Id"
							:label="t('emby-browser.library')"
							density="comfortable"
							variant="outlined"
							hide-details
							:disabled="views.length === 0"
							data-cy="emby-library"
							@update:model-value="onViewChange"
						/>
						<UiInput
							v-model="search"
							:label="t('emby-browser.search')"
							:placeholder="t('emby-browser.search-placeholder')"
							density="comfortable"
							variant="outlined"
							hide-details
							clearable
							data-cy="emby-search"
							@click:clear="clearSearch"
							@keydown.enter.prevent="reload"
						>
							<template #prepend-inner>
								<UiIcon :icon="mdiMagnify" size="20" />
							</template>
						</UiInput>
					</div>

					<div class="emby-toolbar-meta">
						<span class="emby-count" data-cy="emby-results-count">
							{{ resultsLabel }}
						</span>
						<UiSpacer />
						<UiButton
							v-if="Boolean(search)"
							size="small"
							variant="text"
							data-cy="emby-clear-search"
							@click="clearSearch"
						>
							{{ t("emby-browser.clear-search") }}
						</UiButton>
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
							{{ t("emby-browser.transcoder-toggle") }}
							<span v-if="transcoderConfigured" class="emby-transcoder-dot"></span>
						</UiButton>
						<UiButton
							size="small"
							variant="text"
							:prepend-icon="mdiAccountCircle"
							data-cy="emby-disconnect"
							@click="disconnect"
						>
							{{ t("emby-browser.disconnect") }}
						</UiButton>
					</div>

					<EmbyTranscoderSettings
						v-if="showTranscoderSettings"
						:configured="transcoderConfigured"
						:initial="transcoderConfig"
						@update:config="transcoderConfig = $event"
					/>

					<div class="emby-layout">
						<div class="emby-main">
							<div
								v-if="seriesContext"
								class="emby-series-bar"
								data-cy="emby-series-bar"
							>
								<UiButton
									size="small"
									variant="tonal"
									:prepend-icon="mdiArrowLeft"
									data-cy="emby-series-back"
									@click="leaveSeries"
								>
									{{ t("emby-browser.back-to-library") }}
								</UiButton>
								<span class="emby-series-name">{{ seriesContext.name }}</span>
							</div>

							<div
								v-if="loading"
								class="emby-grid emby-grid-skeleton"
								data-cy="emby-loading"
							>
								<div v-for="n in 8" :key="n" class="emby-skeleton"></div>
							</div>
							<div
								v-else-if="items.length === 0"
								class="emby-status"
								data-cy="emby-empty"
							>
								<UiIcon :icon="mdiMovieOpenOutline" size="28" />
								<p>{{ t("emby-browser.empty") }}</p>
								<UiButton
									variant="tonal"
									size="small"
									data-cy="emby-retry"
									@click="reload"
								>
									{{ t("emby-browser.retry-check") }}
								</UiButton>
							</div>
							<div v-else class="emby-grid" data-cy="emby-grid">
								<button
									v-for="item in items"
									:key="item.Id"
									type="button"
									class="emby-tile"
									:class="[
										tileStatusClass(item),
										{ 'emby-tile-selected': selected?.Id === item.Id },
									]"
									:aria-pressed="selected?.Id === item.Id"
									:data-cy="`emby-item-${item.Id}`"
									@click="select(item)"
								>
									<div class="emby-poster-wrap">
										<UiImg
											v-if="poster(item)"
											:src="poster(item)"
											cover
											class="emby-poster"
										/>
										<div v-else class="emby-poster-empty">
											<UiIcon :icon="mdiMovieOpenOutline" size="32" />
										</div>
										<UiChip
											v-if="badgeLabel(item) !== ''"
											size="small"
											:color="badgeColor(item)"
											class="emby-tile-badge"
											:class="{
												'emby-badge-unknown':
													summaryFor(item)?.status === 'unknown',
											}"
											variant="flat"
										>
											{{ badgeLabel(item) }}
										</UiChip>
									</div>
									<span v-if="item.SeriesName" class="emby-series">{{
										item.SeriesName
									}}</span>
									<span class="emby-name">{{ item.Name }}</span>
									<span class="emby-meta">{{ itemMeta(item) }}</span>
									<span v-if="summaryFor(item)" class="emby-specs">
										{{ specsFor(item) }}
									</span>
									<span v-else-if="item.Type === 'Series'" class="emby-specs">
										{{ t("emby-browser.open-series") }}
									</span>
								</button>
							</div>

							<div v-if="items.length > 0 && items.length < total" class="emby-more">
								<UiButton variant="tonal" :loading="loadingMore" @click="loadMore">
									{{ t("emby-browser.load-more") }}
								</UiButton>
							</div>
						</div>

						<aside
							class="emby-side"
							:class="{ 'emby-side-pinned': selected !== undefined }"
						>
							<section v-if="selected" class="emby-panel" data-cy="emby-selected">
								<div class="emby-panel-head">
									<span class="emby-section-label">
										{{ t("emby-browser.selected-section") }}
									</span>
									<UiChip
										v-if="selectedSummary"
										size="small"
										:color="statusColor(selectedSummary.status)"
										:class="{
											'emby-chip-unknown':
												selectedSummary.status === 'unknown' ||
												selectedSummary.status === 'direct-unverified',
										}"
										variant="tonal"
										:prepend-icon="statusIcon(selectedSummary.status)"
									>
										{{ statusLabel(selectedSummary.status) }}
									</UiChip>
									<UiChip
										v-if="selectedSummary?.estimated"
										size="small"
										variant="text"
										class="emby-estimated"
									>
										{{ t("emby-browser.playability-estimated") }}
									</UiChip>
								</div>

								<div class="emby-panel-body">
									<div class="emby-panel-info">
										<span v-if="selected.SeriesName" class="emby-series">
											{{ selected.SeriesName }}
										</span>
										<strong class="emby-panel-title">{{
											selected.Name
										}}</strong>
										<span class="emby-meta">{{ itemMeta(selected) }}</span>
										<span v-if="selectedSummary" class="emby-specs">
											<span class="emby-specs-label">
												{{ t("emby-browser.source-specs") }}
											</span>
											{{ specsForSelection }}
										</span>
										<span
											v-if="preparing || creatingTranscodeSession"
											class="emby-status-inline"
										>
											<UiSpinner indeterminate size="14" width="2" />
											{{
												creatingTranscodeSession
													? t("emby-browser.transcoder-preparing")
													: t("emby-browser.preparing")
											}}
										</span>
										<span
											v-else-if="
												selectedReason && !canUseTranscoderForSelection
											"
											class="emby-unsupported"
											data-cy="emby-unsupported"
										>
											{{
												t(
													selectedDirectOnly
														? "emby-browser.unsupported-direct-only"
														: "emby-browser.unsupported",
													{ container: selectedReason },
												)
											}}
										</span>
										<span
											v-else-if="
												!canUseTranscoderForSelection &&
												selectedSummary &&
												statusHint(selectedSummary) !== ''
											"
											class="emby-meta"
										>
											{{ statusHint(selectedSummary) }}
										</span>
										<div
											v-if="
												!preparing &&
												!canUseTranscoderForSelection &&
												selectedSource &&
												compatibilityWarnings.length > 0
											"
											class="emby-compat-warnings"
											data-cy="emby-compat-warnings"
										>
											<span
												v-for="warning in compatibilityWarnings"
												:key="warning.kind"
												class="emby-compat-warning"
												:data-cy="`emby-${warning.kind}-warning`"
											>
												<UiIcon :icon="mdiAlertOutline" size="15" />
												<span>{{ warning.text }}</span>
											</span>
										</div>
										<UiSwitch
											v-if="
												!preparing &&
												transcoderConfigured &&
												selectedRawDirectUrl
											"
											v-model="useTranscoder"
											:label="t('emby-browser.transcoder-use-gateway')"
											color="primary"
											density="compact"
											hide-details
											class="emby-transcoder-switch"
											data-cy="emby-use-transcoder"
										/>
										<UiSelect
											v-if="
												!preparing &&
												transcoderConfigured &&
												selectedRawDirectUrl &&
												availableAudioTracks.length > 1
											"
											v-model="selectedAudioIndex"
											:items="audioTrackSelectItems"
											item-title="title"
											item-value="value"
											:label="t('emby-browser.audio-track')"
											density="compact"
											variant="outlined"
											hide-details
											class="emby-audio-select"
											data-cy="emby-audio-select"
										/>
										<UiSelect
											v-if="
												!preparing &&
												(selectedSource?.service === 'direct' ||
													canUseTranscoderForSelection) &&
												availableSubtitles.length > 0
											"
											v-model="selectedSubtitleUrl"
											:items="subtitleSelectItems"
											item-title="title"
											item-value="value"
											:label="t('emby-browser.subtitle-track')"
											:prepend-inner-icon="mdiSubtitlesOutline"
											density="compact"
											variant="outlined"
											hide-details
											class="emby-subtitle-select"
											data-cy="emby-subtitle-select"
										/>
									</div>

									<div class="emby-panel-actions">
										<UiButton
											variant="tonal"
											size="large"
											:disabled="preparing || !canSubmitSelection || busy"
											:prepend-icon="mdiPlaylistPlus"
											class="emby-action"
											data-cy="emby-add"
											@click="add(false)"
										>
											{{ t("emby-browser.add") }}
										</UiButton>
										<UiButton
											color="primary"
											:variant="canSubmitSelection ? 'flat' : 'outlined'"
											size="large"
											:disabled="preparing || !canSubmitSelection || busy"
											:loading="busy && playNowRequested"
											:prepend-icon="mdiPlay"
											class="emby-action"
											data-cy="emby-play-now"
											@click="add(true)"
										>
											{{ t("emby-browser.play-now") }}
										</UiButton>
									</div>
								</div>
							</section>
							<p v-else class="emby-hint">{{ t("emby-browser.select-hint") }}</p>
							<p class="emby-note">
								{{
									canUseTranscoderForSelection
										? t("emby-browser.transcoder-note")
										: t("emby-browser.note")
								}}
							</p>
						</aside>
					</div>
				</template>
			</UiCardText>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiAccountCircle,
	mdiAlertOutline,
	mdiArrowLeft,
	mdiClose,
	mdiMagnify,
	mdiMovieOpenOutline,
	mdiPlay,
	mdiPlaylistPlus,
	mdiServerNetwork,
	mdiSubtitlesOutline,
	mdiSwapHorizontal,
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
	embyPlayabilityColor,
	embyPlayabilityHint,
	embyPlayabilityIcon,
	embyPlayabilityLabel,
	embySubtitleSelectItems,
	formatEmbySpecs,
} from "@/util/emby-browser";
import {
	buildEmbyRawDirectUrl,
	clearEmbySession,
	EmbyError,
	embyItemImageUrl,
	embyItemToVideoAdd,
	extractEmbyAudioTracks,
	extractEmbySubtitles,
	formatEmbyEpisodeCode,
	formatEmbyRuntime,
	getEmbyPlaybackInfo,
	getEmbyViews,
	isCurrentBrowserLikelyNonChromium,
	listEmbyItems,
	loadEmbyMemorySession,
	loadEmbyPersistedSession,
	pickDefaultEmbySubtitle,
	pickPlayableEmbySource,
	saveEmbySession,
	summarizeEmbyItemMedia,
	summarizeEmbyPlaybackMedia,
	type EmbyAudioTrack,
	type EmbyItem,
	type EmbyMediaSource,
	type EmbyMediaSummary,
	type EmbyPlayabilityStatus,
	type EmbySubtitleTrack,
	type EmbyView,
	type PlayableEmbySource,
} from "@/util/emby";
import {
	createTranscoderSession,
	loadTranscoderConfig,
	normalizeTranscoderUrl,
} from "@/util/transcoder";
import EmbyConnectForm, { type EmbyConnectPayload } from "./EmbyConnectForm.vue";
import EmbyTranscoderSettings from "./EmbyTranscoderSettings.vue";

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
const userName = ref("");
const token = ref("");
const userId = ref("");
const connected = ref(false);
const error = ref("");

const views = ref<EmbyView[]>([]);
const selectedView = ref("");
const search = ref("");
const items = ref<EmbyItem[]>([]);
const total = ref(0);
const loading = ref(false);
const loadingMore = ref(false);

const selected = ref<EmbyItem>();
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
/** Verified media summary for the selected item, filled once PlaybackInfo answers. */
const playbackSummary = ref<EmbyMediaSummary>();
/** Set while the grid shows one series' episodes, so "back" can return to the library. */
const seriesContext = ref<{ id: string; name: string }>();

const transcoderConfig = ref(loadTranscoderConfig());
const showTranscoderSettings = ref(false);
const useTranscoder = ref(false);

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

let listGeneration = 0;
let prepareGeneration = 0;

const resultsLabel = computed(() => {
	if (total.value === 0) {
		return "";
	}
	return t("emby-browser.results-count", { shown: items.value.length, total: total.value });
});

/** List-level guess from the container alone; PlaybackInfo replaces it once selected. */
function summaryFor(item: EmbyItem): EmbyMediaSummary | undefined {
	return summarizeEmbyItemMedia(item);
}

function specsFor(item: EmbyItem): string {
	return formatEmbySpecs(summaryFor(item), t);
}

/** Tile tint class for a grid item, so each playability state has its own background. */
function tileStatusClass(item: EmbyItem): string {
	const summary = summaryFor(item);
	return summary ? `emby-tile-${summary.status}` : "";
}

/** Badge copy for a grid tile: playability when known, otherwise the series marker. */
function badgeLabel(item: EmbyItem): string {
	const summary = summaryFor(item);
	if (summary) {
		return statusLabel(summary.status);
	}
	return item.Type === "Series" ? t("emby-browser.series-badge") : "";
}

function badgeColor(item: EmbyItem): string {
	const summary = summaryFor(item);
	return summary ? statusColor(summary.status) : "primary";
}

const selectedSummary = computed<EmbyMediaSummary | undefined>(() => {
	if (!selected.value) {
		return undefined;
	}
	return playbackSummary.value ?? summaryFor(selected.value);
});

const specsForSelection = computed(() => {
	const summary = selectedSummary.value;
	if (!summary) {
		return "";
	}
	return summary.resolution ? `${summary.label} · ${summary.resolution}` : summary.label;
});

function statusLabel(status: EmbyPlayabilityStatus): string {
	return embyPlayabilityLabel(status, t);
}

function statusColor(status: EmbyPlayabilityStatus): string {
	return embyPlayabilityColor(status);
}

function statusIcon(status: EmbyPlayabilityStatus): string {
	return embyPlayabilityIcon(status);
}

function statusHint(summary: EmbyMediaSummary): string {
	return embyPlayabilityHint(summary, t);
}

const compatibilityWarnings = computed(() =>
	buildEmbyCompatibilityWarnings(selectedSummary.value, isCurrentBrowserLikelyNonChromium(), t),
);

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

function resetLibrary(): void {
	listGeneration++;
	prepareGeneration++;
	preparing.value = false;
	items.value = [];
	total.value = 0;
	selected.value = undefined;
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

async function load(append: boolean): Promise<void> {
	if (!connected.value) {
		return;
	}
	const generation = ++listGeneration;
	if (append) {
		loadingMore.value = true;
	} else {
		loading.value = true;
	}
	error.value = "";
	try {
		const trimmedSearch = (search.value ?? "").trim();
		const result = await listEmbyItems(server.value, token.value, userId.value, {
			parentId: seriesContext.value?.id ?? (selectedView.value || undefined),
			search: trimmedSearch,
			startIndex: append ? items.value.length : 0,
			// Inside a series only episodes make sense; a global search keeps everything so
			// the show itself can be found and opened.
			itemTypes:
				seriesContext.value && trimmedSearch === "" ? "Episode" : "Movie,Series,Episode",
			// SortName orders episodes alphabetically by title, which reads as a puzzle when
			// the grid is one show's episodes.
			sortBy:
				seriesContext.value && trimmedSearch === ""
					? "ParentIndexNumber,IndexNumber"
					: undefined,
		});
		if (generation !== listGeneration) {
			return;
		}
		items.value = append ? [...items.value, ...result.items] : result.items;
		total.value = result.total;
		syncSessionCache();
	} catch (value) {
		if (generation === listGeneration) {
			if (value instanceof EmbyError && value.kind === "unauthorized") {
				disconnect();
				error.value = describeEmbyError(value, t);
				return;
			}
			console.error("Emby item request failed:", value);
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (generation === listGeneration) {
			loading.value = false;
			loadingMore.value = false;
		}
	}
}

function reload(): void {
	resetLibrary();
	void load(false);
}

function onViewChange(): void {
	seriesContext.value = undefined;
	reload();
}

function loadMore(): void {
	void load(true);
}

function clearSearch(): void {
	search.value = "";
	reload();
}

function syncSessionCache(): void {
	if (!connected.value || !server.value || !token.value || !userId.value) {
		return;
	}
	saveEmbySession({
		server: server.value,
		serverName: serverName.value,
		userName: userName.value,
		token: token.value,
		userId: userId.value,
		selectedView: selectedView.value,
		views: views.value,
		items: items.value,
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
		userName.value = memory.userName;
		token.value = memory.token;
		userId.value = memory.userId;
		views.value = [...memory.views];
		selectedView.value = memory.selectedView;
		items.value = [...memory.items];
		total.value = memory.total;
		search.value = memory.search;
		seriesContext.value = memory.seriesContext ? { ...memory.seriesContext } : undefined;
		connected.value = true;
		if (items.value.length === 0 && views.value.length > 0) {
			await load(false);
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
		userName.value = persisted.userName;
		token.value = persisted.token;
		userId.value = persisted.userId;
		views.value = loadedViews;
		const matchingView = loadedViews.find(view => view.Id === persisted.selectedView);
		selectedView.value = matchingView?.Id ?? loadedViews[0]?.Id ?? "";
		connected.value = true;
		resetLibrary();
		syncSessionCache();
		await load(false);
	} catch (value) {
		if (value instanceof EmbyError && value.kind === "unauthorized") {
			clearEmbySession();
		} else {
			console.warn("Could not restore saved Emby session:", value);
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
	userName.value = payload.userName;
	token.value = payload.token;
	userId.value = payload.userId;
	views.value = payload.views;
	selectedView.value = payload.views[0]?.Id ?? "";
	connected.value = true;
	resetLibrary();
	syncSessionCache();
	await load(false);
}

function disconnect(): void {
	clearEmbySession();
	connected.value = false;
	token.value = "";
	userId.value = "";
	userName.value = "";
	serverName.value = "";
	views.value = [];
	selectedView.value = "";
	search.value = "";
	seriesContext.value = undefined;
	resetLibrary();
}

function poster(item: EmbyItem): string | undefined {
	if (!connected.value) {
		return undefined;
	}
	return embyItemImageUrl(server.value, token.value, item);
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

async function openSeries(item: EmbyItem): Promise<void> {
	seriesContext.value = { id: item.Id, name: item.Name };
	search.value = "";
	resetLibrary();
	await load(false);
}

function leaveSeries(): void {
	seriesContext.value = undefined;
	resetLibrary();
	void load(false);
}

async function select(item: EmbyItem): Promise<void> {
	if (selected.value?.Id === item.Id) {
		return;
	}
	if (item.Type === "Series") {
		await openSeries(item);
		return;
	}
	selected.value = item;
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
	const generation = ++prepareGeneration;
	try {
		const playback = await getEmbyPlaybackInfo(
			server.value,
			token.value,
			userId.value,
			item.Id,
		);
		if (generation !== prepareGeneration) {
			return;
		}
		const result = pickPlayableEmbySource(server.value, playback, item, {
			token: token.value,
		});
		playbackSummary.value = summarizeEmbyPlaybackMedia(item, playback, result);
		const mediaSource =
			result.source?.source ?? playback.MediaSources?.[0] ?? item.MediaSources?.[0];
		selectedMediaSource.value = mediaSource;
		if (mediaSource) {
			const tracks = extractEmbySubtitles(server.value, token.value, item, mediaSource);
			availableSubtitles.value = tracks;
			selectedSubtitleUrl.value =
				pickDefaultEmbySubtitle(tracks, String(locale.value))?.url ?? "";
			const audioTracks = extractEmbyAudioTracks(mediaSource);
			availableAudioTracks.value = audioTracks;
			selectedAudioIndex.value = (
				audioTracks.find(track => track.isDefault) ?? audioTracks[0]
			)?.index;
		}
		if (result.source) {
			selectedSource.value = result.source;
			useTranscoder.value =
				transcoderConfigured.value && result.source.limitedCompatibility === true;
		} else {
			selectedReason.value = result.reason ?? "unknown";
			selectedDirectOnly.value = result.directOnly === true;
			useTranscoder.value = transcoderConfigured.value && Boolean(mediaSource);
		}
	} catch (value) {
		if (generation === prepareGeneration) {
			console.error("Emby playback info failed:", value);
			error.value = describeEmbyError(value, t);
		}
	} finally {
		if (generation === prepareGeneration) {
			preparing.value = false;
		}
	}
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
		let video: VideoAdd;
		if (useGateway && rawDirectUrl) {
			creatingTranscodeSession.value = true;
			const mediaSource = selectedMediaSource.value;
			const ticks = mediaSource?.RunTimeTicks ?? item.RunTimeTicks;
			const durationSeconds =
				typeof ticks === "number" && Number.isFinite(ticks) && ticks > 0
					? ticks / 10_000_000
					: undefined;
			const videoStream = mediaSource?.MediaStreams?.find(s => s.Type === "Video");
			const audioTracks = availableAudioTracks.value;
			const selectedAudio =
				audioTracks.find(track => track.index === selectedAudioIndex.value) ??
				audioTracks.find(track => track.isDefault) ??
				audioTracks[0];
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
					subtitleUrl: selectedSubtitleUrl.value || undefined,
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
			// Gateway mode must not fall back to the token-bearing Emby subtitle URL.
			const finalSubtitle = session.subtitleUrl || undefined;
			video = {
				service: "hls",
				id: session.hlsUrl,
				...(finalSubtitle ? { subtitleUrl: finalSubtitle } : {}),
				metadata: {
					title: item.Name || "Emby",
					description: `Emby · ${serverName.value}`,
					mime: "application/x-mpegURL",
					length:
						session.duration > 0
							? Math.ceil(session.duration)
							: durationSeconds
								? Math.ceil(durationSeconds)
								: undefined,
					// The poster URL carries the Emby api_key; omit it in gateway mode so the
					// room never receives the token through shared metadata.
					width,
					height,
					cors: true,
				},
			};
		} else if (source) {
			video = embyItemToVideoAdd({
				server: server.value,
				serverName: serverName.value,
				token: token.value,
				item,
				source,
				subtitleUrl: selectedSubtitleUrl.value || undefined,
			});
		} else {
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
		selected.value = undefined;
		selectedSource.value = undefined;
		selectedMediaSource.value = undefined;
		availableSubtitles.value = [];
		selectedSubtitleUrl.value = "";
		availableAudioTracks.value = [];
		selectedAudioIndex.value = undefined;
		useTranscoder.value = false;
	} catch (value) {
		console.error("Could not add the Emby item:", value);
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

// Reopen reuses the in-memory session immediately and restores same-tab sessionStorage
// after a reload, while keeping tokens out of localStorage.
onMounted(() => {
	void restoreSessionIfAvailable();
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
.emby-card {
	display: flex;
	flex-direction: column;
	min-height: 0;
	max-height: 100%;
	overflow: hidden;
}

.emby-header {
	flex-shrink: 0;
	display: flex;
	align-items: center;
	gap: 10px;
	padding-inline: 20px;
}

.emby-header-icon {
	opacity: 0.8;
}

.emby-title {
	font-size: 1.15rem;
	font-weight: 600;
	letter-spacing: 0.01em;
}

.emby-header-chip {
	max-width: 46ch;
	overflow: hidden;
	text-overflow: ellipsis;
}

.emby-body {
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
	overscroll-behavior: contain;
	-webkit-overflow-scrolling: touch;
	padding: 20px;
}

/* ---------- toolbar ---------- */

.emby-toolbar {
	display: grid;
	grid-template-columns: minmax(160px, 0.75fr) minmax(200px, 1.25fr);
	gap: 12px;
}

.emby-toolbar-meta {
	display: flex;
	align-items: center;
	gap: 4px;
	margin: 8px 0 14px;
	min-height: 32px;
}

.emby-count {
	font-size: 0.86rem;
	color: rgba(var(--v-theme-on-surface), 0.7);
}

.emby-series-bar {
	display: flex;
	align-items: center;
	gap: 10px;
	margin-bottom: 14px;
}

.emby-series-name {
	font-size: 1rem;
	font-weight: 600;
	color: rgba(var(--v-theme-on-surface), 0.8);
}

/* ---------- layout ---------- */

.emby-layout {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 336px;
	gap: 20px;
	align-items: start;
}

.emby-main {
	min-width: 0;
}

.emby-side {
	position: sticky;
	top: 0;
	min-width: 0;
}

.emby-side .emby-panel-body {
	flex-direction: column;
	gap: 14px;
}

.emby-side .emby-panel-info {
	flex: 0 0 auto;
	width: 100%;
}

.emby-side .emby-panel-actions {
	width: 100%;
}

.emby-side .emby-action {
	flex: 1 1 0;
}

/* ---------- grid ---------- */

.emby-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(158px, 1fr));
	gap: 14px;
}

.emby-grid-skeleton {
	min-height: 200px;
}

.emby-skeleton {
	aspect-ratio: 2 / 3;
	border-radius: 8px;
	background: rgba(var(--v-theme-on-surface), 0.06);
	animation: emby-pulse 1.6s ease-in-out infinite;
}

@keyframes emby-pulse {
	0%,
	100% {
		opacity: 0.55;
	}
	50% {
		opacity: 1;
	}
}

.emby-tile {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 5px;
	padding: 8px;
	border: 2px solid transparent;
	border-radius: 10px;
	background: transparent;
	color: inherit;
	text-align: left;
	cursor: pointer;
	transition:
		background-color 120ms ease,
		border-color 120ms ease,
		transform 120ms ease;
}

/*
 * Per-status tile tints: "needs transcoding" is amber, "unverified" is neutral grey with a
 * dashed edge. Different hue and border treatment, so the two never blur together in the
 * grid. Hover/selected rules below intentionally override these.
 */
.emby-tile-direct {
	background: rgba(var(--v-theme-success), 0.06);
}

.emby-tile-transcode {
	background: rgba(var(--v-theme-warning), 0.12);
	border-color: rgba(var(--v-theme-warning), 0.5);
}

.emby-tile-unknown {
	background: rgba(var(--v-theme-on-surface), 0.16);
	border-color: rgba(var(--v-theme-on-surface), 0.35);
	border-style: dashed;
}

.emby-tile-unsupported {
	background: rgba(var(--v-theme-error), 0.1);
}

.emby-tile:hover {
	background: rgba(var(--v-theme-primary), 0.07);
	transform: translateY(-1px);
}

.emby-tile:focus-visible {
	outline: 2px solid rgb(var(--v-theme-primary));
	outline-offset: 2px;
}

.emby-tile-selected {
	border-color: rgb(var(--v-theme-primary));
	border-style: solid;
	background: rgba(var(--v-theme-primary), 0.1);
}

.emby-poster-wrap {
	position: relative;
	aspect-ratio: 2 / 3;
	border-radius: 8px;
	overflow: hidden;
	background: rgba(var(--v-theme-on-surface), 0.06);
}

.emby-poster {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
}

.emby-poster-empty {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	color: rgba(var(--v-theme-on-surface), 0.4);
}

.emby-tile-badge {
	position: absolute;
	top: 6px;
	right: 6px;
	height: 26px;
	padding-inline: 10px;
	font-size: 0.8rem;
	font-weight: 700;
	letter-spacing: 0.02em;
	box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

/* Neutral grey for "unverified": teal's secondary is amber, i.e. the transcoding hue. */
.emby-tile-badge.emby-badge-unknown {
	background: rgba(var(--v-theme-on-surface), 0.82);
	color: rgb(var(--v-theme-surface));
}

.ott-chip.emby-chip-unknown {
	background: rgba(var(--v-theme-on-surface), 0.12);
	color: rgba(var(--v-theme-on-surface), 0.9);
}

.emby-series {
	font-size: 0.8rem;
	color: rgba(var(--v-theme-on-surface), 0.7);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.emby-name {
	font-size: 0.96rem;
	font-weight: 600;
	line-height: 1.3;
	/* Two lines always, so the meta row sits at the same height on every tile. */
	min-height: 2.5em;
	overflow: hidden;
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
}

.emby-meta {
	font-size: 0.84rem;
	color: rgba(var(--v-theme-on-surface), 0.7);
}

.emby-specs {
	font-size: 0.82rem;
	color: rgba(var(--v-theme-on-surface), 0.7);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.emby-specs-label {
	margin-right: 6px;
	text-transform: uppercase;
	letter-spacing: 0.05em;
	font-size: 0.74rem;
}

/* ---------- status ---------- */

.emby-status {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 10px;
	min-height: 160px;
	text-align: center;
	color: rgba(var(--v-theme-on-surface), 0.7);
}

.emby-more {
	display: flex;
	justify-content: center;
	margin-top: 16px;
}

.emby-status-inline {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	font-size: 0.9rem;
	color: rgba(var(--v-theme-on-surface), 0.75);
}

.emby-unsupported {
	color: rgb(var(--v-theme-error));
	font-size: 0.9rem;
	max-width: 52ch;
}

.emby-compat-warnings {
	display: flex;
	flex-direction: column;
	gap: 6px;
	margin-top: 6px;
	padding: 8px 10px;
	border-radius: 8px;
	background: rgba(var(--v-theme-warning), 0.12);
	border: 1px solid rgba(var(--v-theme-warning), 0.35);
}

.emby-compat-warning {
	display: flex;
	align-items: flex-start;
	gap: 6px;
	font-size: 0.83rem;
	line-height: 1.4;
	color: rgba(var(--v-theme-on-surface), 0.9);
}

.emby-compat-warning .ott-icon {
	flex-shrink: 0;
	margin-top: 2px;
	color: rgb(var(--v-theme-warning));
}

.emby-subtitle-select {
	flex: 0 0 auto;
	width: 100%;
	margin-top: 8px;
}

/* ---------- selected panel ---------- */

.emby-panel {
	border: 1px solid rgba(var(--v-border-color), 0.3);
	border-radius: 12px;
	padding: 16px;
	background: rgba(var(--v-theme-on-surface), 0.03);
}

.emby-panel-head {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 10px;
}

.emby-estimated {
	opacity: 0.7;
}

.emby-panel-body {
	display: flex;
	align-items: flex-start;
	justify-content: space-between;
	gap: 20px;
	flex-wrap: wrap;
}

.emby-panel-info {
	display: flex;
	flex-direction: column;
	gap: 4px;
	min-width: 0;
	flex: 1 1 320px;
}

.emby-panel-title {
	font-size: 1.1rem;
	line-height: 1.3;
}

.emby-panel-actions {
	display: flex;
	gap: 10px;
	flex-wrap: wrap;
}

.emby-transcoder-dot {
	display: inline-block;
	width: 7px;
	height: 7px;
	margin-left: 6px;
	border-radius: 50%;
	background: rgb(var(--v-theme-success));
}

.emby-transcoder-switch {
	flex: 0 0 auto;
	margin-top: 2px;
}

/* ---------- responsive ---------- */

@media (max-width: 1000px) {
	.emby-layout {
		grid-template-columns: minmax(0, 1fr);
		gap: 0;
	}

	/* No room for a side rail: pin the panel to the bottom edge instead. */
	.emby-side-pinned {
		position: sticky;
		bottom: -20px;
		z-index: 3;
		max-height: 60vh;
		overflow-y: auto;
		margin: 16px -20px -20px;
		padding: 12px 20px 20px;
		background: rgb(var(--v-theme-surface));
		border-top: 1px solid rgba(var(--v-border-color), 0.3);
		box-shadow: 0 -8px 20px rgba(0, 0, 0, 0.18);
	}

	.emby-side-pinned .emby-panel {
		padding: 0;
		border: 0;
		background: transparent;
	}

	.emby-side-pinned .emby-panel-body {
		flex-direction: column;
		gap: 12px;
	}

	.emby-side-pinned .emby-panel-info {
		flex: 0 0 auto;
		width: 100%;
	}

	.emby-side-pinned .emby-panel-actions {
		width: 100%;
	}

	.emby-side-pinned .emby-action {
		flex: 1 1 0;
	}
}

@media (max-width: 640px) {
	.emby-body {
		padding: 14px;
	}

	.emby-toolbar {
		grid-template-columns: 1fr;
	}

	.emby-grid {
		grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
		gap: 10px;
	}

	.emby-panel-body {
		flex-direction: column;
	}

	.emby-panel-actions {
		width: 100%;
		flex-direction: column;
	}

	.emby-action {
		width: 100%;
	}
}
</style>
