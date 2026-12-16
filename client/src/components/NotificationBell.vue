<template>
	<v-menu
		v-if="loggedIn"
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:max-width="360"
		scroll-strategy="reposition"
	>
		<template #activator="{ props }">
			<v-btn
				icon
				variant="text"
				size="small"
				:aria-label="label"
				:title="label"
				v-bind="props"
				data-cy="notification-bell"
			>
				<v-badge
					:content="unreadCount > 99 ? '99+' : unreadCount"
					:model-value="unreadCount > 0"
					color="primary"
					floating
				>
					<v-icon :icon="mdiBellOutline" />
				</v-badge>
			</v-btn>
		</template>
		<v-card class="notification-menu" width="340" max-width="92vw">
			<div class="notification-head">
				<strong>{{ $t("notifications.title") }}</strong>
				<v-btn
					v-if="unreadCount > 0"
					variant="text"
					size="small"
					data-cy="notification-mark-all"
					@click="markAllRead"
				>
					{{ $t("notifications.mark-all-read") }}
				</v-btn>
			</div>
			<v-divider />
			<div
				v-if="loading && notifications.length === 0"
				class="notification-state"
				role="status"
			>
				{{ $t("common.loading") }}
			</div>
			<div v-else-if="notifications.length === 0" class="notification-state">
				{{ $t("notifications.empty") }}
			</div>
			<v-list v-else density="compact" class="notification-list" data-cy="notification-list">
				<v-list-item
					v-for="item in notifications"
					:key="item.id"
					:active="!item.readAt"
					:data-cy="`notification-item-${item.id}`"
					@click="openNotification(item)"
				>
					<template #title>
						<span class="notification-title">{{ item.title }}</span>
					</template>
					<template #subtitle>
						<span class="notification-body">{{ item.body }}</span>
						<span class="notification-time">{{ formatTime(item.createdAt) }}</span>
					</template>
				</v-list-item>
			</v-list>
			<div v-if="hasMore" class="notification-foot">
				<v-btn
					variant="text"
					size="small"
					:loading="loadingMore"
					data-cy="notification-load-more"
					@click="loadMore"
				>
					{{ $t("notifications.load-more") }}
				</v-btn>
			</div>
		</v-card>
	</v-menu>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { mdiBellOutline } from "@mdi/js";
import type { NotificationItem } from "ott-common/models/rest-api";
import { API } from "@/common-http";
import { useAppStore } from "@/store";

const PAGE_SIZE = 20;
const POLL_MS = 60_000;

const appStore = useAppStore();
const router = useRouter();
const { t, locale } = useI18n();

const loggedIn = computed(() => !!appStore.user);
const menuOpen = ref(false);
const notifications = ref<NotificationItem[]>([]);
const unreadCount = ref(0);
const loading = ref(false);
const loadingMore = ref(false);
const hasMore = ref(false);
let pollTimer: ReturnType<typeof setInterval> | null = null;
let requestId = 0;

const label = computed(() =>
	unreadCount.value > 0
		? t("notifications.label-unread", { count: unreadCount.value })
		: t("notifications.label"),
);

function formatTime(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	return date.toLocaleString(locale.value, {
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

async function loadNotifications(options: { silent?: boolean } = {}) {
	if (!loggedIn.value) {
		return;
	}
	const id = ++requestId;
	if (!options.silent) {
		loading.value = true;
	}
	try {
		const resp = await API.get("/notifications", { params: { limit: PAGE_SIZE } });
		if (id !== requestId) {
			return;
		}
		if (resp.data.success) {
			notifications.value = resp.data.notifications;
			unreadCount.value = resp.data.unreadCount;
			hasMore.value = resp.data.notifications.length === PAGE_SIZE;
		}
	} catch {
		// Keep the last known list on transient failures.
	} finally {
		if (id === requestId) {
			loading.value = false;
		}
	}
}

async function loadMore() {
	if (loadingMore.value || notifications.value.length === 0) {
		return;
	}
	loadingMore.value = true;
	try {
		const before = notifications.value[notifications.value.length - 1].id;
		const resp = await API.get("/notifications", {
			params: { limit: PAGE_SIZE, before },
		});
		if (resp.data.success) {
			const known = new Set(notifications.value.map(item => item.id));
			notifications.value = [
				...notifications.value,
				...resp.data.notifications.filter((item: NotificationItem) => !known.has(item.id)),
			];
			unreadCount.value = resp.data.unreadCount;
			hasMore.value = resp.data.notifications.length === PAGE_SIZE;
		}
	} catch {
		// Leave the list unchanged.
	} finally {
		loadingMore.value = false;
	}
}

async function markRead(ids: number[]) {
	try {
		await API.post("/notifications/read", { ids });
	} catch {
		// The next poll reconciles local state with the server.
	}
}

async function openNotification(item: NotificationItem) {
	menuOpen.value = false;
	if (!item.readAt) {
		const now = new Date().toISOString();
		const target = notifications.value.find(n => n.id === item.id);
		if (target) {
			target.readAt = now;
		}
		unreadCount.value = Math.max(0, unreadCount.value - 1);
		await markRead([item.id]);
	}
	if (item.url && item.url.startsWith("/")) {
		await router.push(item.url).catch(() => undefined);
	}
}

async function markAllRead() {
	if (unreadCount.value === 0) {
		return;
	}
	const now = new Date().toISOString();
	for (const item of notifications.value) {
		if (!item.readAt) {
			item.readAt = now;
		}
	}
	unreadCount.value = 0;
	try {
		await API.post("/notifications/read", { all: true });
	} catch {
		await loadNotifications({ silent: true });
	}
}

function stopPolling() {
	if (pollTimer !== null) {
		clearInterval(pollTimer);
		pollTimer = null;
	}
}

function startPolling() {
	stopPolling();
	pollTimer = setInterval(() => {
		if (document.visibilityState === "visible") {
			void loadNotifications({ silent: true });
		}
	}, POLL_MS);
}

function onVisibilityChange() {
	if (document.visibilityState === "visible" && loggedIn.value) {
		void loadNotifications({ silent: true });
	}
}

function resetState() {
	requestId++;
	notifications.value = [];
	unreadCount.value = 0;
	hasMore.value = false;
	menuOpen.value = false;
	loading.value = false;
	loadingMore.value = false;
}

watch(
	loggedIn,
	isLoggedIn => {
		if (isLoggedIn) {
			void loadNotifications();
			startPolling();
		} else {
			stopPolling();
			resetState();
		}
	},
	{ immediate: true },
);

onMounted(() => {
	document.addEventListener("visibilitychange", onVisibilityChange);
});

onUnmounted(() => {
	document.removeEventListener("visibilitychange", onVisibilityChange);
	stopPolling();
});
</script>

<style scoped lang="scss">
.notification-menu {
	overflow: hidden;
}

.notification-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding: 6px 8px 6px 14px;
}

.notification-state {
	padding: 18px 14px;
	text-align: center;
	color: var(--muted-foreground);
	font-size: 0.875rem;
}

.notification-list {
	max-height: 360px;
	overflow-y: auto;
}

.notification-title {
	font-weight: 600;
}

.notification-body {
	display: block;
	white-space: normal;
	line-height: 1.35;
}

.notification-time {
	display: block;
	margin-top: 2px;
	color: var(--muted-foreground);
	font-size: 0.75rem;
}

.notification-foot {
	display: flex;
	justify-content: center;
	padding: 4px;
}
</style>
