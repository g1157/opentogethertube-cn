<template>
	<div v-if="canModerate" class="user-moderation" :class="{ compact }">
		<UiButton
			size="small"
			variant="text"
			:color="blocked ? 'primary' : 'error'"
			:loading="busy"
			:disabled="busy"
			data-cy="moderation-block"
			@click="toggleBlock"
		>
			{{ blocked ? $t("moderation.unblock") : $t("moderation.block") }}
		</UiButton>
		<UiButton size="small" variant="text" data-cy="moderation-report" @click="emit('report')">
			{{ $t("moderation.report") }}
		</UiButton>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useAppStore, useBlocksStore } from "@/store";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";

const props = withDefaults(
	defineProps<{
		username: string;
		compact?: boolean;
	}>(),
	{
		compact: false,
	},
);

const emit = defineEmits<{
	report: [];
}>();

const { t } = useI18n();
const appStore = useAppStore();
const blocksStore = useBlocksStore();
const busy = ref(false);

const canModerate = computed(
	() =>
		!!props.username &&
		!!appStore.user &&
		appStore.user.username.toLowerCase() !== props.username.toLowerCase(),
);
const blocked = computed(() => blocksStore.isBlocked(props.username));

async function toggleBlock() {
	if (busy.value || !canModerate.value) {
		return;
	}
	busy.value = true;
	try {
		if (blocked.value) {
			await blocksStore.unblockUser(props.username);
			toast.add({
				style: ToastStyle.Success,
				content: t("moderation.unblocked"),
				duration: 3000,
			});
		} else {
			await blocksStore.blockUser(props.username);
			toast.add({
				style: ToastStyle.Success,
				content: t("moderation.blocked"),
				duration: 4000,
			});
		}
	} catch {
		toast.add({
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
	flex-wrap: wrap;
	align-items: center;
	gap: 0.25rem;
	margin-top: 0.5rem;
}

.user-moderation.compact {
	margin-top: 0.25rem;
}
</style>
