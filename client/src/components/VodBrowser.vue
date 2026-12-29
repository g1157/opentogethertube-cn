<template>
	<UiDialog v-model="isOpen" max-width="1040" content-class="vod-dialog-content">
		<UiCard class="vod-dialog-card" data-cy="vod-dialog">
			<header class="vod-header">
				<div class="vod-header-left">
					<span class="vod-brand-icon" aria-hidden="true">
						<UiIcon :icon="mdiTelevisionPlay" size="20" />
					</span>
					<div class="vod-header-titles">
						<h2 class="vod-title">{{ t("vod-browser.title") }}</h2>
						<span class="vod-subtitle" data-cy="vod-source-count">
							{{
								t("vod-browser.enabled-sources", {
									enabled: enabledSources.length,
									total: allSources.length,
								})
							}}
						</span>
					</div>
				</div>

				<div class="vod-header-actions">
					<UiButton
						variant="tonal"
						size="small"
						:prepend-icon="mdiTuneVariant"
						:color="activeView === 'sources' ? 'primary' : undefined"
						data-cy="vod-manage-sources"
						@click="toggleSourcesView"
					>
						{{
							activeView === "sources"
								? t("vod-browser.back-to-search")
								: t("vod-browser.manage-sources")
						}}
					</UiButton>
					<UiButton
						icon
						variant="text"
						size="small"
						:aria-label="t('vod-browser.close')"
						data-cy="vod-close"
						@click="isOpen = false"
					>
						<UiIcon :icon="mdiClose" />
					</UiButton>
				</div>
			</header>

			<UiDivider />

			<UiAlert
				v-if="errorMessage"
				type="error"
				variant="tonal"
				density="compact"
				closable
				class="vod-alert"
				data-cy="vod-error"
				@click:close="errorMessage = ''"
			>
				{{ errorMessage }}
			</UiAlert>

			<!-- VIEW 1: SOURCE MANAGER -->
			<div
				v-if="activeView === 'sources'"
				class="vod-body vod-sources-view"
				data-cy="vod-sources-panel"
			>
				<section class="vod-import-card">
					<div class="vod-section-head">
						<div>
							<h3 class="vod-section-title">{{ t("vod-browser.import-title") }}</h3>
							<p class="vod-section-hint">{{ t("vod-browser.import-hint") }}</p>
						</div>
					</div>
					<div class="vod-import-row">
						<UiTextarea
							v-model="importInput"
							:rows="2"
							:max-rows="5"
							auto-grow
							variant="outlined"
							density="comfortable"
							hide-details
							:placeholder="t('vod-browser.import-placeholder')"
							data-cy="vod-import-input"
						/>
						<UiButton
							color="primary"
							variant="flat"
							:loading="importing"
							:disabled="!importInput.trim() || importing"
							:prepend-icon="mdiCloudDownloadOutline"
							data-cy="vod-import-submit"
							@click="submitImport()"
						>
							{{ t("vod-browser.import-action") }}
						</UiButton>
					</div>

					<!-- Multi-repo warehouse picker (tvbox-cross style) -->
					<div
						v-if="pendingRepos.length > 0"
						class="vod-repo-picker"
						data-cy="vod-repo-picker"
					>
						<div class="vod-repo-head">
							<strong>{{
								t("vod-browser.repo-picker-title", { count: pendingRepos.length })
							}}</strong>
							<div class="vod-repo-tools">
								<UiButton size="x-small" variant="text" @click="selectAllRepos">
									{{ t("vod-browser.select-all") }}
								</UiButton>
								<UiButton
									size="x-small"
									variant="text"
									@click="selectedRepoIndices = []"
								>
									{{ t("vod-browser.select-none") }}
								</UiButton>
								<UiButton
									size="small"
									color="primary"
									variant="flat"
									:loading="importing"
									:disabled="selectedRepoIndices.length === 0 || importing"
									data-cy="vod-repo-confirm"
									@click="submitImport(selectedRepoIndices)"
								>
									{{
										t("vod-browser.import-selected-repos", {
											count: selectedRepoIndices.length,
										})
									}}
								</UiButton>
							</div>
						</div>
						<div class="vod-repo-grid">
							<label
								v-for="repo in pendingRepos"
								:key="repo.index"
								class="vod-repo-chip"
								:class="{ 'is-selected': selectedRepoIndices.includes(repo.index) }"
							>
								<input
									type="checkbox"
									:checked="selectedRepoIndices.includes(repo.index)"
									@change="toggleRepoIndex(repo.index)"
								/>
								<span class="vod-repo-name">{{ repo.name }}</span>
							</label>
						</div>
					</div>

					<details
						v-if="lastSkipped.length > 0"
						class="vod-skipped-box"
						data-cy="vod-skipped"
					>
						<summary>
							{{ t("vod-browser.skipped-summary", { count: lastSkipped.length }) }}
						</summary>
						<ul class="vod-skipped-list">
							<li v-for="item in lastSkipped" :key="`${item.key}-${item.kind}`">
								<strong>{{ item.name }}</strong>
								<span class="vod-skipped-reason">{{ item.reason }}</span>
							</li>
						</ul>
					</details>
				</section>

				<section class="vod-source-list-section">
					<div class="vod-section-head">
						<h3 class="vod-section-title">
							{{ t("vod-browser.configured-sources", { count: allSources.length }) }}
						</h3>
						<div class="vod-source-tools">
							<UiButton
								size="small"
								variant="tonal"
								:loading="probing"
								:disabled="allSources.length === 0 || probing"
								:prepend-icon="mdiSpeedometer"
								data-cy="vod-probe-all"
								@click="probeAllSources"
							>
								{{ t("vod-browser.probe-all") }}
							</UiButton>
							<UiButton
								v-if="localSources.length > 0"
								size="small"
								variant="text"
								color="error"
								data-cy="vod-clear-local"
								@click="clearLocalSources"
							>
								{{ t("vod-browser.clear-local") }}
							</UiButton>
						</div>
					</div>

					<div v-if="allSources.length === 0" class="vod-empty-inline">
						{{ t("vod-browser.no-sources-yet") }}
					</div>

					<div v-else class="vod-source-rows">
						<div
							v-for="source in allSources"
							:key="source.key"
							class="vod-source-row"
							:data-cy="`vod-source-${source.key}`"
						>
							<label class="vod-source-toggle">
								<input
									type="checkbox"
									:checked="source.enabled"
									@change="toggleSourceEnabled(source)"
								/>
								<div class="vod-source-meta">
									<div class="vod-source-name-line">
										<span class="vod-source-name">{{ source.name }}</span>
										<span
											v-if="source.managed"
											class="vod-pill vod-pill-managed"
										>
											{{ t("vod-browser.managed-badge") }}
										</span>
										<span class="vod-pill">
											{{
												source.protocol === "kazumi-api"
													? "Kazumi"
													: source.type === 0
														? "XML"
														: "JSON"
											}}
										</span>
									</div>
									<span v-if="source.api" class="vod-source-api">{{
										source.api
									}}</span>
								</div>
							</label>

							<div class="vod-source-row-right">
								<span
									v-if="probeMap[source.key]"
									class="vod-probe-pill"
									:class="probeMap[source.key].ok ? 'is-ok' : 'is-bad'"
								>
									{{
										probeMap[source.key].ok
											? `${probeMap[source.key].latencyMs}ms · ${probeMap[source.key].count}条`
											: probeMap[source.key].errorMessage ||
												t("vod-browser.probe-failed")
									}}
								</span>
								<UiButton
									v-if="!source.managed"
									icon
									size="x-small"
									variant="text"
									:aria-label="t('vod-browser.remove-source')"
									@click="removeLocalSource(source.key)"
								>
									<UiIcon :icon="mdiDeleteOutline" size="16" />
								</UiButton>
							</div>
						</div>
					</div>
				</section>
			</div>

			<!-- VIEW 2: DETAIL / LINE / EPISODE PICKER -->
			<div
				v-else-if="activeDetailGroup"
				class="vod-body vod-detail-view"
				data-cy="vod-detail-panel"
			>
				<div class="vod-detail-topbar">
					<UiButton
						size="small"
						variant="text"
						:prepend-icon="mdiArrowLeft"
						data-cy="vod-detail-back"
						@click="closeDetail"
					>
						{{ t("vod-browser.back-to-results") }}
					</UiButton>

					<label v-if="m3u8ProxyEnabled" class="vod-inline-switch">
						<input
							type="checkbox"
							:checked="filterAds"
							data-cy="vod-filter-ads"
							@change="onToggleFilterAds"
						/>
						<span>{{ t("vod-browser.filter-ads-label") }}</span>
					</label>
				</div>

				<!-- Multi-source switcher when aggregated across several CMS sites -->
				<div
					v-if="activeDetailGroup.items.length > 1"
					class="vod-provider-strip"
					data-cy="vod-provider-strip"
				>
					<span class="vod-strip-label">{{ t("vod-browser.source-provider") }}</span>
					<button
						v-for="cand in activeDetailGroup.items"
						:key="`${cand.sourceKey}-${cand.id}`"
						type="button"
						class="vod-chip-btn"
						:class="{
							'is-active':
								activeDetailItem?.sourceKey === cand.sourceKey &&
								activeDetailItem?.id === cand.id,
						}"
						@click="loadDetailForItem(cand)"
					>
						{{ cand.sourceName }}
						<span v-if="cand.remarks" class="vod-chip-sub">{{ cand.remarks }}</span>
					</button>
				</div>

				<div v-if="loadingDetail" class="vod-loading-state" data-cy="vod-detail-loading">
					<UiSpinner indeterminate size="28" />
					<span>{{ t("vod-browser.loading-detail") }}</span>
				</div>

				<template v-else-if="detail">
					<div class="vod-hero">
						<div class="vod-hero-poster">
							<img
								v-if="detail.poster"
								:src="detail.poster"
								:alt="detail.name"
								loading="lazy"
							/>
							<div v-else class="vod-poster-fallback">
								<UiIcon :icon="mdiMovieOpenOutline" size="32" />
							</div>
						</div>
						<div class="vod-hero-info">
							<h3 class="vod-hero-title">{{ detail.name }}</h3>
							<div class="vod-hero-tags">
								<span v-if="detail.remarks" class="vod-pill vod-pill-accent">{{
									detail.remarks
								}}</span>
								<span v-if="detail.year" class="vod-pill">{{ detail.year }}</span>
								<span v-if="detail.area" class="vod-pill">{{ detail.area }}</span>
								<span v-if="detail.typeName" class="vod-pill">{{
									detail.typeName
								}}</span>
								<span class="vod-pill">{{ detail.sourceName }}</span>
							</div>
							<p v-if="detail.actor" class="vod-hero-cast">{{ detail.actor }}</p>
							<p v-if="detail.content" class="vod-hero-desc">{{ detail.content }}</p>
						</div>
					</div>

					<!-- Play lines -->
					<div v-if="detail.lines.length > 0" class="vod-lines-section">
						<div class="vod-section-head">
							<h4 class="vod-section-title">{{ t("vod-browser.lines-title") }}</h4>
							<div class="vod-episode-tools">
								<UiButton
									size="x-small"
									variant="text"
									:prepend-icon="mdiSwapVertical"
									@click="reverseEpisodes = !reverseEpisodes"
								>
									{{
										reverseEpisodes
											? t("vod-browser.order-desc")
											: t("vod-browser.order-asc")
									}}
								</UiButton>
								<UiButton
									v-if="selectedLine?.playable && displayedEpisodes.length > 1"
									size="x-small"
									variant="tonal"
									:loading="batchQueueing"
									:disabled="batchQueueing || playingEpisodeKey !== ''"
									:prepend-icon="mdiPlaylistPlus"
									data-cy="vod-queue-all"
									@click="queueFromIndex(0)"
								>
									{{
										t("vod-browser.queue-episodes", {
											count: Math.min(20, displayedEpisodes.length),
										})
									}}
								</UiButton>
							</div>
						</div>

						<div class="vod-line-pills" data-cy="vod-line-pills">
							<button
								v-for="line in detail.lines"
								:key="line.flag"
								type="button"
								class="vod-line-pill"
								:class="{
									'is-active': selectedLineFlag === line.flag,
									'is-unsupported': !line.playable,
								}"
								:data-cy="`vod-line-${line.flag}`"
								@click="selectedLineFlag = line.flag"
							>
								<span>{{ line.flag }}</span>
								<span class="vod-line-kind" :class="`kind-${line.kind}`">
									{{ lineKindBadge(line.kind) }}
								</span>
								<span class="vod-line-count">{{ line.episodes.length }}</span>
							</button>
						</div>

						<div
							v-if="selectedLine && !selectedLine.playable"
							class="vod-unsupported-banner"
						>
							{{ t("vod-browser.line-unsupported") }}
						</div>

						<div
							v-if="selectedLine"
							class="vod-episode-grid"
							data-cy="vod-episode-grid"
						>
							<div
								v-for="(ep, idx) in displayedEpisodes"
								:key="`${selectedLine.flag}-${ep.name}-${idx}`"
								class="vod-episode-cell"
								:class="{ 'is-disabled': ep.kind === 'unsupported' }"
							>
								<button
									type="button"
									class="vod-ep-play-btn"
									:disabled="
										ep.kind === 'unsupported' || playingEpisodeKey !== ''
									"
									:data-cy="`vod-ep-play-${idx}`"
									@click="playOrQueueEpisode(ep, true)"
								>
									<UiSpinner
										v-if="playingEpisodeKey === `${ep.url}:play`"
										indeterminate
										size="13"
										width="2"
									/>
									<UiIcon v-else :icon="mdiPlay" size="14" />
									<span class="vod-ep-name">{{ ep.name }}</span>
								</button>
								<button
									type="button"
									class="vod-ep-queue-btn"
									:title="t('vod-browser.add-to-queue')"
									:aria-label="t('vod-browser.add-to-queue')"
									:disabled="
										ep.kind === 'unsupported' || playingEpisodeKey !== ''
									"
									:data-cy="`vod-ep-queue-${idx}`"
									@click="playOrQueueEpisode(ep, false)"
								>
									<UiIcon :icon="mdiPlus" size="14" />
								</button>
							</div>
						</div>
					</div>

					<div v-else class="vod-empty-inline">
						{{ t("vod-browser.no-lines") }}
					</div>
				</template>
			</div>

			<!-- VIEW 3: MAIN SEARCH & RESULTS -->
			<div v-else class="vod-body vod-search-view" data-cy="vod-search-panel">
				<div class="vod-search-bar">
					<UiInput
						v-model="searchQuery"
						variant="outlined"
						density="comfortable"
						hide-details
						clearable
						:placeholder="t('vod-browser.search-placeholder')"
						:prepend-inner-icon="mdiMagnify"
						data-cy="vod-search-input"
						@keydown.enter="runSearch()"
					/>
					<UiButton
						color="primary"
						variant="flat"
						:loading="searching"
						:disabled="!searchQuery.trim() || enabledSources.length === 0 || searching"
						data-cy="vod-search-submit"
						@click="runSearch()"
					>
						{{ t("vod-browser.search-action") }}
					</UiButton>
				</div>

				<div class="vod-search-options">
					<label class="vod-inline-switch">
						<input
							v-model="groupSameTitle"
							type="checkbox"
							data-cy="vod-group-toggle"
						/>
						<span>{{ t("vod-browser.group-same-title") }}</span>
					</label>
					<label v-if="m3u8ProxyEnabled" class="vod-inline-switch">
						<input type="checkbox" :checked="filterAds" @change="onToggleFilterAds" />
						<span>{{ t("vod-browser.filter-ads-label") }}</span>
					</label>
				</div>

				<!-- Recent search chips -->
				<div v-if="searchHistory.length > 0 && !hasSearched" class="vod-history-strip">
					<span class="vod-strip-label">{{ t("vod-browser.recent-searches") }}</span>
					<button
						v-for="term in searchHistory"
						:key="term"
						type="button"
						class="vod-chip-btn"
						@click="searchFromHistory(term)"
					>
						{{ term }}
					</button>
					<UiButton size="x-small" variant="text" @click="onClearHistory">
						{{ t("vod-browser.clear-history") }}
					</UiButton>
				</div>

				<!-- Source status pills after search -->
				<div
					v-if="sourceStatuses.length > 0"
					class="vod-status-strip"
					data-cy="vod-status-strip"
				>
					<span
						v-for="st in sourceStatuses"
						:key="st.sourceKey"
						class="vod-probe-pill"
						:class="st.ok ? 'is-ok' : 'is-bad'"
						:title="st.errorMessage || ''"
					>
						{{
							st.ok
								? `${st.sourceName} · ${st.count}条 · ${st.latencyMs}ms`
								: `${st.sourceName} · ${shortStatusError(st)}`
						}}
					</span>
				</div>

				<!-- No sources onboarding -->
				<div v-if="allSources.length === 0" class="vod-empty-hero" data-cy="vod-no-sources">
					<UiIcon :icon="mdiTelevisionPlay" size="42" />
					<h3>{{ t("vod-browser.empty-title") }}</h3>
					<p>{{ t("vod-browser.empty-desc") }}</p>
					<UiButton
						color="primary"
						variant="flat"
						:prepend-icon="mdiTuneVariant"
						data-cy="vod-goto-sources"
						@click="activeView = 'sources'"
					>
						{{ t("vod-browser.setup-sources") }}
					</UiButton>
				</div>

				<div v-else-if="searching" class="vod-loading-state" data-cy="vod-search-loading">
					<UiSpinner indeterminate size="28" />
					<span>{{ t("vod-browser.searching") }}</span>
				</div>

				<div
					v-else-if="hasSearched && displayedGroups.length === 0"
					class="vod-empty-inline"
					data-cy="vod-no-results"
				>
					{{ t("vod-browser.no-results") }}
				</div>

				<div
					v-else-if="displayedGroups.length > 0"
					class="vod-poster-grid"
					data-cy="vod-results-grid"
				>
					<button
						v-for="group in displayedGroups"
						:key="group.groupKey"
						type="button"
						class="vod-poster-card"
						:data-cy="`vod-card-${group.items[0].sourceKey}-${group.items[0].id}`"
						@click="openDetailGroup(group)"
					>
						<div class="vod-poster-wrap">
							<img
								v-if="group.poster"
								:src="group.poster"
								:alt="group.name"
								loading="lazy"
								referrerpolicy="no-referrer"
							/>
							<div v-else class="vod-poster-fallback">
								<UiIcon :icon="mdiMovieOpenOutline" size="28" />
							</div>
							<span v-if="group.remarks" class="vod-card-remarks">{{
								group.remarks
							}}</span>
							<span class="vod-card-source">
								{{
									group.items.length > 1
										? t("vod-browser.multi-source-badge", {
												count: group.items.length,
											})
										: group.items[0].sourceName
								}}
							</span>
						</div>
						<div class="vod-card-info">
							<span class="vod-card-title">{{ group.name }}</span>
							<span class="vod-card-sub">
								{{
									[group.year, group.typeName || group.area]
										.filter(Boolean)
										.join(" · ")
								}}
							</span>
						</div>
					</button>
				</div>
			</div>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import {
	mdiArrowLeft,
	mdiClose,
	mdiCloudDownloadOutline,
	mdiDeleteOutline,
	mdiMagnify,
	mdiMovieOpenOutline,
	mdiPlay,
	mdiPlaylistPlus,
	mdiPlus,
	mdiSpeedometer,
	mdiSwapVertical,
	mdiTelevisionPlay,
	mdiTuneVariant,
} from "@mdi/js";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import { ToastStyle } from "@/models/toast";
import { useConnection } from "@/plugins/connection";
import { useRoomStore } from "@/store";
import { useRoomApi } from "@/util/roomapi";
import toast from "@/util/toast";
import {
	buildVodVideoAdd,
	clearVodSearchHistory,
	fetchServerVodSources,
	fetchVodDetail,
	groupVodSearchResults,
	importVodConfig,
	loadLocalVodSources,
	loadVodFilterAdsPref,
	loadVodSearchHistory,
	mergeVodSources,
	probeVodSources,
	pushVodSearchHistory,
	resolveVodPlayUrl,
	saveLocalVodSources,
	saveVodFilterAdsPref,
	searchVodSources,
	type VodDetail,
	type VodGroupedResult,
	type VodPlayEpisode,
	type VodPlayEpisodeKind,
	type VodProbeResult,
	type VodRepoEntry,
	type VodSearchItem,
	type VodSkippedSource,
	type VodSource,
	type VodSourceSearchStatus,
} from "@/util/vod";

const HTTP_URL_RE = /^https?:\/\//i;

const props = defineProps<{
	modelValue: boolean;
	initialQuery?: string;
}>();

const emit = defineEmits<{
	(e: "update:modelValue", value: boolean): void;
	(e: "added"): void;
}>();

const { t } = useI18n();
const roomStore = useRoomStore();
const roomapi = useRoomApi(useConnection());

const isOpen = computed({
	get: () => props.modelValue,
	set: val => emit("update:modelValue", val),
});

const managedSources = ref<VodSource[]>([]);
const localSources = ref<VodSource[]>(loadLocalVodSources());
const m3u8ProxyEnabled = ref(true);
const activeView = ref<"search" | "sources">("search");
const errorMessage = ref("");

const allSources = computed<VodSource[]>(() => [...managedSources.value, ...localSources.value]);
const enabledSources = computed<VodSource[]>(() =>
	allSources.value.filter(s => s.enabled && s.searchable !== false),
);

// Import & Source manager state
const importInput = ref("");
const importing = ref(false);
const pendingRepos = ref<VodRepoEntry[]>([]);
const selectedRepoIndices = ref<number[]>([]);
const lastSkipped = ref<VodSkippedSource[]>([]);
const probing = ref(false);
const probeMap = ref<Record<string, VodProbeResult>>({});

// Search state
const searchQuery = ref("");
const searching = ref(false);
const hasSearched = ref(false);
const groupSameTitle = ref(true);
const filterAds = ref(loadVodFilterAdsPref());
const searchHistory = ref<string[]>(loadVodSearchHistory());
const rawResults = ref<VodSearchItem[]>([]);
const sourceStatuses = ref<VodSourceSearchStatus[]>([]);

// Detail / Episode state
const activeDetailGroup = ref<VodGroupedResult | null>(null);
const activeDetailItem = ref<VodSearchItem | null>(null);
const loadingDetail = ref(false);
const detail = ref<VodDetail | null>(null);
const selectedLineFlag = ref("");
const reverseEpisodes = ref(false);
const playingEpisodeKey = ref("");
const batchQueueing = ref(false);

const displayedGroups = computed<VodGroupedResult[]>(() => {
	if (groupSameTitle.value) {
		return groupVodSearchResults(rawResults.value);
	}
	return rawResults.value.map(item => ({
		groupKey: `${item.sourceKey}:${item.id}`,
		name: item.name,
		poster: item.poster,
		remarks: item.remarks,
		year: item.year,
		area: item.area,
		typeName: item.typeName,
		items: [item],
	}));
});

const selectedLine = computed(() => {
	const lines = detail.value?.lines ?? [];
	return lines.find(l => l.flag === selectedLineFlag.value) ?? lines[0] ?? null;
});

const displayedEpisodes = computed<VodPlayEpisode[]>(() => {
	const eps = selectedLine.value?.episodes ?? [];
	return reverseEpisodes.value ? [...eps].reverse() : eps;
});

function extractAxiosMessage(err: unknown, fallback: string): string {
	const respErr = (err as { response?: { data?: { error?: { message?: unknown } } } })?.response
		?.data?.error?.message;
	if (typeof respErr === "string" && respErr.trim()) {
		return respErr;
	}
	return err instanceof Error && err.message ? err.message : fallback;
}

async function refreshServerSources(): Promise<void> {
	try {
		const data = await fetchServerVodSources();
		managedSources.value = data.managed;
		m3u8ProxyEnabled.value = data.m3u8ProxyEnabled;
	} catch {
		// Server managed sources are optional; local browser sources still work.
	}
}

onMounted(() => {
	void refreshServerSources();
});

watch(
	() => props.modelValue,
	open => {
		if (!open) {
			return;
		}
		if (props.initialQuery && props.initialQuery.trim()) {
			searchQuery.value = props.initialQuery.trim();
			activeView.value = "search";
			activeDetailGroup.value = null;
			if (enabledSources.value.length > 0) {
				void runSearch();
			}
		}
	},
	{ immediate: true },
);

function toggleSourcesView(): void {
	errorMessage.value = "";
	if (activeView.value === "sources") {
		activeView.value = "search";
	} else {
		activeDetailGroup.value = null;
		activeView.value = "sources";
	}
}

function onToggleFilterAds(event: Event): void {
	const checked = (event.target as HTMLInputElement).checked;
	filterAds.value = checked;
	saveVodFilterAdsPref(checked);
}

function toggleRepoIndex(index: number): void {
	if (selectedRepoIndices.value.includes(index)) {
		selectedRepoIndices.value = selectedRepoIndices.value.filter(i => i !== index);
	} else {
		selectedRepoIndices.value = [...selectedRepoIndices.value, index];
	}
}

function selectAllRepos(): void {
	selectedRepoIndices.value = pendingRepos.value.map(r => r.index);
}

async function submitImport(repoIndices?: number[]): Promise<void> {
	const raw = importInput.value.trim();
	if (!raw || importing.value) {
		return;
	}
	importing.value = true;
	errorMessage.value = "";
	try {
		const isUrl = HTTP_URL_RE.test(raw);
		const result = await importVodConfig({
			...(isUrl ? { url: raw } : { rawText: raw }),
			...(repoIndices && repoIndices.length > 0 ? { repoIndices } : {}),
		});
		lastSkipped.value = result.skipped ?? [];
		if (result.kind === "repos" && result.repos.length > 0) {
			pendingRepos.value = result.repos;
			selectedRepoIndices.value = result.repos.slice(0, 3).map(r => r.index);
			return;
		}
		pendingRepos.value = [];
		selectedRepoIndices.value = [];
		if (result.sites.length === 0) {
			errorMessage.value =
				result.skipped.length > 0
					? t("vod-browser.import-no-web-cms", { skipped: result.skipped.length })
					: t("vod-browser.import-empty");
			return;
		}
		const before = localSources.value.length;
		const merged = mergeVodSources(localSources.value, result.sites);
		localSources.value = merged;
		saveLocalVodSources(merged);
		const added = merged.length - before;
		importInput.value = "";
		toast.add({
			style: ToastStyle.Success,
			content: t("vod-browser.import-success", { added, total: result.sites.length }),
			duration: 3500,
		});
		activeView.value = "search";
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.import-failed"));
	} finally {
		importing.value = false;
	}
}

function toggleSourceEnabled(source: VodSource): void {
	source.enabled = !source.enabled;
	if (!source.managed) {
		saveLocalVodSources(localSources.value);
	}
}

function removeLocalSource(key: string): void {
	localSources.value = localSources.value.filter(s => s.key !== key);
	saveLocalVodSources(localSources.value);
}

function clearLocalSources(): void {
	localSources.value = [];
	saveLocalVodSources([]);
	probeMap.value = {};
}

async function probeAllSources(): Promise<void> {
	if (probing.value || allSources.value.length === 0) {
		return;
	}
	probing.value = true;
	errorMessage.value = "";
	try {
		const results = await probeVodSources(allSources.value);
		const next: Record<string, VodProbeResult> = { ...probeMap.value };
		for (const item of results) {
			next[item.sourceKey] = item;
		}
		probeMap.value = next;
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.probe-failed"));
	} finally {
		probing.value = false;
	}
}

async function runSearch(): Promise<void> {
	const query = searchQuery.value.trim();
	if (!query || searching.value) {
		return;
	}
	if (enabledSources.value.length === 0) {
		activeView.value = "sources";
		return;
	}
	searching.value = true;
	hasSearched.value = true;
	activeDetailGroup.value = null;
	errorMessage.value = "";
	searchHistory.value = pushVodSearchHistory(query);
	try {
		const res = await searchVodSources(query, enabledSources.value);
		rawResults.value = res.results ?? [];
		sourceStatuses.value = res.sourceStatuses ?? [];
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.search-failed"));
	} finally {
		searching.value = false;
	}
}

function searchFromHistory(term: string): void {
	searchQuery.value = term;
	void runSearch();
}

function onClearHistory(): void {
	clearVodSearchHistory();
	searchHistory.value = [];
}

function shortStatusError(status: VodSourceSearchStatus): string {
	switch (status.errorCode) {
		case "cms-html":
			return t("vod-browser.err-html");
		case "cms-no-search":
			return t("vod-browser.err-no-search");
		case "cms-unreachable":
			return t("vod-browser.err-unreachable");
		default:
			return t("vod-browser.err-failed");
	}
}

function lineKindBadge(kind: VodPlayEpisodeKind): string {
	switch (kind) {
		case "hls":
			return "HLS";
		case "direct":
			return "MP4";
		case "derived-hls":
			return "云播HLS";
		default:
			return t("vod-browser.unsupported-badge");
	}
}

function findSourceForItem(item: VodSearchItem): VodSource | undefined {
	const hit = allSources.value.find(s => s.key === item.sourceKey);
	if (hit) {
		return hit;
	}
	if (item.sourceApi) {
		return {
			key: item.sourceKey,
			name: item.sourceName,
			api: item.sourceApi,
			enabled: true,
		};
	}
	return undefined;
}

function openDetailGroup(group: VodGroupedResult): void {
	activeDetailGroup.value = group;
	reverseEpisodes.value = false;
	const first = group.items[0];
	if (first) {
		void loadDetailForItem(first);
	}
}

function closeDetail(): void {
	activeDetailGroup.value = null;
	activeDetailItem.value = null;
	detail.value = null;
	errorMessage.value = "";
}

async function loadDetailForItem(item: VodSearchItem): Promise<void> {
	const source = findSourceForItem(item);
	if (!source) {
		errorMessage.value = t("vod-browser.source-missing");
		return;
	}
	activeDetailItem.value = item;
	loadingDetail.value = true;
	detail.value = null;
	errorMessage.value = "";
	try {
		const loaded = await fetchVodDetail(source, item.id);
		detail.value = loaded;
		const preferred = loaded.lines.find(l => l.playable) ?? loaded.lines[0];
		selectedLineFlag.value = preferred?.flag ?? "";
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.detail-failed"));
	} finally {
		loadingDetail.value = false;
	}
}

async function playOrQueueEpisode(episode: VodPlayEpisode, playNow: boolean): Promise<void> {
	if (!detail.value || !selectedLine.value || episode.kind === "unsupported") {
		return;
	}
	const key = `${episode.url}:${playNow ? "play" : "queue"}`;
	if (playingEpisodeKey.value) {
		return;
	}
	playingEpisodeKey.value = key;
	errorMessage.value = "";
	try {
		const resolved = await resolveVodPlayUrl(
			episode.url,
			selectedLine.value.flag,
			filterAds.value,
		);
		const video = buildVodVideoAdd(
			detail.value,
			selectedLine.value,
			episode,
			resolved,
			filterAds.value && m3u8ProxyEnabled.value,
		);
		if (playNow) {
			roomapi.playNow(video);
			isOpen.value = false;
		} else {
			await API.post(`/room/${roomStore.name}/queue`, video);
		}
		toast.add({
			style: ToastStyle.Success,
			content: t(playNow ? "vod-browser.play-requested" : "vod-browser.added-to-queue"),
			duration: 3000,
		});
		emit("added");
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.play-failed"));
	} finally {
		playingEpisodeKey.value = "";
	}
}

async function queueFromIndex(startIdx: number): Promise<void> {
	if (!detail.value || !selectedLine.value || batchQueueing.value) {
		return;
	}
	const list = displayedEpisodes.value
		.slice(startIdx)
		.filter(ep => ep.kind !== "unsupported")
		.slice(0, 20);
	if (list.length === 0) {
		return;
	}
	batchQueueing.value = true;
	errorMessage.value = "";
	let addedCount = 0;
	try {
		for (const ep of list) {
			const resolved = await resolveVodPlayUrl(
				ep.url,
				selectedLine.value.flag,
				filterAds.value,
			);
			const video = buildVodVideoAdd(
				detail.value,
				selectedLine.value,
				ep,
				resolved,
				filterAds.value && m3u8ProxyEnabled.value,
			);
			await API.post(`/room/${roomStore.name}/queue`, video);
			addedCount += 1;
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("vod-browser.batch-added", { count: addedCount }),
			duration: 3500,
		});
		emit("added");
	} catch (err) {
		errorMessage.value = extractAxiosMessage(err, t("vod-browser.play-failed"));
	} finally {
		batchQueueing.value = false;
	}
}
</script>

<style scoped lang="scss">
.vod-dialog-card {
	display: flex;
	flex-direction: column;
	max-height: 86vh;
	overflow: hidden;
}

.vod-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 14px 18px;
}

.vod-header-left {
	display: flex;
	align-items: center;
	gap: 12px;
	min-width: 0;
}

.vod-brand-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 36px;
	height: 36px;
	border-radius: 10px;
	background: color-mix(in srgb, var(--primary) 16%, transparent);
	color: var(--primary);
	flex-shrink: 0;
}

.vod-header-titles {
	display: flex;
	flex-direction: column;
	min-width: 0;
}

.vod-title {
	margin: 0;
	font-size: 16px;
	font-weight: 600;
	line-height: 1.25;
}

.vod-subtitle {
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-header-actions {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-shrink: 0;
}

.vod-alert {
	margin: 12px 18px 0;
}

.vod-body {
	flex: 1 1 auto;
	overflow-y: auto;
	overscroll-behavior: contain;
	padding: 16px 18px 20px;
	display: flex;
	flex-direction: column;
	gap: 14px;
}

.vod-search-bar {
	display: grid;
	grid-template-columns: 1fr auto;
	gap: 10px;
	align-items: center;
}

.vod-search-options {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 16px;
}

.vod-inline-switch {
	display: inline-flex;
	align-items: center;
	gap: 7px;
	font-size: 13px;
	color: var(--muted-foreground);
	cursor: pointer;
	user-select: none;
}

.vod-history-strip,
.vod-status-strip,
.vod-provider-strip {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}

.vod-strip-label {
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-chip-btn {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 5px 11px;
	border-radius: 999px;
	border: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 80%, transparent);
	color: var(--foreground);
	font-size: 12px;
	cursor: pointer;
	transition:
		border-color 0.15s ease,
		background-color 0.15s ease;
}

.vod-chip-btn:hover,
.vod-chip-btn.is-active {
	border-color: var(--primary);
	background: color-mix(in srgb, var(--primary) 14%, transparent);
}

.vod-chip-sub {
	opacity: 0.7;
	font-size: 11px;
}

.vod-probe-pill {
	display: inline-flex;
	align-items: center;
	padding: 3px 9px;
	border-radius: 999px;
	font-size: 11px;
	border: 1px solid var(--line);
}

.vod-probe-pill.is-ok {
	color: var(--success, #4ade80);
	border-color: color-mix(in srgb, var(--success, #4ade80) 40%, transparent);
	background: color-mix(in srgb, var(--success, #4ade80) 10%, transparent);
}

.vod-probe-pill.is-bad {
	color: var(--warning, #fbbf24);
	border-color: color-mix(in srgb, var(--warning, #fbbf24) 40%, transparent);
	background: color-mix(in srgb, var(--warning, #fbbf24) 10%, transparent);
}

.vod-empty-hero {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	text-align: center;
	gap: 10px;
	padding: 42px 20px;
	color: var(--muted-foreground);
}

.vod-empty-hero h3 {
	margin: 0;
	color: var(--foreground);
	font-size: 16px;
}

.vod-empty-hero p {
	margin: 0;
	max-width: 460px;
	font-size: 13px;
	line-height: 1.5;
}

.vod-loading-state,
.vod-empty-inline {
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 10px;
	padding: 32px 16px;
	color: var(--muted-foreground);
	font-size: 13px;
}

.vod-poster-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(136px, 1fr));
	gap: 14px;
}

.vod-poster-card {
	display: flex;
	flex-direction: column;
	text-align: left;
	padding: 0;
	border: 1px solid var(--line);
	border-radius: 12px;
	overflow: hidden;
	background: color-mix(in srgb, var(--surface) 85%, transparent);
	color: var(--foreground);
	cursor: pointer;
	transition:
		transform 0.16s ease,
		border-color 0.16s ease;
}

.vod-poster-card:hover {
	transform: translateY(-2px);
	border-color: var(--primary);
}

.vod-poster-wrap {
	position: relative;
	aspect-ratio: 2 / 3;
	width: 100%;
	background: color-mix(in srgb, var(--background) 85%, var(--surface));
	overflow: hidden;
}

.vod-poster-wrap img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.vod-poster-fallback {
	width: 100%;
	height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	color: var(--muted-foreground);
}

.vod-card-remarks {
	position: absolute;
	right: 6px;
	bottom: 6px;
	max-width: calc(100% - 12px);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	padding: 2px 6px;
	border-radius: 6px;
	background: rgba(10, 12, 16, 0.8);
	color: #f4f6fa;
	font-size: 11px;
}

.vod-card-source {
	position: absolute;
	left: 6px;
	top: 6px;
	max-width: calc(100% - 12px);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	padding: 2px 6px;
	border-radius: 6px;
	background: rgba(12, 16, 24, 0.78);
	color: #cbd5e1;
	font-size: 10px;
}

.vod-card-info {
	display: flex;
	flex-direction: column;
	gap: 3px;
	padding: 8px 9px 10px;
}

.vod-card-title {
	font-size: 13px;
	font-weight: 500;
	line-height: 1.3;
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.vod-card-sub {
	font-size: 11px;
	color: var(--muted-foreground);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

/* Sources manager */
.vod-import-card {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 14px;
	border-radius: 12px;
	border: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 70%, transparent);
}

.vod-section-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	flex-wrap: wrap;
}

.vod-section-title {
	margin: 0;
	font-size: 14px;
	font-weight: 600;
}

.vod-section-hint {
	margin: 4px 0 0;
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-import-row {
	display: grid;
	grid-template-columns: 1fr auto;
	gap: 10px;
	align-items: start;
}

.vod-repo-picker {
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding-top: 8px;
	border-top: 1px solid var(--line);
}

.vod-repo-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	flex-wrap: wrap;
	font-size: 13px;
}

.vod-repo-tools,
.vod-source-tools,
.vod-episode-tools {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-wrap: wrap;
}

.vod-repo-grid {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.vod-repo-chip {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 5px 10px;
	border-radius: 8px;
	border: 1px solid var(--line);
	font-size: 12px;
	cursor: pointer;
}

.vod-repo-chip.is-selected {
	border-color: var(--primary);
	background: color-mix(in srgb, var(--primary) 12%, transparent);
}

.vod-skipped-box {
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-skipped-list {
	margin: 6px 0 0;
	padding-left: 18px;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.vod-skipped-reason {
	margin-left: 6px;
	opacity: 0.8;
}

.vod-source-rows {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.vod-source-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	padding: 10px 12px;
	border-radius: 10px;
	border: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 60%, transparent);
}

.vod-source-toggle {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
	flex: 1;
	cursor: pointer;
}

.vod-source-meta {
	display: flex;
	flex-direction: column;
	min-width: 0;
	gap: 2px;
}

.vod-source-name-line {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-wrap: wrap;
}

.vod-source-name {
	font-size: 13px;
	font-weight: 500;
}

.vod-source-api {
	font-size: 11px;
	color: var(--muted-foreground);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.vod-source-row-right {
	display: flex;
	align-items: center;
	gap: 6px;
	flex-shrink: 0;
}

.vod-pill {
	display: inline-flex;
	align-items: center;
	padding: 2px 7px;
	border-radius: 999px;
	font-size: 11px;
	border: 1px solid var(--line);
	color: var(--muted-foreground);
}

.vod-pill-managed,
.vod-pill-accent {
	color: var(--primary);
	border-color: color-mix(in srgb, var(--primary) 45%, transparent);
	background: color-mix(in srgb, var(--primary) 12%, transparent);
}

/* Detail panel */
.vod-detail-topbar {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 10px;
	flex-wrap: wrap;
}

.vod-hero {
	display: grid;
	grid-template-columns: 120px 1fr;
	gap: 16px;
}

.vod-hero-poster {
	aspect-ratio: 2 / 3;
	border-radius: 10px;
	overflow: hidden;
	border: 1px solid var(--line);
	background: var(--surface);
}

.vod-hero-poster img {
	width: 100%;
	height: 100%;
	object-fit: cover;
	display: block;
}

.vod-hero-info {
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-width: 0;
}

.vod-hero-title {
	margin: 0;
	font-size: 18px;
	font-weight: 600;
}

.vod-hero-tags {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.vod-hero-cast {
	margin: 0;
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-hero-desc {
	margin: 0;
	font-size: 13px;
	line-height: 1.5;
	color: var(--muted-foreground);
	display: -webkit-box;
	-webkit-line-clamp: 4;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.vod-lines-section {
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.vod-line-pills {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.vod-line-pill {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 6px 12px;
	border-radius: 999px;
	border: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 75%, transparent);
	color: var(--foreground);
	font-size: 12px;
	cursor: pointer;
}

.vod-line-pill.is-active {
	border-color: var(--primary);
	background: color-mix(in srgb, var(--primary) 16%, transparent);
}

.vod-line-pill.is-unsupported {
	opacity: 0.55;
}

.vod-line-kind {
	font-size: 10px;
	padding: 1px 5px;
	border-radius: 4px;
	background: color-mix(in srgb, var(--primary) 18%, transparent);
}

.vod-line-count {
	font-size: 11px;
	color: var(--muted-foreground);
}

.vod-unsupported-banner {
	padding: 10px 12px;
	border-radius: 8px;
	border: 1px solid var(--line);
	font-size: 12px;
	color: var(--muted-foreground);
}

.vod-episode-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(132px, 1fr));
	gap: 8px;
}

.vod-episode-cell {
	display: grid;
	grid-template-columns: 1fr auto;
	border: 1px solid var(--line);
	border-radius: 8px;
	overflow: hidden;
	background: color-mix(in srgb, var(--surface) 75%, transparent);
}

.vod-episode-cell.is-disabled {
	opacity: 0.45;
}

.vod-ep-play-btn,
.vod-ep-queue-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	border: 0;
	background: transparent;
	color: var(--foreground);
	cursor: pointer;
	padding: 8px 8px;
	font-size: 12px;
}

.vod-ep-play-btn {
	justify-content: flex-start;
	min-width: 0;
}

.vod-ep-play-btn:hover:not(:disabled),
.vod-ep-queue-btn:hover:not(:disabled) {
	background: color-mix(in srgb, var(--primary) 14%, transparent);
}

.vod-ep-queue-btn {
	border-left: 1px solid var(--line);
	padding: 8px 9px;
}

.vod-ep-name {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

@media (max-width: 640px) {
	.vod-import-row {
		grid-template-columns: 1fr;
	}
	.vod-hero {
		grid-template-columns: 88px 1fr;
		gap: 12px;
	}
	.vod-poster-grid {
		grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
		gap: 10px;
	}
}
</style>
