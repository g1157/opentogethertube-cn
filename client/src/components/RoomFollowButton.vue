<template>
	<UiButton
		v-if="!isEdgePreview && !room.isTemporary"
		icon
		variant="text"
		size="small"
		class="room-follow-btn"
		:color="following ? 'primary' : undefined"
		:aria-label="label"
		:title="label"
		:aria-pressed="following"
		:loading="busy"
		:disabled="busy"
		data-cy="room-follow"
		@click="toggle"
	>
		<UiIcon :icon="following ? mdiBell : mdiBellOutline" />
	</UiButton>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { mdiBell, mdiBellOutline } from "@mdi/js";
import { API } from "@/common-http";
import { useRoomStore, useToastStore, useMiscStore, useAppStore } from "@/store";
import { ToastStyle } from "@/models/toast";
import { isEdgePreview } from "@/edge-preview";

const roomStore = useRoomStore();
const toastStore = useToastStore();
const miscStore = useMiscStore();
const appStore = useAppStore();
const { t } = useI18n();
const room = computed(() => roomStore);
const loggedIn = computed(() => !!appStore.user);

const following = ref(false);
const busy = ref(false);
let requestId = 0;

const label = computed(() =>
	following.value ? t("room-follow.unfollow") : t("room-follow.follow"),
);

function toastError(content: string) {
	toastStore.addToast({
		style: ToastStyle.Error,
		content,
		duration: 4000,
	});
}

function toastSuccess(content: string) {
	toastStore.addToast({
		style: ToastStyle.Success,
		content,
		duration: 2500,
	});
}

async function refresh() {
	const id = ++requestId;
	if (isEdgePreview || !loggedIn.value || room.value.isTemporary || !room.value.name) {
		following.value = false;
		return;
	}
	try {
		const resp = await API.get(`/room/${encodeURIComponent(room.value.name)}/follow`, {
			timeout: 10000,
		});
		if (id === requestId && resp.data.success) {
			following.value = !!resp.data.following;
		}
	} catch {
		// Follow state is a convenience; leave it off if the check fails.
	}
}

async function toggle() {
	if (isEdgePreview || busy.value) {
		return;
	}
	if (!loggedIn.value) {
		miscStore.setLoginForm(true);
		return;
	}
	if (room.value.isTemporary || !room.value.name) {
		return;
	}
	const id = ++requestId;
	busy.value = true;
	try {
		const name = encodeURIComponent(room.value.name);
		const resp = following.value
			? await API.delete(`/room/${name}/follow`, { timeout: 10000 })
			: await API.put(`/room/${name}/follow`, undefined, { timeout: 10000 });
		if (id !== requestId) {
			return;
		}
		if (!resp.data.success) {
			throw new Error("Follow request failed");
		}
		following.value = !!resp.data.following;
		toastSuccess(following.value ? t("room-follow.followed") : t("room-follow.unfollowed"));
	} catch {
		if (id === requestId) {
			busy.value = false;
			toastError(t("room-follow.failed"));
			void refresh();
		}
	} finally {
		if (id === requestId) {
			busy.value = false;
		}
	}
}

watch(
	() => [roomStore.name, roomStore.isTemporary, appStore.user?.username],
	() => {
		following.value = false;
		busy.value = false;
		void refresh();
	},
	{ immediate: true },
);
</script>

<style lang="scss" scoped>
.room-follow-btn {
	min-width: 44px;
	min-height: 44px;
}
</style>
