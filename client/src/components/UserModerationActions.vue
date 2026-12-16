<template>
	<div v-if="canModerate" class="user-moderation" :class="{ compact }">
		<v-btn
			size="small"
			variant="text"
			color="error"
			:loading="busy"
			:disabled="busy"
			data-cy="user-block"
			@click="toggleBlock"
		>
			{{ blocked ? $t("moderation.unblock") : $t("moderation.block") }}
		</v-btn>
		<v-btn size="small" variant="text" data-cy="user-report" @click="reportOpen = true">
			{{ $t("moderation.report") }}
		</v-btn>
		<ReportDialog
			v-model="reportOpen"
			target-type="user"
			:target-id="username"
			:target-label="username"
		/>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import ReportDialog from "@/components/ReportDialog.vue";
import { useToastStore, useAppStore } from "@/store";
import { ToastStyle } from "@/models/toast";

const props = withDefaults(
	defineProps<{
		username: string;
		compact?: boolean;
	}>(),
	{
		compact: false,
	},
);

const toastStore = useToastStore();
const appStore = useAppStore();
const { t } = useI18n();
const blocked = ref(false);
const busy = ref(false);
const reportOpen = ref(false);

const canModerate = computed(() => {
	if (!appStore.user || !props.username) {
		return false;
	}
	return appStore.user.username?.toLowerCase() !== props.username.toLowerCase();
});

async function toggleBlock() {
	if (busy.value || !canModerate.value) {
		return;
	}
	busy.value = true;
	try {
		const name = encodeURIComponent(props.username);
		const resp = blocked.value
			? await API.delete(`/user/blocks/${name}`)
			: await API.post(`/user/blocks/${name}`);
		if (!resp.data.success) {
			throw new Error("Block request failed");
		}
		blocked.value = !blocked.value;
		toastStore.addToast({
			style: ToastStyle.Success,
			content: blocked.value ? t("moderation.blocked") : t("moderation.unblocked"),
			duration: 3000,
		});
	} catch {
		toastStore.addToast({
			style: ToastStyle.Error,
			content: t("moderation.failed"),
			duration: 4000,
		});
	} finally {
		busy.value = false;
	}
}
</script>

<style scoped>
.user-moderation {
	display: flex;
	align-items: center;
	gap: 0.25rem;
}
.user-moderation.compact {
	justify-content: flex-end;
	margin-top: 0.35rem;
}
</style>
