<template>
	<UiMenu
		v-if="loggedIn"
		v-model="menuOpen"
		location="bottom end"
		:offset="8"
		:max-width="360"
		scroll-strategy="reposition"
	>
		<template #activator="{ props }">
			<UiButton
				icon
				variant="text"
				size="small"
				:aria-label="label"
				:title="label"
				v-bind="props"
				data-cy="notification-bell"
			>
				<UiBadge
					:content="unreadCount > 99 ? '99+' : unreadCount"
					:model-value="unreadCount > 0"
					color="primary"
					floating
				>
					<UiIcon :icon="mdiBellOutline" />
				</UiBadge>
			</UiButton>
		</template>
		<UiCard class="notification-menu" width="340" max-width="92vw">
			<div class="notification-head">
				<strong>{{ $t("notifications.title") }}</strong>
				<div class="notification-head-actions">
					<UiButton
						v-if="unreadCount > 0"
						variant="text"
						size="small"
						data-cy="notification-mark-all"
						@click="inbox.markRead()"
					>
						{{ $t("notifications.mark-all-read") }}
					</UiButton>
					<UiButton
						icon
						variant="text"
						size="x-small"
						:aria-label="$t('common.close')"
						data-cy="notification-close"
						@click="menuOpen = false"
					>
						<UiIcon :icon="mdiClose" />
					</UiButton>
				</div>
			</div>
			<UiDivider />
			<div v-if="failed" class="notification-state" role="alert">
				{{ $t("errors.network") }}
				<UiButton variant="text" @click="inbox.load()">{{ $t("common.retry") }}</UiButton>
			</div>
			<div v-else-if="sessionExpired" class="notification-state" role="alert">
				{{ $t("errors.session-expired") }}
			</div>
			<div
				v-else-if="loading && notifications.length === 0"
				class="notification-state"
				role="status"
			>
				{{ $t("common.loading") }}
			</div>
			<div v-else-if="notifications.length === 0" class="notification-state">
				{{ $t("notifications.empty") }}
			</div>
			<UiList
				v-else-if="notifications.length"
				ref="list"
				density="compact"
				class="notification-list"
				data-cy="notification-list"
			>
				<UiListItem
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
				</UiListItem>
			</UiList>
			<div v-if="hasMore" class="notification-foot">
				<UiButton
					variant="text"
					size="small"
					:loading="loadingMore"
					data-cy="notification-load-more"
					@click="inbox.load(true)"
				>
					{{ $t("notifications.load-more") }}
				</UiButton>
			</div>
		</UiCard>
	</UiMenu>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { useInboxStore } from "@/stores/inbox";
import { computed, nextTick, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { mdiBellOutline, mdiClose } from "@mdi/js";
import type { NotificationItem } from "ott-common/models/rest-api";
import { useAppStore } from "@/store";
const appStore = useAppStore();
const router = useRouter();
const { t, locale } = useI18n();

const loggedIn = computed(() => !!appStore.user);
const menuOpen = ref(false);
const inbox = useInboxStore();
const { notifications, unreadCount, loading, loadingMore, hasMore, failed, sessionExpired } =
	storeToRefs(inbox);
const list = ref<{ $el: HTMLElement } | null>(null);
// Keep the first visible row fixed when a foreground refresh prepends new messages.
watch(notifications, async () => {
	const panel = list.value?.$el;
	if (!menuOpen.value || !panel || !panel.scrollTop) {
		return;
	}
	const top = panel.getBoundingClientRect().top;
	const anchor = Array.from(panel.querySelectorAll<HTMLElement>("[data-cy]")).find(
		el => el.getBoundingClientRect().bottom > top,
	);
	if (!anchor) {
		return;
	}
	const before = anchor.getBoundingClientRect().top;
	await nextTick();
	if (panel.contains(anchor)) {
		panel.scrollTop += anchor.getBoundingClientRect().top - before;
	}
});
const unsubscribe = inbox.subscribe();
onUnmounted(unsubscribe);
watch(
	() => appStore.user?.username,
	() => {
		menuOpen.value = false;
	},
);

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

function openNotification(item: NotificationItem) {
	menuOpen.value = false;
	if (!item.readAt) {
		void inbox.markRead(item.id);
	}
	if (item.url?.startsWith("/")) {
		void router.push(item.url).catch(() => undefined);
	}
}
</script>

<style scoped lang="scss">
.notification-menu {
	overflow: hidden;
}

.notification-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 6px 8px 6px 14px;
}

.notification-head-actions {
	display: inline-flex;
	align-items: center;
	gap: 4px;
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
