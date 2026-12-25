<template>
	<section class="my-rooms" :aria-busy="isLoading">
		<PageHeader
			:eyebrow="$t('my-rooms.owned-eyebrow')"
			:title="$t('nav.my-rooms')"
			:description="$t('nav.create.perm-desc')"
		>
			<UiButton
				v-if="rooms.length > 0"
				color="primary"
				variant="flat"
				:prepend-icon="mdiPlus"
				@click="openCreateRoomForm"
			>
				{{ $t("nav.create.perm") }}
			</UiButton>
		</PageHeader>

		<div
			v-if="isLoading"
			class="owned-room-list"
			role="status"
			:aria-label="$t('common.loading')"
			data-cy="rooms-loading"
		>
			<RoomCardSkeleton v-for="n in 4" :key="n" variant="row" />
		</div>
		<div v-else-if="loadFailed" class="list-state" role="alert" data-cy="rooms-load-error">
			<UiIcon :icon="mdiAlertCircleOutline" :size="36" aria-hidden="true" />
			<p>{{ $t("room-list.load-failed") }}</p>
			<UiButton
				color="primary"
				variant="outlined"
				:prepend-icon="mdiRefresh"
				@click="loadRooms()"
			>
				{{ $t("common.retry") }}
			</UiButton>
		</div>
		<div v-else-if="rooms.length === 0" class="list-state" data-cy="rooms-empty">
			<span class="state-eyebrow">{{ $t("room-list.empty-eyebrow") }}</span>
			<h2>{{ $t("my-rooms.no-rooms") }}</h2>
			<UiButton
				color="primary"
				size="large"
				variant="flat"
				:prepend-icon="mdiPlus"
				@click="openCreateRoomForm"
			>
				{{ $t("nav.create.perm") }}
			</UiButton>
		</div>
		<ul v-else class="owned-room-list">
			<li v-for="{ room, visit } in ownedRooms" :key="room.name" class="owned-room">
				<router-link
					class="room-entry"
					:to="'/room/' + encodeURIComponent(room.name)"
					data-cy="owned-room-entry"
					@mouseenter="preloadRoomView"
					@focus="preloadRoomView"
					@touchstart.passive="preloadRoomView"
				>
					<div class="room-meta">
						<span class="room-type" :class="{ permanent: !room.isTemporary }">
							{{
								room.isTemporary
									? $t("room.title-temp")
									: $t("room-list.permanent-room")
							}}
						</span>
						<span v-if="visit" class="last-visit">{{
							$t("my-rooms.last-visit", { time: visit.seen })
						}}</span>
					</div>
					<h2 class="room-title">{{ room.title?.trim() || room.name }}</h2>
					<p v-if="room.title && room.title !== room.name" class="room-id">
						{{ room.name }}
					</p>
					<p class="room-description">
						{{ room.description || $t("room-list.no-description") }}
					</p>
					<div
						v-if="visit?.points.length"
						class="room-moments"
						data-cy="owned-room-moments"
					>
						<span v-for="point in visit.points" :key="point">{{ point }}</span>
					</div>
				</router-link>
				<div class="room-actions">
					<UiButton
						v-if="!room.isTemporary"
						:icon="mdiDeleteOutline"
						variant="text"
						color="error"
						:disabled="isDeleting"
						:aria-label="$t('my-rooms.delete-label', { name: room.title || room.name })"
						:title="$t('my-rooms.delete-label', { name: room.title || room.name })"
						data-cy="delete-room"
						@click="openDeleteDialog(room)"
					/>
					<router-link
						class="enter-link"
						:to="'/room/' + encodeURIComponent(room.name)"
						:aria-label="$t('room-list.enter') + ': ' + (room.title || room.name)"
						@mouseenter="preloadRoomView"
						@focus="preloadRoomView"
						@touchstart.passive="preloadRoomView"
					>
						{{ $t("room-list.enter") }}
						<UiIcon :icon="mdiArrowRight" :size="18" aria-hidden="true" />
					</router-link>
				</div>
			</li>
		</ul>

		<div v-if="nextCursor !== null" class="rooms-pagination">
			<span v-if="moreFailed" role="alert">{{ $t("room-list.load-failed") }}</span>
			<UiButton :loading="loadingMore" data-cy="owned-more" @click="loadRooms(true)">{{
				$t(moreFailed ? "common.retry" : "room-list.load-more")
			}}</UiButton>
		</div>
		<section
			v-if="followedRooms.length || loadingFollowed || followFailed"
			class="followed-rooms"
			data-cy="followed-rooms"
		>
			<h2 class="followed-title">{{ $t("my-rooms.followed-title") }}</h2>
			<p v-if="loadingFollowed" role="status">{{ $t("common.loading") }}</p>
			<div v-else-if="followFailed" role="alert">
				{{ $t("room-list.load-failed") }}
				<UiButton data-cy="followed-retry" @click="loadFollowedRooms()">{{
					$t("common.retry")
				}}</UiButton>
			</div>
			<ul v-else class="followed-room-grid">
				<li v-for="room in followedRooms" :key="room.name">
					<RoomCard :room="room" />
				</li>
			</ul>
		</section>

		<UiDialog
			v-model="showDeleteDialog"
			:persistent="isDeleting"
			max-width="500"
			aria-labelledby="delete-room-title"
		>
			<UiCard>
				<UiCardTitle id="delete-room-title" class="text-h6">{{
					$t("common.delete")
				}}</UiCardTitle>
				<UiCardText>
					<p>
						{{ $t("my-rooms.confirm-delete", { name: roomPendingDelete?.name || "" }) }}
					</p>
					<UiAlert
						v-if="deleteFailed"
						type="error"
						variant="tonal"
						class="mt-4"
						role="alert"
						data-cy="delete-room-error"
					>
						{{ $t("my-rooms.delete-failed") }}
					</UiAlert>
				</UiCardText>
				<UiCardActions>
					<UiSpacer />
					<UiButton variant="text" :disabled="isDeleting" @click="closeDeleteDialog">{{
						$t("common.cancel")
					}}</UiButton>
					<UiButton
						color="error"
						variant="flat"
						:loading="isDeleting"
						:disabled="isDeleting"
						data-cy="confirm-delete-room"
						@click="confirmDelete"
					>
						{{ $t("common.delete") }}
					</UiButton>
				</UiCardActions>
			</UiCard>
		</UiDialog>
	</section>
</template>

<script lang="ts" setup>
import {
	mdiAlertCircleOutline,
	mdiArrowRight,
	mdiDeleteOutline,
	mdiPlus,
	mdiRefresh,
} from "@mdi/js";
import type { OttResponseBody, RoomListItem } from "ott-common/models/rest-api";
import { computed, watch, ref } from "vue";
import { useRecentRooms } from "@/components/composables/recent-rooms";
import { canRememberMoments, forgetRoom } from "@/util/recent-rooms";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import RoomCardSkeleton from "@/components/RoomCardSkeleton.vue";
import RoomCard from "@/components/RoomCard.vue";
import { preloadRoomView } from "@/router";
import { useMiscStore, useAppStore } from "@/store";

const isLoading = ref(false);
const loadFailed = ref(false);
const rooms = ref<RoomListItem[]>([]);
const followedRooms = ref<RoomListItem[]>([]);
const { visits, refresh } = useRecentRooms();
const ownedRooms = computed(() =>
	rooms.value.map(room => ({
		room,
		visit: canRememberMoments(room)
			? visits.value.find(item => item.room.permanent && item.room.name === room.name)
			: undefined,
	})),
);
const miscStore = useMiscStore();
const appStore = useAppStore();
const showDeleteDialog = ref(false);
const roomPendingDelete = ref<RoomListItem | null>(null);
const isDeleting = ref(false);
const deleteFailed = ref(false);

const nextCursor = ref<number | null>(null);
const loadingMore = ref(false);
const moreFailed = ref(false);
const loadingFollowed = ref(false);
const followFailed = ref(false);
let session: AbortController;
watch(
	() => appStore.user?.username,
	(username, previous, cleanup) => {
		session = new AbortController();
		const current = session;
		cleanup(() => current.abort());
		rooms.value = [];
		followedRooms.value = [];
		nextCursor.value = null;
		loadFailed.value = moreFailed.value = followFailed.value = false;
		isLoading.value = loadingMore.value = loadingFollowed.value = false;
		showDeleteDialog.value = false;
		roomPendingDelete.value = null;
		isDeleting.value = false;
		if (!username && previous) {
			return;
		}
		void loadRooms();
		if (username) {
			void loadFollowedRooms();
		}
	},
	{ immediate: true, flush: "sync" },
);

async function loadFollowedRooms() {
	if (!appStore.user || loadingFollowed.value) {
		return;
	}
	const { signal } = session;
	loadingFollowed.value = true;
	followFailed.value = false;
	try {
		const result = await API.get<OttResponseBody<{ data: RoomListItem[] }>>(
			"/user/followed-rooms",
			{ signal, timeout: 10000 },
		);
		if (signal.aborted) {
			return;
		}
		if (!result.data.success || !Array.isArray(result.data.data)) {
			throw new Error("Invalid followed rooms");
		}
		followedRooms.value = result.data.data;
	} catch {
		if (!signal.aborted) {
			followFailed.value = true;
		}
	} finally {
		if (!signal.aborted) {
			loadingFollowed.value = false;
		}
	}
}
async function loadRooms(more = false) {
	if (isLoading.value || loadingMore.value || (more && nextCursor.value === null)) {
		return;
	}
	const loading = more ? loadingMore : isLoading;
	const failed = more ? moreFailed : loadFailed;
	const { signal } = session;
	const after = more ? nextCursor.value : 0;
	loading.value = true;
	failed.value = false;
	try {
		const result = await API.get<
			OttResponseBody<{ data: RoomListItem[]; nextCursor?: number | null }>
		>("/user/owned-rooms", { params: { after }, signal, timeout: 10000 });
		if (signal.aborted) {
			return;
		}
		if (!result.data.success || !Array.isArray(result.data.data)) {
			throw new Error("Invalid owned rooms");
		}
		rooms.value = more ? [...rooms.value, ...result.data.data] : result.data.data;
		nextCursor.value = result.data.nextCursor ?? null;
	} catch {
		if (!signal.aborted) {
			failed.value = true;
		}
	} finally {
		if (!signal.aborted) {
			loading.value = false;
		}
	}
}

/** This page only lists permanent rooms, so its button opens the permanent room form. */
function openCreateRoomForm() {
	miscStore.setCreateRoomForm(true);
}

function openDeleteDialog(room: RoomListItem) {
	if (isDeleting.value || room.isTemporary) {
		return;
	}
	roomPendingDelete.value = room;
	deleteFailed.value = false;
	showDeleteDialog.value = true;
}

function closeDeleteDialog() {
	if (isDeleting.value) {
		return;
	}
	showDeleteDialog.value = false;
	roomPendingDelete.value = null;
	deleteFailed.value = false;
}

async function confirmDelete() {
	const room = roomPendingDelete.value;
	if (!room || isDeleting.value) {
		return;
	}
	const { signal } = session;
	isDeleting.value = true;
	deleteFailed.value = false;
	try {
		const response = await API.delete<OttResponseBody>(
			"/room/" + encodeURIComponent(room.name),
			{ signal, timeout: 15000, params: { permanent: true } },
		);
		if (signal.aborted) {
			return;
		}
		if (response.data.success !== true) {
			deleteFailed.value = true;
			return;
		}
		rooms.value = rooms.value.filter(item => item.name !== room.name);
		followedRooms.value = followedRooms.value.filter(item => item.name !== room.name);
		forgetRoom(room.name);
		refresh();
		showDeleteDialog.value = false;
		roomPendingDelete.value = null;
	} catch {
		if (!signal.aborted) {
			deleteFailed.value = true;
		}
	} finally {
		if (!signal.aborted) {
			isDeleting.value = false;
		}
	}
}
</script>

<style scoped>
.my-rooms {
	width: min(100%, 62rem);
	margin-inline: auto;
	padding: clamp(1.5rem, 4vw, 3rem) clamp(1rem, 3vw, 1.5rem) 3rem;
}
.list-state {
	display: flex;
	min-height: 45vh;
	align-items: center;
	justify-content: center;
	flex-direction: column;
	gap: 1.25rem;
	padding: 2rem 1rem;
	border: 1px solid var(--line);
	background: color-mix(in srgb, var(--card) 72%, transparent);
	border-radius: var(--r-lg);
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
.owned-room-list {
	display: flex;
	flex-direction: column;
	gap: 1rem;
	margin: 0;
	padding: 0;
	list-style: none;
}
.owned-room {
	display: flex;
	min-width: 0;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow: var(--surface-highlight);
	transition: border-color 180ms var(--ease-cinema);
}
.owned-room:hover,
.owned-room:focus-within {
	border-color: var(--line-strong);
}
.room-entry {
	min-width: 0;
	flex: 1;
	border-radius: 0.75rem 0 0 0.75rem;
	padding: 1.25rem;
	color: var(--foreground);
	text-decoration: none;
}
.room-entry:focus-visible,
.enter-link:focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 3px;
}
.room-meta {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 0.75rem;
	margin-bottom: 0.65rem;
	font-size: 0.72rem;
}
.room-type {
	border: 1px solid var(--line-strong);
	border-radius: 0.25rem;
	padding: 0.2rem 0.45rem;
	color: var(--muted-foreground);
}
.room-type.permanent {
	color: var(--signal);
}
.last-visit {
	color: var(--muted-foreground);
	font-size: 0.8rem;
}
.room-moments {
	margin-top: 0.75rem;
	display: flex;
	flex-wrap: wrap;
	gap: 0.35rem 1.25rem;
	color: var(--primary);
	font-size: 0.875rem;
	font-variant-numeric: tabular-nums;
	overflow-wrap: anywhere;
}
.room-title {
	font-family: var(--font-display);
	font-size: 1.3rem;
	font-weight: 600;
	line-height: 1.4;
	overflow-wrap: anywhere;
}
.room-id {
	margin-top: 0.2rem;
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.75rem;
	overflow-wrap: anywhere;
}
.room-description {
	margin-top: 0.5rem;
	overflow: hidden;
	color: var(--muted-foreground);
	font-size: 0.875rem;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.room-actions {
	display: flex;
	width: 9rem;
	align-items: center;
	justify-content: center;
	flex-direction: column;
	gap: 0.75rem;
	border-left: 1px solid var(--line);
	padding: 1rem;
}
.rooms-pagination {
	display: flex;
	width: 100%;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 0.75rem;
	margin-top: 1.5rem;
}
.enter-link {
	display: inline-flex;
	min-height: 44px;
	align-items: center;
	justify-content: center;
	gap: 0.5rem;
	color: var(--primary);
	font-size: 0.8rem;
	font-weight: 600;
	text-decoration: none;
	white-space: nowrap;
}
@media (max-width: 600px) {
	.owned-room {
		flex-direction: column;
	}
	.room-entry {
		border-radius: 0.75rem 0.75rem 0 0;
		padding: 1rem;
	}
	.room-actions {
		width: auto;
		justify-content: space-between;
		flex-direction: row;
		border-top: 1px solid var(--line);
		border-left: 0;
		padding: 0.35rem 1rem;
	}
	.enter-link {
		margin-left: auto;
	}
}
@media (prefers-reduced-motion: reduce) {
	.owned-room {
		transition: none;
	}
}

.followed-rooms {
	margin-top: 2rem;
}

.followed-title {
	margin-bottom: 0.85rem;
	font-family: var(--font-display);
	font-size: 1.2rem;
	font-weight: 600;
}

.followed-room-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
	gap: 1rem;
	margin: 0;
	padding: 0;
	list-style: none;
}

.followed-room-grid > li {
	min-width: 0;
}
</style>
