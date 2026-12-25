<template>
	<div class="video-add" data-player-shortcuts="off">
		<div class="add-preview-sheet">
			<UiTextarea
				:max-rows="5"
				clearable
				auto-grow
				variant="outlined"
				hide-details
				density="comfortable"
				rows="1"
				:label="$t(isEdgePreview ? 'edge-preview.add-label' : 'add-preview.label')"
				:placeholder="
					$t(
						isEdgePreview
							? 'edge-preview.add-placeholder'
							: searchEnabled
								? 'add-preview.placeholder'
								: 'add-preview.placeholder-no-search',
					)
				"
				v-model="inputAddPreview"
				@keydown="onInputAddPreviewKeyDown"
				@focus="onFocusHighlightText"
				:loading="isLoadingAddPreview"
				:prepend-inner-icon="mdiMagnify"
				color="primary"
				data-cy="add-preview-input"
			/>
			<div class="add-source-actions">
				<UiSelect
					v-if="showAdapterSelector"
					v-model="selectedAdapter"
					:disabled="isLoadingAddPreview"
					:items="adapterOptions"
					item-title="text"
					item-value="value"
					:label="$t('add-preview.adapter-selector.label')"
					density="compact"
					variant="outlined"
					class="adapter-select"
					hide-details
					data-cy="adapter-selector"
				/>
				<UiButton
					variant="text"
					:prepend-icon="mdiServerNetwork"
					class="emby-open"
					data-cy="emby-open"
					@click="showEmby = true"
				>
					{{ $t("emby-browser.open") }}
				</UiButton>
			</div>
		</div>
		<details v-if="!production" class="test-videos-container">
			<summary>{{ $t("add-preview.test-sources") }}</summary>
			<UiChipGroup v-model="selectedTestVideo" column mandatory>
				<UiRow>
					<UiCol
						v-for="(group, groupName) in testVideos"
						:key="groupName"
						cols="12"
						sm="6"
						md="4"
						lg="3"
					>
						<div class="video-group-title">{{ groupName }}</div>
						<UiChip
							v-for="(v, idx) in group"
							:key="`${groupName}-${idx}`"
							:value="`${groupName}-${idx}`"
							@click="inputAddPreview = v[1]"
							data-cy="test-video"
							color="primary"
							variant="outlined"
						>
							{{ v[0] }}
						</UiChip>
					</UiCol>
				</UiRow>
			</UiChipGroup>
		</details>
		<div v-if="videos.length > 0 || isLoadingAddAll || addAllSummary" class="add-all-area">
			<div class="add-all-row">
				<UiButton
					v-if="videos.length > 1"
					class="add-all"
					variant="tonal"
					color="primary"
					@click="addAllToQueue()"
					:loading="isLoadingAddAll"
					:disabled="isLoadingAddAll || isLoadingAddPreview"
					:prepend-icon="mdiPlus"
				>
					{{ $t("add-preview.add-all") }}
				</UiButton>
				<span class="add-all-capacity" data-cy="add-all-capacity">
					{{
						$t("add-preview.queue-capacity", {
							count: roomStore.queue.length,
							max: queueCapabilities.maxQueueItems,
							remaining: queueRemaining,
						})
					}}
				</span>
			</div>
			<div
				v-if="isLoadingAddAll"
				class="add-all-progress"
				role="status"
				data-cy="add-all-progress"
			>
				<UiSpinner size="16" width="2" indeterminate />
				<span>{{
					$t("add-preview.adding-progress", {
						done: addAllProgressDone,
						total: addAllProgressTotal,
					})
				}}</span>
				<UiButton
					variant="text"
					density="comfortable"
					data-cy="add-all-cancel"
					@click="cancelAddAll"
				>
					{{ $t("common.cancel") }}
				</UiButton>
			</div>
			<div v-if="addAllFailure" class="add-all-error" role="alert" data-cy="add-all-error">
				{{ addAllFailure }}
			</div>
			<div
				v-if="!isLoadingAddAll && showAddAllSummary"
				class="add-all-summary"
				role="status"
				data-cy="add-all-summary"
			>
				{{ addAllSummaryText }}
			</div>
		</div>
		<div
			class="video-list"
			v-if="isLoadingAddPreview"
			role="status"
			data-cy="add-preview-loading"
		>
			<UiSpinner indeterminate />
			<span v-if="chunkCount > 1" data-cy="preview-progress"
				>{{ completedChunks }} / {{ chunkCount }}</span
			>
			<span class="ml-3">{{
				$t(isAddPreviewSlow ? "add-preview.loading-slow" : "add-preview.loading")
			}}</span>
			<UiButton
				variant="text"
				class="ml-3"
				data-cy="add-preview-cancel"
				@click="cancelAddPreviewByUser"
			>
				{{ $t("common.cancel") }}
			</UiButton>
		</div>
		<div class="video-list" v-if="!isLoadingAddPreview">
			<div
				v-if="hasAddPreviewFailed"
				data-cy="add-preview-error"
				role="alert"
				class="add-preview-error"
			>
				<p>{{ videosLoadFailureText }}</p>
				<UiButton
					@click="
						completedChunks && chunkCount > completedChunks
							? requestAddPreview(true)
							: requestAddPreviewExplicit()
					"
					data-cy="add-preview-retry"
					variant="text"
					density="comfortable"
				>
					{{ $t("add-preview.retry") }}
				</UiButton>
			</div>
			<div
				v-if="addPreviewFailures.length > 0"
				class="add-preview-failures"
				data-cy="add-preview-failures"
				role="alert"
			>
				<p>
					{{
						$t("add-preview.messages.partial-failures", {
							count: addPreviewFailures.length,
						})
					}}
				</p>
				<ul>
					<li v-for="failure in addPreviewFailures" :key="failure.line">
						{{
							$t("add-preview.messages.line-failure", {
								line: failure.line,
								message: addPreviewFailureReason(failure),
							})
						}}
					</li>
				</ul>
				<UiButton
					v-if="videos.length === 0"
					@click="requestAddPreviewExplicit"
					data-cy="add-preview-failures-retry"
					variant="text"
					density="comfortable"
				>
					{{ $t("add-preview.retry") }}
				</UiButton>
			</div>
			<div
				class="manual-search"
				v-if="
					searchEnabled &&
					videos.length === 0 &&
					inputAddPreview.length > 0 &&
					!hasAddPreviewFailed &&
					!isAddPreviewInputUrl &&
					!isEdgePreview
				"
			>
				<span>{{ $t("add-preview.search-for", { search: inputAddPreview }) }}</span>
				<UiButton
					color="primary"
					variant="tonal"
					@click="requestAddPreviewExplicit"
					data-cy="add-preview-manual-search"
				>
					{{ $t("common.search") }}
				</UiButton>
			</div>
			<div v-else-if="inputAddPreview.length === 0" class="add-help">
				<div v-if="isEdgePreview" class="py-4">
					<p>{{ $t("edge-preview.media-help") }}</p>
					<UiButton
						variant="text"
						@click="setAddPreviewText('https://vjs.zencdn.net/v/oceans.mp4')"
					>
						{{ $t("edge-preview.try-video") }}
					</UiButton>
				</div>
				<AddPreviewHelper
					v-else
					:search-enabled="searchEnabled"
					@link-click="setAddPreviewText"
				/>
			</div>
		</div>
		<div v-if="highlightedAddPreviewItem">
			<VideoQueueItem
				:item="highlightedAddPreviewItem"
				is-preview
				style="margin-bottom: 20px"
				@probe-series="runSeriesProbe"
				@added="onPreviewVideoAdded"
			/>
			<h4>{{ $t("add-preview.playlist") }}</h4>
		</div>
		<VideoQueueItem
			v-for="(itemdata, index) in videos"
			:key="index"
			:item="itemdata"
			is-preview
			@probe-series="runSeriesProbe"
			@added="onPreviewVideoAdded"
		/>
		<div v-if="probingSeries" class="same-series" data-cy="same-series-probing">
			<div class="same-series-label">
				<UiSpinner size="14" width="2" indeterminate color="primary" />
				{{ $t("add-preview.same-series-probing", { count: seriesProbeFound }) }}
			</div>
		</div>
		<div v-else-if="seriesProbeMissed" class="same-series" data-cy="same-series-empty">
			<div class="same-series-label">{{ $t("add-preview.same-series-empty") }}</div>
		</div>
		<div v-if="seriesEpisodes.length > 0" class="same-series" data-cy="same-series">
			<div class="same-series-label">
				<span>{{ $t("add-preview.same-series", { count: seriesEpisodes.length }) }}</span>
				<UiButton
					size="x-small"
					variant="text"
					data-cy="same-series-select-all"
					@click="selectAllSeries(true)"
				>
					{{ $t("add-preview.same-series-select-all") }}
				</UiButton>
				<UiButton
					size="x-small"
					variant="text"
					data-cy="same-series-select-none"
					@click="selectAllSeries(false)"
				>
					{{ $t("add-preview.same-series-select-none") }}
				</UiButton>
			</div>
			<div class="same-series-list">
				<UiCheckbox
					v-for="video in seriesEpisodes"
					:key="videoKey(video)"
					:label="videoTitle(video)"
					:model-value="seriesSelected.has(videoKey(video))"
					density="compact"
					hide-details
					data-cy="same-series-episode"
					@update:model-value="setSeriesSelected(video, $event)"
				/>
			</div>
			<UiButton
				size="small"
				variant="tonal"
				:loading="isLoadingAddAll"
				:disabled="seriesSelected.size === 0"
				data-cy="same-series-add"
				@click="addSelectedToQueue"
			>
				{{ $t("add-preview.same-series-add-selected", { count: seriesSelected.size }) }}
			</UiButton>
		</div>
		<EmbyBrowser v-if="showEmby" v-model="showEmby" />
	</div>
</template>

<script lang="ts" setup>
import { mdiMagnify, mdiPlus, mdiServerNetwork } from "@mdi/js";
import {
	defineAsyncComponent,
	ref,
	computed,
	watch,
	onBeforeUnmount,
	onMounted,
	type Ref,
} from "vue";
const EmbyBrowser = defineAsyncComponent(() => import("@/components/EmbyBrowser.vue"));
import { useRoute } from "vue-router";
import { useSettingsStore, useAppStore, useRoomStore } from "@/store";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import debounce from "lodash/debounce";
import trim from "lodash/trim";
import VideoQueueItem from "@/components/VideoQueueItem.vue";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";
import type { Video } from "ott-common/models/video";
import { useVideoTitle } from "@/util/now-playing";
import type {
	AddPreviewFailure,
	OttResponseBody,
	OttApiResponseAddPreview,
} from "ott-common/models/rest-api";
import axios from "axios";
import AddPreviewHelper from "./AddPreviewHelper.vue";
import {
	ALL_VIDEO_SERVICES,
	DEFAULT_MAX_QUEUE_IMPORT_LINES,
	DEFAULT_MAX_QUEUE_ITEMS,
	MAX_PREVIEW_LINES,
	MAX_QUEUE_ADD_BATCH,
} from "ott-common/constants";
import { parseQueueImportInput, type QueueImportLine } from "ott-common/queueexport";
import { isEdgePreview } from "@/edge-preview";
import { getQueueCapabilities, getSearchEnabled } from "@/util/backend-status";
import { serverErrorMessage } from "@/util/server-error";
import { probeSameSeries } from "@/util/episode-series";
import { toQueueAddVideo } from "@/util/video-metadata";

const emit = defineEmits<{ (e: "video-added"): void }>();

const settingsStore = useSettingsStore();
const appStore = useAppStore();
const roomStore = useRoomStore();
const { t, te } = useI18n();
const route = useRoute();

const videos: Ref<Video[]> = ref([]);
const isLoadingAddPreview = ref(false);
const isAddPreviewSlow = ref(false);

/** Episodes after the current one, found only when the preview menu asks for them. */
const seriesEpisodes: Ref<Video[]> = ref([]);
/** Chosen episodes, keyed by service + id so a later probe's list maps cleanly. */
const seriesSelected = ref<Set<string>>(new Set());
const probingSeries = ref(false);
const seriesProbeFound = ref(0);
const seriesProbeMissed = ref(false);
const seriesCache = new Map<string, Video[]>();
let seriesProbeGeneration = 0;

function videoKey(video: Video): string {
	return `${video.service}:${video.id}`;
}

function selectAllSeries(selected: boolean): void {
	seriesSelected.value = selected
		? new Set(seriesEpisodes.value.map(video => videoKey(video)))
		: new Set();
}

function setSeriesSelected(video: Video, selected: boolean | null): void {
	const next = new Set(seriesSelected.value);
	if (selected) {
		next.add(videoKey(video));
	} else {
		next.delete(videoKey(video));
	}
	seriesSelected.value = next;
}

function addSelectedToQueue(): void {
	const selected = seriesEpisodes.value.filter(video =>
		seriesSelected.value.has(videoKey(video)),
	);
	void addAllToQueue(selected);
}
const hasAddPreviewFailed = ref(false);
const addPreviewFailures = ref<AddPreviewFailure[]>([]);
const videoTitle = useVideoTitle();
const inputAddPreview = ref("");
const searchEnabled = ref(true);
const queueCapabilities = ref({
	maxQueueItems: DEFAULT_MAX_QUEUE_ITEMS,
	maxQueueImportLines: DEFAULT_MAX_QUEUE_IMPORT_LINES,
});
onMounted(async () => {
	const [enabled, capabilities] = await Promise.all([getSearchEnabled(), getQueueCapabilities()]);
	searchEnabled.value = enabled;
	queueCapabilities.value = capabilities;
});
const queueRemaining = computed(() =>
	Math.max(0, queueCapabilities.value.maxQueueItems - roomStore.queue.length),
);
const isLoadingAddAll = ref(false);
const addAllProgressDone = ref(0);
const addAllProgressTotal = ref(0);
interface AddAllSummary {
	added: number;
	skipped: number;
	failed: number;
	canceled: boolean;
}
const addAllSummary = ref<AddAllSummary | null>(null);
const addAllFailure = ref("");
let addAllRequest: AbortController | null = null;
const addedToQueueKeys = new Set<string>();
const showAddAllSummary = computed(() => {
	const summary = addAllSummary.value;
	if (!summary) {
		return false;
	}
	return (
		summary.added + summary.skipped + summary.failed > 1 ||
		summary.failed > 0 ||
		summary.skipped > 0 ||
		summary.canceled
	);
});
const addAllSummaryText = computed(() => {
	const summary = addAllSummary.value;
	if (!summary) {
		return "";
	}
	const base = t("add-preview.messages.add-summary", {
		added: summary.added,
		skipped: summary.skipped,
		failed: summary.failed,
	});
	return summary.canceled ? `${base} ${t("add-preview.messages.add-summary-canceled")}` : base;
});
const showEmby = ref(false);

// Expose programmatic entry points for the command palette and chat video-link clicks.
defineExpose({
	openEmby: () => (showEmby.value = true),
	setAddPreviewText,
});
const videosLoadFailureText = ref("");
const selectedTestVideo = ref<string | undefined>(undefined);
const selectedAdapter = ref<string | null>(null);
const PREVIEW_TIMEOUT_MS = 45_000;
const HTTP_URL = /^https?:\/\//i;
let previewRequest: AbortController | null = null;
let previewTimeout: ReturnType<typeof setTimeout> | undefined;
let previewSlowTimeout: ReturnType<typeof setTimeout> | undefined;

function clearPreviewTimers() {
	clearTimeout(previewTimeout);
	clearTimeout(previewSlowTimeout);
	previewTimeout = undefined;
	previewSlowTimeout = undefined;
	isAddPreviewSlow.value = false;
}

function cancelAddPreview() {
	requestAddPreviewDebounced.cancel();
	const request = previewRequest;
	previewRequest = null;
	request?.abort();
	clearPreviewTimers();
	isLoadingAddPreview.value = false;
}

onBeforeUnmount(() => {
	cancelAddPreview();
	addAllRequest?.abort();
});

/** A cancellation is not a failure: stop waiting, keep the input, and say so. */
function cancelAddPreviewByUser() {
	if (!isLoadingAddPreview.value) {
		return;
	}
	cancelAddPreview();
	hasAddPreviewFailed.value = false;
	videosLoadFailureText.value = "";
	toast.add({
		style: ToastStyle.Neutral,
		content: t("add-preview.canceled"),
		duration: 3000,
	});
}

const testVideos: Record<string, Array<[string, string]>> = import.meta.env.DEV
	? {
			YouTube: [
				["test youtube 0", "https://www.youtube.com/watch?v=IG2JF0P4GFA"],
				["test youtube 1", "https://www.youtube.com/watch?v=LP8GRjv6AIo"],
				["test youtube w/ captions", "https://www.youtube.com/watch?v=xco0qjszPHQ"],
			],
			Vimeo: [
				["test vimeo 0", "https://vimeo.com/94338566"],
				["test vimeo 1", "https://vimeo.com/239423699"],
			],
			Direct: [
				[
					"test direct 0",
					"https://cdn.jsdelivr.net/gh/dyc3/opentogethertube@master/tests/assets/Big_Buck_Bunny_360_10s_1MB.mp4",
				],
				["test direct 1", "https://vjs.zencdn.net/v/oceans.mp4"],
				[
					"test direct 2 (manifest)",
					"https://cdn.jsdelivr.net/gh/dyc3/opentogethertube@master/tests/assets/custom_manifest.json",
				],
				[
					"test direct 3 (manifest, ass subtitle)",
					"https://cdn.jsdelivr.net/gh/dyc3/opentogethertube@master/tests/assets/custom_manifest_ass.json",
				],
			],
			HLS: [
				[
					"test hls 0",
					"https://d2zihajmogu5jn.cloudfront.net/bipbop-advanced/bipbop_16x9_variant.m3u8",
				],
				[
					"test hls 1",
					"https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8",
				],
				[
					"test hls 2 w/ one quality",
					"https://test-streams.mux.dev/x36xhzz/url_6/193039199_mp4_h264_aac_hq_7.m3u8",
				],
			],
			DASH: [
				[
					"test dash 0",
					"https://dash.akamaized.net/dash264/TestCases/1a/sony/SNE_DASH_SD_CASE1A_REVISED.mpd",
				],
				["test dash 1", "https://dash.akamaized.net/envivio/EnvivioDash3/manifest.mpd"],
				[
					"test dash 2 w/ one caption",
					"https://dash.akamaized.net/akamai/test/caption_test/ElephantsDream/elephants_dream_480p_heaac5_1_https.mpd",
				],
				[
					"test dash 3 w/ multiple captions",
					"https://livesim2.dashif.org/vod/testpic_2s/multi_subs.mpd",
				],
				[
					"test dash 4 w/ multiple qualities",
					"https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd",
				],
			],
			PeerTube: [["test peertube 0", "https://tube.shanti.cafe/w/96kFpg7fs4LwYkFCMFv51E"]],
			Odysee: [
				["test odysee 0", "https://odysee.com/@RuslanPerezhilo:1/AnimationDemoReel20:d"],
				["test odysee error 0", "https://odysee.com/@rpgDAN:8/Detektive-9:a"],
				[
					"test odysee error 1",
					"https://odysee.com/@Majoo:8/so-sprengst-du-das-neue-kraftwerk-in:f",
				],
			],
		}
	: {};

// HACK: The @change event only triggers when the text field is defocused.
// This ensures that onInputAddPreviewChange() runs everytime the text field's value changes.
watch(inputAddPreview, () => {
	// HACK: ensure that inputAddPreview always a string
	if (inputAddPreview.value === null) {
		inputAddPreview.value = "";
	}
	if (!production.value) {
		// Deselect chip (of test videos) when input is cleared or doesn't match selected video
		if (inputAddPreview.value === "") {
			selectedTestVideo.value = undefined;
		} else {
			// Check if the current input matches any test video's URL
			selectedTestVideo.value = Object.entries(testVideos).reduce<string | undefined>(
				(found, [groupName, group]) => {
					if (found) {
						return found;
					}
					const index = group.findIndex(v => v[1] === inputAddPreview.value);
					return index !== -1 ? `${groupName}-${index}` : undefined;
				},
				undefined,
			);
		}
	}
	onInputAddPreviewChange();
});

const highlightedAddPreviewItem = ref<Video | undefined>(undefined);
const parsedAddPreviewInput = computed(() => parseQueueImportInput(inputAddPreview.value));
const isAddPreviewInputUrl = computed(() => parsedAddPreviewInput.value.urls.length > 0);

/** Reject an import above the server-configured line cap before probing any links. */
function importLineLimitExceeded(): boolean {
	const max = queueCapabilities.value.maxQueueImportLines;
	if (parsedAddPreviewInput.value.lines.length <= max) {
		return false;
	}
	hasAddPreviewFailed.value = true;
	videosLoadFailureText.value = t("add-preview.messages.too-many-lines", { max });
	videos.value = [];
	highlightedAddPreviewItem.value = undefined;
	addPreviewFailures.value = [];
	completedChunks.value = 0;
	chunkCount.value = 0;
	isLoadingAddPreview.value = false;
	return true;
}

function addPreviewFailureReason(failure: AddPreviewFailure): string {
	const key = `errors.${failure.error.name}`;
	return te(key) ? t(key) : t("errors.unknown");
}

interface PreviewRequestChunk {
	input: string;
	lines?: QueueImportLine[];
}

const MAX_PREVIEW_QUERY_LENGTH = 6000;

function buildPreviewChunks(entries: QueueImportLine[]): PreviewRequestChunk[] {
	const chunks: PreviewRequestChunk[] = [];
	let current: QueueImportLine[] = [];
	let currentLength = 0;
	const flush = () => {
		if (current.length === 0) {
			return;
		}
		chunks.push({
			input: current.map(entry => entry.value).join("\n"),
			lines: current,
		});
		current = [];
		currentLength = 0;
	};
	for (const entry of entries) {
		const encodedLength = encodeURIComponent(entry.value).length + (current.length > 0 ? 3 : 0);
		if (
			current.length > 0 &&
			(current.length >= MAX_PREVIEW_LINES ||
				currentLength + encodedLength > MAX_PREVIEW_QUERY_LENGTH)
		) {
			flush();
		}
		current.push(entry);
		currentLength += encodeURIComponent(entry.value).length + (current.length > 1 ? 3 : 0);
	}
	flush();
	return chunks;
}
const production = computed(() => {
	/**
	 * This is used so we can test for development/production only behavior in unit tests.
	 * Do not change.
	 */
	return appStore.production;
});
const showAdapterSelector = computed(() => {
	return !isEdgePreview && settingsStore.enableAdapterSelector;
});
const adapterOptions = computed(() => {
	return [
		{ text: t("add-preview.adapter-selector.auto"), value: null },
		...ALL_VIDEO_SERVICES.map(service => ({
			text: service,
			value: service,
		})),
	];
});

const completedChunks = ref(0);
const chunkCount = ref(0);
let previousQuery = "";

watch(selectedAdapter, () => {
	cancelAddPreview();
	videos.value = [];
	highlightedAddPreviewItem.value = undefined;
	addPreviewFailures.value = [];
	hasAddPreviewFailed.value = false;
	videosLoadFailureText.value = "";
	completedChunks.value = 0;
	chunkCount.value = 0;
	addAllSummary.value = null;
	addAllFailure.value = "";
	addedToQueueKeys.clear();
	if (
		trim(inputAddPreview.value).length > 0 &&
		(searchEnabled.value || isAddPreviewInputUrl.value)
	) {
		void requestAddPreview();
	}
});
async function requestAddPreview(resume = false) {
	const key = JSON.stringify([inputAddPreview.value, selectedAdapter.value]);
	if (!resume || key !== previousQuery) {
		completedChunks.value = 0;
		videos.value = [];
		highlightedAddPreviewItem.value = undefined;
		addPreviewFailures.value = [];
	}
	previousQuery = key;
	hasAddPreviewFailed.value = false;
	addAllSummary.value = null;
	addAllFailure.value = "";
	cancelAddPreview();
	if (isEdgePreview) {
		const parsedInput = parseQueueImportInput(inputAddPreview.value);
		if (parsedInput.lines.length > 1) {
			hasAddPreviewFailed.value = true;
			videosLoadFailureText.value = t("edge-preview.multi-line-unsupported");
			return;
		}
		if (parsedInput.urls.length !== 1) {
			hasAddPreviewFailed.value = true;
			videosLoadFailureText.value = t("edge-preview.invalid-url");
			return;
		}
	}
	if (importLineLimitExceeded()) {
		return;
	}
	const request = new AbortController();
	previewRequest = request;
	isLoadingAddPreview.value = true;
	isAddPreviewSlow.value = false;
	previewSlowTimeout = setTimeout(() => {
		isAddPreviewSlow.value = true;
	}, 8000);
	previewTimeout = setTimeout(() => {
		if (previewRequest !== request) {
			return;
		}
		cancelAddPreview();
		hasAddPreviewFailed.value = true;
		videosLoadFailureText.value = t("add-preview.messages.timeout");
	}, PREVIEW_TIMEOUT_MS);
	try {
		const parsed = parseQueueImportInput(inputAddPreview.value);
		const localFailures: AddPreviewFailure[] = parsed.invalid.map(entry => ({
			line: entry.line,
			error: { name: "InvalidVideoIdException", message: "Invalid video URL" },
		}));
		const chunks: PreviewRequestChunk[] =
			parsed.urls.length > 0
				? buildPreviewChunks(parsed.urls)
				: [{ input: inputAddPreview.value }];
		chunkCount.value = chunks.length;
		if (!completedChunks.value) {
			addPreviewFailures.value = localFailures;
		}

		for (const chunk of chunks.slice(completedChunks.value)) {
			let url = `/data/previewAdd?input=${encodeURIComponent(chunk.input)}`;
			if (selectedAdapter.value) {
				url += `&adapter=${encodeURIComponent(selectedAdapter.value)}`;
			}
			const res = await API.get<OttResponseBody<OttApiResponseAddPreview>>(url, {
				timeout: PREVIEW_TIMEOUT_MS,
				signal: request.signal,
			});
			if (previewRequest !== request) {
				return;
			}
			if (!res.data.success) {
				throw new Error(res.data.error.message);
			}
			videos.value.push(...res.data.result);
			completedChunks.value++;
			if (!highlightedAddPreviewItem.value && res.data.highlighted) {
				highlightedAddPreviewItem.value = res.data.highlighted;
			}
			for (const failure of res.data.failures ?? []) {
				const originalLine = chunk.lines?.[failure.line - 1]?.line ?? failure.line;
				addPreviewFailures.value.push({ ...failure, line: originalLine });
			}
		}

		hasAddPreviewFailed.value = false;
		addPreviewFailures.value.sort((a, b) => a.line - b.line);
		console.log(`Got add preview with ${videos.value.length}`);
	} catch (err) {
		if (previewRequest !== request) {
			return;
		}
		hasAddPreviewFailed.value = true;
		videosLoadFailureText.value = t("add-preview.messages.unknown-error");
		console.error("Failed to get add preview", err);
		let unknownFail = true;
		if (axios.isAxiosError(err) && ["ECONNABORTED", "ETIMEDOUT"].includes(err.code ?? "")) {
			unknownFail = false;
			videosLoadFailureText.value = t("add-preview.messages.timeout");
		}
		if (axios.isAxiosError(err) && err.response) {
			console.error(`add preview response: ${err.response.status}`, err.response.data);

			const errorName = err.response.data?.error?.name;
			if (err.response.status === 429) {
				unknownFail = false;
				const retryAfter =
					err.response.headers["retry-after"] ?? err.response.headers["Retry-After"];
				videosLoadFailureText.value = retryAfter
					? t("errors.rate-limited", { duration: retryAfter })
					: t("errors.TooManyRequests");
			} else if (err.response.status === 400 || (errorName && errorName !== "Unknown")) {
				unknownFail = false;
				videosLoadFailureText.value = serverErrorMessage(err.response.data.error);
				if (
					errorName === "FeatureDisabledException" &&
					!isEdgePreview &&
					!isAddPreviewInputUrl.value
				) {
					window.open(
						`https://www.youtube.com/results?search_query=${encodeURIComponent(
							inputAddPreview.value,
						)}`,
						"_blank",
					);
				}
			}
		}

		if (unknownFail) {
			toast.add({
				style: ToastStyle.Error,
				content: t("add-preview.messages.failed-to-get-add-preview"),
				duration: 6000,
			});
		}
	} finally {
		if (previewRequest === request) {
			previewRequest = null;
			clearPreviewTimers();
			isLoadingAddPreview.value = false;
		}
	}
}
const requestAddPreviewDebounced = debounce(requestAddPreview, 1000);
/**
 * Request an add preview regardless of the current input.
 */
async function requestAddPreviewExplicit() {
	if ((!searchEnabled.value || isEdgePreview) && !isAddPreviewInputUrl.value) {
		cancelAddPreview();
		isLoadingAddPreview.value = false;
		hasAddPreviewFailed.value = true;
		videos.value = [];
		highlightedAddPreviewItem.value = undefined;
		addPreviewFailures.value = [];
		videosLoadFailureText.value = t(
			isEdgePreview
				? "edge-preview.invalid-url"
				: "add-preview.messages.invalid-url-no-search",
		);
		return;
	}
	isLoadingAddPreview.value = true;
	hasAddPreviewFailed.value = false;
	addPreviewFailures.value = [];
	videos.value = [];
	highlightedAddPreviewItem.value = undefined;
	await requestAddPreview();
}
async function fetchPreviewQuiet(input: string): Promise<Video[] | null> {
	try {
		const res = await API.get<OttResponseBody<OttApiResponseAddPreview>>(
			`/data/previewAdd?input=${encodeURIComponent(input)}&verify=1`,
			{ timeout: 20_000 },
		);
		return res.data.success ? res.data.result : null;
	} catch {
		// Probing is a suggestion; a miss must not surface anywhere.
		return null;
	}
}

/**
 * Look for later episodes only when someone asks for it (the preview item's three-dot
 * menu). The walk is forward only and bounded by the client setting, and the server
 * verifies each candidate before it counts as a hit.
 */
async function runSeriesProbe(url: string): Promise<void> {
	const generation = ++seriesProbeGeneration;
	seriesEpisodes.value = [];
	seriesSelected.value = new Set();
	seriesProbeMissed.value = false;
	seriesProbeFound.value = 0;
	if (isEdgePreview || !HTTP_URL.test(url)) {
		return;
	}
	const cached = seriesCache.get(url);
	if (cached) {
		seriesEpisodes.value = cached;
		seriesSelected.value = new Set(cached.map(video => videoKey(video)));
		return;
	}
	probingSeries.value = true;
	try {
		const found = await probeSameSeries(url, fetchPreviewQuiet, {
			limit: settingsStore.seriesProbeLimit,
			isAborted: () => generation !== seriesProbeGeneration,
			onProgress: count => {
				if (generation === seriesProbeGeneration) {
					seriesProbeFound.value = count;
				}
			},
		});
		if (generation !== seriesProbeGeneration) {
			return;
		}
		seriesEpisodes.value = found;
		seriesSelected.value = new Set(found.map(video => videoKey(video)));
		seriesProbeMissed.value = found.length === 0;
		if (found.length > 0) {
			// Cache per source link: another episode of the same series starts from a
			// different point and must probe its own following episodes.
			seriesCache.set(url, found);
		}
	} finally {
		if (generation === seriesProbeGeneration) {
			probingSeries.value = false;
		}
	}
}

function onPreviewVideoAdded() {
	inputAddPreview.value = "";
	emit("video-added");
}

function removePreviewItems(keys: Set<string>) {
	if (keys.size === 0) {
		return;
	}
	videos.value = videos.value.filter(video => !keys.has(videoKey(video)));
	seriesEpisodes.value = seriesEpisodes.value.filter(video => !keys.has(videoKey(video)));
	const nextSelected = new Set(seriesSelected.value);
	for (const key of keys) {
		nextSelected.delete(key);
	}
	seriesSelected.value = nextSelected;
}

function cancelAddAll() {
	addAllRequest?.abort();
}

async function addAllToQueue(list: Video[] = videos.value) {
	if (isLoadingAddAll.value || list.length === 0) {
		return;
	}
	addAllSummary.value = null;
	addAllFailure.value = "";
	const maxItems = queueCapabilities.value.maxQueueItems;
	const remaining = Math.max(0, maxItems - roomStore.queue.length);
	const queued = new Set<string>(roomStore.queuedKeySet as Set<string> | undefined);
	for (const key of addedToQueueKeys) {
		queued.add(key);
	}
	const seen = new Set<string>();
	const skippedKeys = new Set<string>();
	const toAdd: Video[] = [];
	let skipped = 0;
	for (const video of list) {
		const key = videoKey(video);
		if (queued.has(key) || seen.has(key)) {
			skipped++;
			skippedKeys.add(key);
			continue;
		}
		seen.add(key);
		toAdd.push(video);
	}
	if (remaining <= 0) {
		addAllFailure.value = t("add-preview.messages.queue-full", { max: maxItems });
		return;
	}
	if (toAdd.length > remaining) {
		addAllFailure.value = t("add-preview.messages.queue-capacity-exceeded", {
			max: maxItems,
			remaining,
			count: toAdd.length,
		});
		return;
	}
	if (toAdd.length === 0) {
		addAllSummary.value = { added: 0, skipped, failed: 0, canceled: false };
		removePreviewItems(skippedKeys);
		toast.add({
			style: ToastStyle.Neutral,
			content: addAllSummaryText.value,
			duration: 4000,
		});
		inputAddPreview.value = "";
		return;
	}

	const total = toAdd.length;
	addAllProgressDone.value = 0;
	addAllProgressTotal.value = total;
	isLoadingAddAll.value = true;
	const controller = new AbortController();
	addAllRequest = controller;
	const addedKeys = new Set<string>();
	let added = 0;
	let canceled = false;
	let failureMessage = "";
	try {
		for (let start = 0; start < total; start += MAX_QUEUE_ADD_BATCH) {
			if (controller.signal.aborted) {
				canceled = true;
				break;
			}
			const batch = toAdd.slice(start, start + MAX_QUEUE_ADD_BATCH);
			try {
				const res = await API.post<{
					success?: boolean;
					error?: { name?: string; message?: string };
				}>(
					`/room/${route.params.roomId}/queue`,
					{ videos: batch.map(toQueueAddVideo) },
					{ signal: controller.signal },
				);
				if (res?.data && res.data.success === false) {
					failureMessage = res.data.error?.message ?? t("errors.unknown");
					break;
				}
			} catch (err) {
				if (controller.signal.aborted) {
					canceled = true;
					break;
				}
				console.error("Failed to add all videos to the queue", err);
				failureMessage =
					axios.isAxiosError(err) && err.response
						? serverErrorMessage(err.response.data.error)
						: t("errors.network");
				break;
			}
			added += batch.length;
			addAllProgressDone.value += batch.length;
			for (const video of batch) {
				const key = videoKey(video);
				addedKeys.add(key);
				addedToQueueKeys.add(key);
			}
		}
	} finally {
		if (addAllRequest === controller) {
			addAllRequest = null;
		}
		isLoadingAddAll.value = false;
	}

	const failed = failureMessage ? total - added : 0;
	addAllSummary.value = { added, skipped, failed, canceled };
	removePreviewItems(new Set<string>([...addedKeys, ...skippedKeys]));
	if (failureMessage) {
		addAllFailure.value = t("add-preview.messages.failed-to-all-videos", {
			message: failureMessage,
		});
		toast.add({
			style: ToastStyle.Error,
			content: addAllFailure.value,
			duration: 6000,
		});
	} else if (canceled) {
		toast.add({
			style: ToastStyle.Neutral,
			content: addAllSummaryText.value,
			duration: 4000,
		});
	} else {
		addedToQueueKeys.clear();
		toast.add({
			style: ToastStyle.Success,
			content:
				added === 1 && skipped === 0
					? t("video-queue-item.messages.video-added").toString()
					: addAllSummaryText.value,
			duration: 4000,
		});
		if (added > 0) {
			onPreviewVideoAdded();
		} else {
			inputAddPreview.value = "";
		}
	}
}
function onInputAddPreviewChange() {
	chunkCount.value = 0;
	cancelAddPreview();
	hasAddPreviewFailed.value = false;
	addPreviewFailures.value = [];
	if (trim(inputAddPreview.value).length > 0) {
		addAllSummary.value = null;
		addAllFailure.value = "";
		addedToQueueKeys.clear();
	}
	// A new link invalidates the episodes probed for the previous one.
	seriesProbeGeneration++;
	seriesEpisodes.value = [];
	seriesSelected.value = new Set();
	probingSeries.value = false;
	seriesProbeFound.value = 0;
	seriesProbeMissed.value = false;
	if (!inputAddPreview.value || trim(inputAddPreview.value).length === 0) {
		videos.value = [];
		highlightedAddPreviewItem.value = undefined;
		addPreviewFailures.value = [];
		return;
	}
	if (!isAddPreviewInputUrl.value) {
		videos.value = [];
		highlightedAddPreviewItem.value = undefined;
		addPreviewFailures.value = [];
		// Don't send API requests for non URL inputs without the user's explicit input to do so.
		// This is to help conserve youtube API quota.
		return;
	}
	if (importLineLimitExceeded()) {
		return;
	}
	isLoadingAddPreview.value = true;
	videos.value = [];
	highlightedAddPreviewItem.value = undefined;
	requestAddPreviewDebounced();
}
function onInputAddPreviewKeyDown(e: KeyboardEvent) {
	if (e.isComposing || e.keyCode === 229) {
		return;
	}
	if (e.key === "Enter" || e.keyCode === 13) {
		e.preventDefault();
	}

	if (trim(inputAddPreview.value).length === 0 || isLoadingAddPreview.value) {
		return;
	}

	if ((e.key === "Enter" || e.keyCode === 13) && videos.value.length === 0) {
		requestAddPreviewExplicit();
	}
}

function onFocusHighlightText(e) {
	e.target.select();
}
function setAddPreviewText(text: string) {
	inputAddPreview.value = text;
}
</script>

<style lang="scss" scoped>
.video-add {
	padding-block: 20px;
	overflow-wrap: anywhere;
	.ott-btn {
		min-height: 44px;
	}
}
.video-list,
.manual-search {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	color: var(--muted-foreground);
	font-size: 0.875rem;
}
.video-list:not(:empty),
.add-all-area {
	margin-block: 12px;
}
.add-all-area {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 6px;
}
.add-all-row,
.add-all-progress {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
}
.add-all-capacity,
.add-all-summary {
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	font-variant-numeric: tabular-nums;
}
.add-all-error {
	color: rgb(var(--v-theme-error));
	font-size: 0.875rem;
}
.add-help {
	width: 100%;
}
/* Failure text and its retry read as one sentence instead of stacking the button under it. */
.add-preview-error {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 4px 10px;

	p {
		margin: 0;
	}
}
.add-preview-failures {
	width: 100%;
	margin-block: 8px;
	color: var(--muted-foreground);
	font-size: 0.875rem;

	p {
		margin: 0 0 4px;
	}

	ul {
		margin: 0;
		padding-left: 20px;
		max-height: 140px;
		overflow: auto;
	}
}

.test-videos-container {
	padding-block: 6px;
	summary {
		cursor: pointer;
		line-height: 44px;
		color: var(--muted-foreground);
	}

	:deep(.ott-chip) {
		cursor: pointer;
		transition: all 0.2s ease;

		&:hover {
			transform: translateY(-2px);
		}
	}
}

.video-group-title {
	font-weight: 600;
	font-size: 0.875rem;
	text-transform: uppercase;
	letter-spacing: 0.5px;
	margin-bottom: 8px;
	color: rgb(var(--v-theme-primary));
	opacity: 0.8;
}

.add-preview-sheet {
	display: flex;
	align-items: flex-start;
	flex-wrap: wrap;
	gap: 8px;
	:deep(.ott-field) {
		flex: 1 1 320px;
		min-width: 0;
	}
}
.add-source-actions {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
	/* Align the action buttons with the textarea box below its floating label, not with
	   the label row. Firefox renders the textarea box a fraction taller, so matching the
	   bottom edge keeps the Emby button centred in both engines. */
	align-self: flex-end;
	min-height: 41px;
	height: auto;
	max-width: 100%;
}
.adapter-select {
	width: 180px;
}
.emby-open {
	color: var(--foreground);
}
@container room-tools (max-width: 540px) {
	.add-preview-sheet :deep(.ott-field) {
		flex-basis: 100%;
	}
	.add-source-actions {
		width: 100%;
		justify-content: space-between;
		align-self: auto;
		height: auto;
		min-height: 40px;
	}
	.adapter-select {
		flex: 1 1 130px;
		min-width: 0;
	}
	.emby-open {
		padding-inline: 8px;
	}
}
/* A quiet suggestion of the neighbouring episodes of the link that was just resolved. */
.same-series {
	display: flex;
	flex-direction: column;
	align-items: flex-start;
	gap: 6px;
	margin-top: 12px;
	padding: 12px 0;
	border-top: 1px solid var(--line);
}

.same-series-label {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	font-size: 0.8125rem;
	font-weight: 600;
}

.same-series-list {
	width: 100%;
	max-height: 220px;
	overflow-y: auto;
	font-size: 0.75rem;
	line-height: 1.5;
	opacity: 0.9;
}

.same-series-list :deep(.v-label) {
	font-size: 0.8125rem;
	opacity: 1;
}
</style>
