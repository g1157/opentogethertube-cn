<template>
	<!-- The search drills down inside the page's fixed height: results first, then the
			     episode list of the picked show, then back to the sources. -->
	<div v-if="searchView" class="danmaku-page danmaku-search-view">
		<div class="danmaku-search-view-head">
			<v-btn size="x-small" variant="text" @click="searchBack" data-cy="danmaku-search-back">
				{{ $t("room.danmaku.back") }}
			</v-btn>
			<span class="danmaku-search-view-title" :title="searchTitle">{{ searchTitle }}</span>
			<v-progress-circular
				v-if="searchBusy"
				size="14"
				width="2"
				indeterminate
				color="primary"
			/>
		</div>
		<div class="danmaku-search-body">
			<template v-if="searchView.step === 'results'">
				<v-list
					v-if="searchView.source === 'girigiri' && girigiriResults.length"
					density="compact"
					class="danmaku-search-results"
				>
					<v-list-item
						v-for="item in girigiriResults"
						:key="item.id"
						:title="item.name"
						data-cy="danmaku-search-result"
						@click="selectGirigiriShow(item)"
					/>
				</v-list>
				<v-list
					v-else-if="searchView.source === 'danmu' && results.length"
					density="compact"
					class="danmaku-search-results"
				>
					<v-list-item
						v-for="item in results"
						:key="String(item.animeId)"
						:title="item.title"
						:subtitle="item.source"
						data-cy="danmaku-search-result"
						@click="selectAnime(item)"
					/>
				</v-list>
			</template>
			<template v-else>
				<v-list
					v-if="searchView.source === 'danmu'"
					density="compact"
					class="danmaku-search-results"
				>
					<v-list-item
						v-for="episode in episodes"
						:key="String(episode.episodeId)"
						:title="episode.title"
						data-cy="danmaku-search-episode"
						@click="bindEpisode(episode)"
					/>
				</v-list>
				<div v-else class="danmaku-search-results danmaku-episodes">
					<div v-for="line in girigiriLines" :key="line.line" class="danmaku-line">
						<div class="danmaku-line-label">
							{{ $t("room.danmaku.girigiri-line", { n: line.line }) }}
						</div>
						<div class="danmaku-line-chips">
							<v-btn
								v-for="episode in line.episodes"
								:key="episode.number"
								size="x-small"
								variant="tonal"
								:data-cy="`danmaku-girigiri-ep-${line.line}-${episode.number}`"
								@click="bindGirigiriEpisode(line, episode)"
							>
								{{
									$t("room.danmaku.girigiri-episode", {
										n: episode.number,
									})
								}}
							</v-btn>
						</div>
					</div>
				</div>
			</template>
			<div v-if="searchEmpty && !searchBusy" class="danmaku-search-empty">
				{{ searchEmptyText }}
			</div>
		</div>
	</div>
	<div v-else class="danmaku-page danmaku-sources">
		<div class="danmaku-row">
			<span class="danmaku-row-label">{{ $t("room.danmaku.binding-title") }}</span>
			<span v-if="sourceLabel" class="danmaku-match-label" :title="sourceLabel">{{
				sourceLabel
			}}</span>
			<span v-else class="danmaku-match-label danmaku-match-empty">
				{{ $t("room.danmaku.not-bound") }}
			</span>
			<span
				class="danmaku-count"
				:title="$t('room.danmaku.loaded')"
				data-cy="danmaku-loaded-count"
				>{{ $t("room.danmaku.loaded-count", { count: loadedCount }) }}</span
			>
			<v-btn
				v-if="canClear"
				size="x-small"
				variant="text"
				@click="clearBinding"
				data-cy="danmaku-unbind"
			>
				{{ $t("room.danmaku.unbind") }}
			</v-btn>
		</div>
		<div v-if="matching" class="danmaku-row danmaku-match-pending" data-cy="danmaku-matching">
			<v-progress-circular size="12" width="2" indeterminate color="primary" />
			<span class="danmaku-match-label">
				{{ $t("room.danmaku.matching", { query: matchQuery ?? "" }) }}
			</span>
		</div>
		<div v-if="hasSource" class="danmaku-row danmaku-slider-row">
			<span class="danmaku-row-label">{{ $t("room.danmaku.offset") }}</span>
			<v-slider
				v-model="offsetSeconds"
				:min="-60"
				:max="60"
				:step="0.5"
				color="primary"
				density="compact"
				hide-details
				class="danmaku-inline-slider"
				data-cy="danmaku-offset"
			/>
			<v-text-field
				v-model="offsetInput"
				type="number"
				:step="0.5"
				:min="-60"
				:max="60"
				suffix="s"
				density="compact"
				variant="outlined"
				hide-details
				class="danmaku-offset-field"
				data-cy="danmaku-offset-input"
				@change="commitOffsetInput"
			/>
			<v-btn
				icon
				size="x-small"
				variant="text"
				:disabled="offsetSeconds === 0"
				:aria-label="$t('room.danmaku.offset-reset')"
				data-cy="danmaku-offset-reset"
				@click="resetOffset"
			>
				<v-icon :icon="mdiRestore" />
			</v-btn>
		</div>
		<div class="danmaku-section">
			<div class="danmaku-section-title">girigiri</div>
			<div class="danmaku-search-inline">
				<v-text-field
					v-model="girigiriKeyword"
					density="compact"
					variant="outlined"
					hide-details
					class="danmaku-slim-field"
					:placeholder="$t('room.danmaku.girigiri-placeholder')"
					data-cy="danmaku-girigiri-input"
					@keyup.enter="runGirigiriSearch"
				/>
				<v-btn
					size="x-small"
					variant="tonal"
					:loading="girigiriSearching"
					@click="runGirigiriSearch"
				>
					{{ $t("room.danmaku.search-action") }}
				</v-btn>
			</div>
		</div>
		<div class="danmaku-section">
			<div class="danmaku-section-title">danmu_api</div>
			<v-text-field
				v-model="danmakuApiBase"
				density="compact"
				variant="outlined"
				hide-details
				class="danmaku-slim-field"
				:placeholder="$t('room.danmaku.api-base-placeholder')"
				data-cy="danmaku-api-base"
			/>
			<div class="danmaku-search-inline">
				<v-text-field
					v-model="keyword"
					density="compact"
					variant="outlined"
					hide-details
					class="danmaku-slim-field"
					:placeholder="$t('room.danmaku.search-placeholder')"
					data-cy="danmaku-search-input"
					@keyup.enter="runSearch"
				/>
				<v-btn
					size="x-small"
					variant="tonal"
					:loading="searching"
					:disabled="!danmakuApiBase || !currentVideoUrl"
					@click="runSearch"
				>
					{{ $t("room.danmaku.search-action") }}
				</v-btn>
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { mdiRestore } from "@mdi/js";
import type { RoomDanmakuSource } from "ott-common/models/types";
import { API } from "@/common-http";
import { ToastStyle } from "@/models/toast";
import { useSettingsStore, useRoomStore } from "@/store";
import toast from "@/util/toast";
import {
	fetchEpisodes,
	forgetBinding,
	getBinding,
	rememberBinding,
	searchAnime,
	type DanmakuEpisode,
	type DanmakuSearchResult,
} from "@/util/danmaku/danmu-api";
import {
	fetchGirigiriEpisodes,
	searchGirigiri,
	type GirigiriEpisode,
	type GirigiriLine,
	type GirigiriSearchResult,
} from "@/util/danmaku/girigiri-api";
import { findDanmakuProvider } from "@/util/danmaku/provider";
import { useDanmaku } from "../composables";

const { t } = useI18n();
const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const danmaku = useDanmaku();

const currentVideoUrl = computed(() => danmaku.currentVideoUrl.value);
/** Comments the layer actually loaded for the current video. */
const loadedCount = computed(() => danmaku.loadedCount.value);
/** Whether the automatic aggregator probe is running, and the query it is asking. */
const matching = computed(() => danmaku.matching.value);
const matchQuery = computed(() => danmaku.matchQuery.value);
/**
 * The self-hosted aggregator (danmu_api) needs a match before it can serve a track, so the
 * panel both carries its base URL and offers the manual match the automatic one falls back
 * from; girigiri's search lives above it. The binding belongs to the current video.
 */
const danmakuApiBase = computed({
	get: () => settingsStore.danmakuApiBase,
	set: value => settingsStore.update({ danmakuApiBase: value }),
});
const binding = computed(() => {
	const url = currentVideoUrl.value;
	return url ? getBinding(url) : null;
});

/** The room's shared source when it belongs to the video that is playing. */
const roomSourceForVideo = computed(() => {
	const source = roomStore.danmakuSource;
	if (!source || !currentVideoUrl.value || source.videoUrl !== currentVideoUrl.value) {
		return null;
	}
	return source;
});

/**
 * The URL rules' default track for this video — a girigiri direct link resolves to its
 * mirrored comment file with no matching step. It is what actually plays when nothing is
 * bound, so the panel shows it too; the first offset edit turns it into a local binding
 * (see the slider below) so the shift sticks.
 */
const urlMatched = computed(() => {
	const url = currentVideoUrl.value;
	if (!url || roomSourceForVideo.value || binding.value) {
		return null;
	}
	return findDanmakuProvider(url);
});

const urlMatchedLabel = computed(() => {
	const matched = urlMatched.value;
	if (!matched) {
		return "";
	}
	try {
		return `${matched.provider.id} · ${decodeURIComponent(new URL(matched.url).pathname)}`;
	} catch {
		return `${matched.provider.id} · ${matched.url}`;
	}
});

/** The track everyone is watching: the room's pick, this device's, or the URL-matched default. */
const sourceLabel = computed(
	() => roomSourceForVideo.value?.label ?? binding.value?.label ?? urlMatchedLabel.value,
);
const hasSource = computed(() => !!(roomSourceForVideo.value || binding.value || urlMatched.value));
/** Whether there is an explicit pick to clear; the URL-matched default is not clearable. */
const canClear = computed(() => !!(roomSourceForVideo.value || binding.value));

/**
 * Publishing is automatic — binding a track (or clearing one) updates the room's shared
 * source for everyone, with no separate "apply" step. The permission still governs it
 * (default: everyone), and a failure leaves this device's own binding in effect.
 */
async function publishRoomSource(source: RoomDanmakuSource | null) {
	try {
		await API.patch(`/room/${encodeURIComponent(roomStore.name)}`, {
			danmakuSource: source,
		});
	} catch (err) {
		console.error("Failed to update the room danmaku source", err);
		toast.add({
			style: ToastStyle.Error,
			content: t("room.danmaku.room-source-failed"),
			duration: 4000,
		});
	}
}

/** The slider writes the room's copy when the room owns the track, debounced. */
const offsetDraft = reactive<{ pending: number | null }>({ pending: null });
let offsetPublishTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleOffsetPublish() {
	clearTimeout(offsetPublishTimer);
	offsetPublishTimer = setTimeout(() => {
		offsetPublishTimer = undefined;
		const room = roomSourceForVideo.value;
		const pending = offsetDraft.pending;
		if (room && pending !== null) {
			void publishRoomSource({ ...room, offset: pending }).finally(() => {
				offsetDraft.pending = null;
			});
		} else {
			offsetDraft.pending = null;
		}
	}, 500);
}

/** Which search the page is showing, drilled down inside the page's fixed height. */
type SearchSource = "girigiri" | "danmu";
const searchView = ref<{ source: SearchSource; step: "results" | "episodes" } | null>(null);
const keyword = ref("");
const searching = ref(false);
const results = ref<DanmakuSearchResult[]>([]);
const episodes = ref<DanmakuEpisode[]>([]);
const selectedAnimeTitle = ref("");
const girigiriKeyword = ref("");
const girigiriSearching = ref(false);
const girigiriResults = ref<GirigiriSearchResult[]>([]);
const girigiriLines = ref<GirigiriLine[]>([]);
const girigiriShowTitle = ref("");
/** The last girigiri request could not reach the upstream, as opposed to finding nothing. */
const girigiriUnavailable = ref(false);

const searchBusy = computed(() => searching.value || girigiriSearching.value);
const searchTitle = computed(() => {
	const view = searchView.value;
	if (!view) {
		return "";
	}
	if (view.step === "episodes") {
		return view.source === "girigiri" ? girigiriShowTitle.value : selectedAnimeTitle.value;
	}
	return view.source === "girigiri" ? "girigiri" : "danmu_api";
});
const searchEmpty = computed(() => {
	const view = searchView.value;
	if (!view) {
		return false;
	}
	if (view.source === "girigiri") {
		return view.step === "results"
			? girigiriResults.value.length === 0
			: girigiriLines.value.length === 0;
	}
	return view.step === "results" ? results.value.length === 0 : episodes.value.length === 0;
});
const searchEmptyText = computed(() => {
	const girigiri = searchView.value?.source === "girigiri";
	if (!girigiri) {
		return t("room.danmaku.search-empty");
	}
	// A search that could not reach the source is not the same as a search that found
	// nothing; telling a viewer their title is wrong when the site is down wastes their time.
	return girigiriUnavailable.value
		? t("room.danmaku.girigiri-unavailable")
		: t("room.danmaku.girigiri-empty");
});

/** One search is shown at a time; closing it restores the sources page. */
function closeSearch() {
	searchView.value = null;
	results.value = [];
	episodes.value = [];
	selectedAnimeTitle.value = "";
	girigiriResults.value = [];
	girigiriLines.value = [];
	girigiriShowTitle.value = "";
}

function searchBack() {
	const view = searchView.value;
	if (!view) {
		return;
	}
	if (view.step === "episodes") {
		if (view.source === "girigiri") {
			clearGirigiriSelection();
		} else {
			clearAnimeSelection();
		}
		searchView.value = { source: view.source, step: "results" };
		return;
	}
	closeSearch();
}

async function runSearch() {
	clearAnimeSelection();
	results.value = [];
	searchView.value = { source: "danmu", step: "results" };
	searching.value = true;
	try {
		results.value = await searchAnime(keyword.value);
	} finally {
		searching.value = false;
	}
}

async function selectAnime(item: DanmakuSearchResult) {
	selectedAnimeTitle.value = item.title;
	episodes.value = [];
	searchView.value = { source: "danmu", step: "episodes" };
	searching.value = true;
	try {
		episodes.value = await fetchEpisodes(item.animeId);
	} finally {
		searching.value = false;
	}
}

function clearAnimeSelection() {
	selectedAnimeTitle.value = "";
	episodes.value = [];
}

function bindEpisode(episode: DanmakuEpisode) {
	const url = currentVideoUrl.value;
	if (!url) {
		return;
	}
	const label = [selectedAnimeTitle.value, episode.title].filter(Boolean).join(" · ");
	const offset = roomSourceForVideo.value?.offset ?? binding.value?.offset ?? 0;
	rememberBinding(url, {
		provider: "danmu-api",
		episodeId: episode.episodeId,
		label,
		offset,
	});
	// Binding publishes itself: the whole room follows this track.
	void publishRoomSource({
		videoUrl: url,
		provider: "danmu-api",
		episodeId: episode.episodeId,
		label,
		offset,
	});
	// The panel collapses back to its compact state; the keyword stays for the next episode.
	closeSearch();
}

async function runGirigiriSearch() {
	clearGirigiriSelection();
	girigiriResults.value = [];
	girigiriUnavailable.value = false;
	searchView.value = { source: "girigiri", step: "results" };
	girigiriSearching.value = true;
	try {
		const outcome = await searchGirigiri(girigiriKeyword.value);
		girigiriResults.value = outcome.results;
		girigiriUnavailable.value = outcome.status === "unavailable";
	} finally {
		girigiriSearching.value = false;
	}
}

async function selectGirigiriShow(item: GirigiriSearchResult) {
	girigiriShowTitle.value = item.name;
	girigiriLines.value = [];
	girigiriUnavailable.value = false;
	searchView.value = { source: "girigiri", step: "episodes" };
	girigiriSearching.value = true;
	try {
		const outcome = await fetchGirigiriEpisodes(item.id);
		girigiriLines.value = outcome.lines;
		girigiriUnavailable.value = outcome.status === "unavailable";
	} finally {
		girigiriSearching.value = false;
	}
}

function clearGirigiriSelection() {
	girigiriShowTitle.value = "";
	girigiriLines.value = [];
	girigiriUnavailable.value = false;
}

function bindGirigiriEpisode(line: GirigiriLine, episode: GirigiriEpisode) {
	const url = currentVideoUrl.value;
	if (!url) {
		return;
	}
	// A compact "show · line·episode" label: it sits in a small row and only has to
	// identify the pick, the details live in the search itself.
	const label = t("room.danmaku.girigiri-binding", {
		show: girigiriShowTitle.value,
		n: line.line,
		ep: episode.number,
	});
	const offset = roomSourceForVideo.value?.offset ?? binding.value?.offset ?? 0;
	rememberBinding(url, {
		provider: "girigiri",
		page: episode.page,
		label,
		offset,
	});
	// Binding publishes itself: the whole room follows this track.
	void publishRoomSource({
		videoUrl: url,
		provider: "girigiri",
		page: episode.page,
		label,
		offset,
	});
	closeSearch();
}

function clearBinding() {
	const url = currentVideoUrl.value;
	if (!url) {
		return;
	}
	forgetBinding(url);
	if (roomSourceForVideo.value) {
		// The room owns this video's track, so clearing it is a room-wide action too.
		void publishRoomSource(null);
	}
}

const offsetSeconds = computed({
	get: () => {
		if (offsetDraft.pending !== null) {
			return offsetDraft.pending;
		}
		return roomSourceForVideo.value?.offset ?? binding.value?.offset ?? 0;
	},
	set: next => {
		if (roomSourceForVideo.value) {
			// Dragging must feel instant; the room learns about it once the drag settles.
			offsetDraft.pending = Number(next);
			scheduleOffsetPublish();
			return;
		}
		const url = currentVideoUrl.value;
		if (!url) {
			return;
		}
		const current = binding.value;
		if (current) {
			rememberBinding(url, { ...current, offset: next });
			return;
		}
		const matched = urlMatched.value;
		if (matched && matched.provider.id === "girigiri") {
			// The URL-matched default has no binding yet; storing one (locally, never
			// published to the room) is what makes an edited offset stick.
			rememberBinding(url, {
				provider: "girigiri",
				url: matched.url,
				label: urlMatchedLabel.value,
				offset: next,
			});
		}
	},
});

/** The exact-value side of the offset control, sharing the slider's half-second grid. */
const offsetInput = ref("0");
watch(
	offsetSeconds,
	value => {
		offsetInput.value = String(value);
	},
	{ immediate: true },
);

function commitOffsetInput() {
	const parsed = Number.parseFloat(offsetInput.value);
	if (!Number.isFinite(parsed)) {
		offsetInput.value = String(offsetSeconds.value);
		return;
	}
	const snapped = Math.min(60, Math.max(-60, Math.round(parsed * 2) / 2));
	offsetInput.value = String(snapped);
	offsetSeconds.value = snapped;
}

function resetOffset() {
	offsetSeconds.value = 0;
}
</script>
