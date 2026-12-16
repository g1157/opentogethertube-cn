<template>
	<v-card class="account-card co-watchers-card" data-cy="account-co-watchers">
		<div class="card-heading">
			<h2>{{ $t("account.co-watchers.title") }}</h2>
		</div>
		<p class="setting-value">{{ $t("account.co-watchers.description") }}</p>
		<div v-if="coWatchersLoading" class="setting-row">
			<v-progress-circular indeterminate size="18" />
		</div>
		<p v-else-if="coWatchers.length === 0" class="setting-hint">
			{{ $t("account.co-watchers.empty") }}
		</p>
		<ul v-else class="co-watcher-list">
			<li
				v-for="item in coWatchers"
				:key="item.username"
				class="co-watcher-row"
				data-cy="co-watcher-row"
			>
				<UserAvatar :name="item.username" :src="item.avatarUrl" size="sm" />
				<router-link
					class="co-watcher-name"
					:to="`/u/${encodeURIComponent(item.username)}`"
				>
					{{ item.username }}
				</router-link>
				<span class="co-watcher-meta">
					{{ $t("account.co-watchers.shared", { count: item.sharedRooms }) }}
				</span>
			</li>
		</ul>
		<v-btn
			v-if="coWatchers.length > 0"
			size="small"
			variant="text"
			color="error"
			:loading="clearingCoWatchers"
			:disabled="clearingCoWatchers"
			data-cy="account-co-watchers-clear"
			@click="clearCoWatchers"
		>
			{{ $t("account.co-watchers.clear") }}
		</v-btn>
	</v-card>
</template>

<script lang="ts" setup>
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import type { CoWatcherItem } from "ott-common/models/rest-api";
import { API } from "@/common-http";
import UserAvatar from "@/components/UserAvatar.vue";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";

const { t } = useI18n();

const coWatchers = ref<CoWatcherItem[]>([]);
const coWatchersLoading = ref(true);
const clearingCoWatchers = ref(false);

async function loadCoWatchers() {
	coWatchersLoading.value = true;
	try {
		const resp = await API.get("/user/co-watchers");
		if (resp.data.success && Array.isArray(resp.data.data)) {
			coWatchers.value = resp.data.data;
		}
	} catch {
		coWatchers.value = [];
	} finally {
		coWatchersLoading.value = false;
	}
}

async function clearCoWatchers() {
	if (clearingCoWatchers.value) {
		return;
	}
	clearingCoWatchers.value = true;
	try {
		const resp = await API.delete("/user/co-watchers");
		if (!resp.data.success) {
			throw new Error("Failed to clear co-watchers");
		}
		coWatchers.value = [];
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: t("account.co-watchers.clear-failed"),
			duration: 4000,
		});
	} finally {
		clearingCoWatchers.value = false;
	}
}

onMounted(() => {
	void loadCoWatchers();
});
</script>

<style lang="scss" scoped>
.account-card {
	padding: 1rem 1.1rem;
}

.co-watchers-card {
	grid-column: 1 / -1;
}

.card-heading {
	margin-bottom: 0.85rem;

	h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		line-height: 1.4;
	}
}

.setting-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding: 0.65rem 0;
}

.setting-value {
	color: var(--muted-foreground);
	font-size: 0.78rem;
	line-height: 1.45;
	overflow-wrap: anywhere;
}

.setting-hint {
	margin: 0.15rem 0 0;
	color: var(--muted-foreground);
	font-size: 0.72rem;
	line-height: 1.45;
}

.co-watcher-list {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	margin: 0.75rem 0;
	padding: 0;
	list-style: none;
}

.co-watcher-row {
	display: flex;
	align-items: center;
	gap: 0.6rem;
	min-width: 0;
}

.co-watcher-name {
	color: var(--foreground);
	font-weight: 600;
	text-decoration: none;
	overflow-wrap: anywhere;
}

.co-watcher-name:hover,
.co-watcher-name:focus-visible {
	text-decoration: underline;
}

.co-watcher-meta {
	margin-left: auto;
	color: var(--muted-foreground);
	font-size: 0.78rem;
	white-space: nowrap;
}
</style>
