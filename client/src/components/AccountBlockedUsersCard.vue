<template>
	<v-card class="account-card blocked-users-card" data-cy="account-blocked-users">
		<div class="card-heading">
			<h2>{{ $t("account.blocked-users.title") }}</h2>
		</div>
		<p class="setting-value">{{ $t("account.blocked-users.description") }}</p>
		<div v-if="loading" class="setting-row">
			<v-progress-circular indeterminate size="18" />
		</div>
		<p v-else-if="usernames.length === 0" class="setting-hint" data-cy="blocked-users-empty">
			{{ $t("account.blocked-users.empty") }}
		</p>
		<ul v-else class="blocked-user-list">
			<li
				v-for="name in usernames"
				:key="name"
				class="blocked-user-row"
				data-cy="blocked-user-row"
			>
				<UserAvatar :name="name" size="sm" />
				<span class="blocked-user-name">{{ name }}</span>
				<v-btn
					size="small"
					variant="text"
					color="primary"
					:loading="busyName === name"
					:disabled="busyName !== null"
					data-cy="blocked-user-unblock"
					@click="unblock(name)"
				>
					{{ $t("moderation.unblock") }}
				</v-btn>
			</li>
		</ul>
	</v-card>
</template>

<script lang="ts" setup>
import { onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import { useI18n } from "vue-i18n";
import UserAvatar from "@/components/UserAvatar.vue";
import { useBlocksStore } from "@/store";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";

const { t } = useI18n();
const blocksStore = useBlocksStore();
const { usernames } = storeToRefs(blocksStore);
const loading = ref(false);
const busyName = ref<string | null>(null);

onMounted(async () => {
	if (blocksStore.loadedFor) {
		return;
	}
	loading.value = true;
	try {
		await blocksStore.loadBlocks();
	} finally {
		loading.value = false;
	}
});

async function unblock(name: string) {
	if (busyName.value !== null) {
		return;
	}
	busyName.value = name;
	try {
		await blocksStore.unblockUser(name);
		toast.add({
			style: ToastStyle.Success,
			content: t("moderation.unblocked"),
			duration: 3000,
		});
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: t("moderation.failed"),
			duration: 4000,
		});
	} finally {
		busyName.value = null;
	}
}
</script>

<style lang="scss" scoped>
.account-card {
	padding: 1rem 1.1rem;
}

.blocked-users-card {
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

.blocked-user-list {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	margin: 0.75rem 0 0;
	padding: 0;
	list-style: none;
}

.blocked-user-row {
	display: flex;
	align-items: center;
	gap: 0.6rem;
	min-width: 0;
}

.blocked-user-name {
	flex: 1;
	color: var(--foreground);
	font-weight: 600;
	overflow-wrap: anywhere;
}
</style>
