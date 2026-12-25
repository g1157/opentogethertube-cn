<template>
	<section class="room-list" :aria-busy="isLoading || isLoadingMore">
		<PageHeader :eyebrow="$t('room-list.browse-eyebrow')" :title="$t('nav.browse')">
			<UiButton
				v-if="rooms.length > 0"
				color="primary"
				variant="flat"
				:prepend-icon="mdiPlus"
				:loading="isCreating"
				@click="createRoom"
			>
				{{ $t("room-list.create") }}
			</UiButton>
		</PageHeader>

		<div v-if="rooms.length > 0 || hasActiveFilters" class="room-controls">
			<label class="room-search">
				<span class="room-search-label">{{ $t("room-list.search") }}</span>
				<span class="room-search-field">
					<UiIcon
						:icon="mdiMagnify"
						size="18"
						class="room-search-icon"
						aria-hidden="true"
					/>
					<input
						v-model="search"
						type="search"
						:placeholder="$t('room-list.search-placeholder')"
						data-cy="rooms-search"
					/>
				</span>
			</label>
			<label class="room-sort">
				<span>{{ $t("room-list.sort") }}</span>
				<select v-model="sortOrder" data-cy="rooms-sort">
					<option value="default">{{ $t("room-list.sort-default") }}</option>
					<option value="name">{{ $t("room-list.sort-name") }}</option>
					<option value="users">{{ $t("room-list.sort-users") }}</option>
				</select>
			</label>
		</div>

		<div v-if="rooms.length && !loadFailed" class="room-filters">
			<button
				type="button"
				:aria-pressed="playingOnly"
				data-cy="filter-playing"
				@click="playingOnly = !playingOnly"
			>
				<UiIcon :icon="mdiPlayCircleOutline" size="17" />
				{{ $t("room-list.playing") }}
			</button>
			<button
				type="button"
				:aria-pressed="openOnly"
				data-cy="filter-open"
				@click="openOnly = !openOnly"
			>
				{{ $t("room-list.open-only") }}
			</button>
			<span role="status">{{
				$t("room-list.results", { count: displayRooms.length, loaded: rooms.length })
			}}</span>
			<span v-if="playingOnly" class="filter-hint" data-cy="playing-filter-hint">{{
				$t("room-list.playing-local-hint")
			}}</span>
			<button
				v-if="playingOnly || openOnly || search"
				type="button"
				data-cy="filter-reset"
				@click="resetFilters"
			>
				{{ $t("room-list.reset") }}
			</button>
		</div>
		<div
			v-if="isLoading"
			class="room-grid"
			role="status"
			:aria-label="$t('common.loading')"
			data-cy="rooms-loading"
		>
			<RoomCardSkeleton v-for="n in 6" :key="n" />
		</div>
		<div v-else-if="loadFailed" class="list-state" role="alert" data-cy="rooms-load-error">
			<UiIcon :icon="mdiAlertCircleOutline" :size="36" aria-hidden="true" />
			<p>{{ $t("room-list.load-failed") }}</p>
			<UiButton
				color="primary"
				variant="outlined"
				:prepend-icon="mdiRefresh"
				@click="loadRooms"
			>
				{{ $t("common.retry") }}
			</UiButton>
		</div>
		<div
			v-else-if="rooms.length === 0 && !hasActiveFilters"
			class="list-state"
			data-cy="rooms-empty"
		>
			<span class="state-eyebrow">{{ $t("room-list.empty-eyebrow") }}</span>
			<h2>{{ $t("room-list.no-rooms") }}</h2>
			<UiButton
				color="primary"
				size="large"
				variant="flat"
				:prepend-icon="mdiPlus"
				:loading="isCreating"
				@click="createRoom"
			>
				{{ $t("room-list.create") }}
			</UiButton>
		</div>
		<div
			v-else-if="displayRooms.length === 0"
			class="list-state"
			role="status"
			data-cy="rooms-no-match"
		>
			<p>{{ $t("room-list.no-match") }}</p>
			<UiButton
				v-if="hasActiveFilters"
				variant="outlined"
				data-cy="rooms-clear-filters"
				@click="resetFilters"
			>
				{{ $t("room-list.reset") }}
			</UiButton>
		</div>
		<ul v-else class="room-grid">
			<li v-for="room in displayRooms" :key="room.name">
				<RoomCard :room="room" />
			</li>
		</ul>
		<div
			v-if="!isLoading && !loadFailed && rooms.length > 0 && hasMore"
			class="room-pagination"
		>
			<p v-if="loadMoreFailed" role="alert" data-cy="rooms-load-more-error">
				{{ $t("room-list.load-failed") }}
			</p>
			<UiButton
				color="primary"
				variant="outlined"
				:loading="isLoadingMore"
				data-cy="rooms-load-more"
				@click="loadMoreRooms"
			>
				{{ $t(loadMoreFailed ? "common.retry" : "room-list.load-more") }}
			</UiButton>
		</div>
	</section>
</template>

<script lang="ts" setup>
import {
	mdiAlertCircleOutline,
	mdiMagnify,
	mdiPlayCircleOutline,
	mdiPlus,
	mdiRefresh,
} from "@mdi/js";
import type { RoomListItem } from "ott-common/models/rest-api";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import RoomCardSkeleton from "@/components/RoomCardSkeleton.vue";
import RoomCard from "@/components/RoomCard.vue";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { preloadRoomView } from "@/router";
import { useToastStore } from "@/store";

import { nowPlayingDetails } from "@/util/now-playing";
import { createRoomHelper } from "@/util/roomcreator";

const SEARCH_DEBOUNCE_MS = 250;
const PAGE_SIZE = 24;

const toastStore = useToastStore();
const isLoading = ref(false);
const isCreating = ref(false);
const loadFailed = ref(false);
const isLoadingMore = ref(false);
const loadMoreFailed = ref(false);
const hasMore = ref(false);
const nextOffset = ref(0);
const search = ref("");
const playingOnly = ref(false);
const openOnly = ref(false);

const hasActiveFilters = computed(
	() => search.value.trim() !== "" || playingOnly.value || openOnly.value,
);

function resetFilters() {
	const changesServerQuery = search.value.trim() !== "" || openOnly.value;
	search.value = "";
	playingOnly.value = false;
	openOnly.value = false;
	if (changesServerQuery) {
		pendingResetReload = true;
	}
}

const { locale } = useI18n();
const sortOrder = ref("default");
const rooms = ref<RoomListItem[]>([]);
const roomCards = computed(() => rooms.value.map(toRoomCard));
const displayRooms = computed(() => {
	const filtered = roomCards.value.filter(
		room => (!playingOnly.value || room.isPlaying) && (!openOnly.value || !room.hasPassword),
	);
	if (sortOrder.value !== "default") {
		filtered.sort((left, right) => {
			const byUsers = sortOrder.value === "users" ? right.users - left.users : 0;
			const leftLabel = left.title?.trim() || left.name;
			const rightLabel = right.title?.trim() || right.name;
			return byUsers || leftLabel.localeCompare(rightLabel, locale.value);
		});
	}
	return filtered;
});

function toRoomCard(room: RoomListItem) {
	return { ...room, videoTitle: nowPlayingDetails(room.currentSource).title };
}

let activeController: AbortController | null = null;
let requestSeq = 0;
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let preloadTimer: ReturnType<typeof setTimeout> | null = null;
let pendingResetReload = false;
let disposed = false;

function scheduleRoomPreload() {
	if (disposed || preloadTimer !== null) {
		return;
	}
	preloadTimer = setTimeout(() => {
		preloadTimer = null;
		if (!disposed) {
			preloadRoomView();
		}
	}, 350);
}

function cancelSearchTimer() {
	if (searchTimer !== null) {
		clearTimeout(searchTimer);
		searchTimer = null;
	}
}

function queryParams(offset: number) {
	const params: { limit: number; offset: number; q?: string; open?: number } = {
		limit: PAGE_SIZE,
		offset,
	};
	const q = search.value.trim();
	if (q) {
		params.q = q;
	}
	if (openOnly.value) {
		params.open = 1;
	}
	return params;
}

watch([search, openOnly], ([newSearch, newOpen], [oldSearch, oldOpen]) => {
	const immediate = pendingResetReload || newOpen !== oldOpen;
	pendingResetReload = false;
	cancelSearchTimer();
	if (immediate) {
		void loadRooms();
	} else if (newSearch !== oldSearch) {
		searchTimer = setTimeout(() => {
			searchTimer = null;
			void loadRooms();
		}, SEARCH_DEBOUNCE_MS);
	}
});

onBeforeUnmount(() => {
	disposed = true;
	requestSeq++;
	cancelSearchTimer();
	if (preloadTimer !== null) {
		clearTimeout(preloadTimer);
		preloadTimer = null;
	}
	activeController?.abort();
	activeController = null;
});
onMounted(() => {
	void loadRooms();
});

async function loadRooms() {
	if (disposed) {
		return;
	}
	cancelSearchTimer();
	activeController?.abort();
	const controller = new AbortController();
	activeController = controller;
	const seq = ++requestSeq;
	isLoading.value = true;
	loadFailed.value = false;
	isLoadingMore.value = false;
	loadMoreFailed.value = false;
	try {
		const result = await API.get<RoomListItem[]>("/room/list", {
			signal: controller.signal,
			timeout: 10000,
			params: queryParams(0),
		});
		if (seq !== requestSeq) {
			return;
		}
		if (!Array.isArray(result.data)) {
			throw new Error("Invalid room list response");
		}
		rooms.value = result.data;
		nextOffset.value = result.data.length;
		hasMore.value = result.data.length >= PAGE_SIZE;
		if (result.data.length > 0) {
			scheduleRoomPreload();
		}
	} catch {
		if (seq !== requestSeq || controller.signal.aborted) {
			return;
		}
		loadFailed.value = true;
		toastStore.addToast({
			style: ToastStyle.Error,
			content: i18n.global.t("room-list.load-failed"),
			duration: 6000,
		});
	} finally {
		if (seq === requestSeq) {
			isLoading.value = false;
			if (activeController === controller) {
				activeController = null;
			}
		}
	}
}

async function loadMoreRooms() {
	if (disposed || isLoading.value || isLoadingMore.value || !hasMore.value) {
		return;
	}
	const controller = new AbortController();
	activeController = controller;
	const seq = requestSeq;
	isLoadingMore.value = true;
	loadMoreFailed.value = false;
	try {
		const result = await API.get<RoomListItem[]>("/room/list", {
			signal: controller.signal,
			timeout: 10000,
			params: queryParams(nextOffset.value),
		});
		if (seq !== requestSeq) {
			return;
		}
		if (!Array.isArray(result.data)) {
			throw new Error("Invalid room list response");
		}
		const merged = new Map(rooms.value.map(room => [room.name.toLowerCase(), room]));
		for (const room of result.data) {
			merged.set(room.name.toLowerCase(), room);
		}
		rooms.value = [...merged.values()];
		nextOffset.value += result.data.length;
		hasMore.value = result.data.length >= PAGE_SIZE;
	} catch {
		if (seq !== requestSeq || controller.signal.aborted) {
			return;
		}
		loadMoreFailed.value = true;
	} finally {
		if (seq === requestSeq) {
			isLoadingMore.value = false;
			if (activeController === controller) {
				activeController = null;
			}
		}
	}
}

async function createRoom() {
	if (isCreating.value) {
		return;
	}
	isCreating.value = true;
	try {
		await createRoomHelper();
	} catch {
		// The shared helper reports creation failures through the application's toast.
	} finally {
		isCreating.value = false;
	}
}
</script>

<style scoped>
.room-list {
	width: min(100%, 76rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}
.room-filters {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 8px;
	font-size: 0.84rem;
	margin-block: -6px 20px;
	color: var(--muted-foreground);
}

.room-filters button {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	min-height: 36px;
	padding: 0 14px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: color-mix(in srgb, var(--card) 70%, transparent);
	color: var(--muted-foreground);
	font-weight: 500;
	transition:
		background-color 160ms var(--ease-cinema),
		border-color 160ms var(--ease-cinema),
		color 160ms var(--ease-cinema);
}
.room-filters button:hover,
.room-filters button:focus-visible {
	color: var(--foreground);
	border-color: var(--line-strong);
	background: color-mix(in srgb, var(--surface-2) 85%, transparent);
}
@media (pointer: coarse) {
	.room-filters button {
		min-height: 40px;
	}
}
.room-filters [aria-pressed="true"] {
	border-color: var(--line-strong);
	background: var(--surface-3);
	color: var(--foreground);
}
.room-filters button[data-cy="filter-reset"] {
	border-color: transparent;
	background: transparent;
	padding-inline: 10px;
}
.room-filters button[data-cy="filter-reset"]:hover {
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
	border-color: transparent;
}
.room-filters [role="status"] {
	margin-inline-start: auto;
}
.filter-hint {
	color: var(--muted-foreground);
	font-size: 0.78rem;
}
.room-controls {
	display: flex;
	flex-wrap: wrap;
	gap: 1rem;
	margin-bottom: 1.5rem;
}
.room-controls label {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	color: var(--muted-foreground);
	font-size: 0.875rem;
}
.room-search {
	flex: 1 1 16rem;
}
.room-sort {
	flex: 1 1 12rem;
}
.room-search-field {
	position: relative;
	display: flex;
	align-items: center;
}
.room-search-icon {
	position: absolute;
	left: 0.8rem;
	color: var(--muted-foreground);
	pointer-events: none;
}
.room-controls input,
.room-controls select {
	width: 100%;
	min-height: 2.75rem;
	border: 1px solid var(--line-strong);
	border-radius: 0.5rem;
	padding: 0.6rem 0.75rem;
	background: var(--card);
	color: var(--foreground);
}
.room-controls .room-search-field input {
	padding-left: 2.5rem;
}
.room-controls input:focus-visible,
.room-controls select:focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 2px;
}
.room-pagination {
	display: flex;
	flex-direction: column;
	align-items: center;
	gap: 1rem;
	margin-top: 1.5rem;
}
.list-state {
	display: flex;
	min-height: 45vh;
	align-items: center;
	justify-content: center;
	flex-direction: column;
	gap: 1.25rem;
	padding: 2rem 1rem;
	border: 1px dashed var(--line-strong);
	border-radius: 0.75rem;
	color: var(--muted-foreground);
	text-align: center;
}
.list-state h2 {
	color: var(--foreground);
	font-family: var(--font-display);
	font-size: clamp(1.5rem, 4vw, 2rem);
}
.state-eyebrow {
	color: var(--signal);
	font-family: var(--font-mono);
	font-size: 0.75rem;
	letter-spacing: 0.12em;
}
.room-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
	gap: 1.25rem;
	margin: 0;
	padding: 0;
	list-style: none;
}
.room-grid > li {
	min-width: 0;
}
</style>
