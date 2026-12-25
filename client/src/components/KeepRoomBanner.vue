<template>
	<div v-if="visible" class="keep-room" data-cy="keep-room-banner" role="status">
		<UiIcon :icon="mdiBookmarkOutline" size="20" class="keep-room-icon" />
		<div class="keep-room-copy">
			<p class="keep-room-title">{{ $t("keep-room.title") }}</p>
			<p class="keep-room-text">{{ $t("keep-room.text") }}</p>
		</div>
		<UiButton
			class="keep-room-dismiss"
			variant="text"
			size="small"
			icon
			:aria-label="$t('keep-room.dismiss')"
			data-cy="keep-room-dismiss"
			@click="dismissed = true"
		>
			<UiIcon :icon="mdiClose" size="18" />
		</UiButton>
		<UiButton
			color="primary"
			variant="flat"
			size="small"
			:loading="busy"
			data-cy="keep-room-action"
			@click="keep"
		>
			{{ $t("keep-room.action") }}
		</UiButton>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { mdiBookmarkOutline, mdiClose } from "@mdi/js";
import { Role } from "ott-common/models/types";
import { useRoomStore, useUsersStore, useToastStore, useMiscStore, useAppStore } from "@/store";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { promoteRoom } from "@/util/roomcreator";
import { isEdgePreview } from "@/edge-preview";
import { rememberRoom } from "@/util/recent-rooms";

const props = withDefaults(
	defineProps<{
		hasWatchedMedia?: boolean;
	}>(),
	{
		hasWatchedMedia: false,
	},
);

const roomStore = useRoomStore();
const usersStore = useUsersStore();
const toastStore = useToastStore();
const miscStore = useMiscStore();
const appStore = useAppStore();
const busy = ref(false);
const dismissed = ref(false);

/**
 * Only the person who could actually do it is offered the button: the owner, or anyone in a
 * room that has no owner yet (they claim it by logging in).
 */
const canKeep = computed(() => {
	if (!roomStore.hasOwner) {
		return true;
	}
	return usersStore.self?.role === Role.Owner;
});

const hasSomethingToKeep = computed(
	() =>
		Boolean(roomStore.currentSource?.id) ||
		roomStore.queue.length > 0 ||
		Boolean(props.hasWatchedMedia),
);

const visible = computed(
	() =>
		!isEdgePreview &&
		roomStore.isTemporary &&
		canKeep.value &&
		hasSomethingToKeep.value &&
		!dismissed.value,
);

async function keep(): Promise<void> {
	if (busy.value) {
		return;
	}
	if (!appStore.user) {
		// Keeping a room writes a row that has to belong to somebody.
		miscStore.setLoginForm(true);
		return;
	}
	busy.value = true;
	try {
		await promoteRoom(roomStore.name);
		rememberRoom({
			name: roomStore.name,
			title: roomStore.title,
			isTemporary: false,
		});
		toastStore.addToast({
			style: ToastStyle.Success,
			content: i18n.global.t("keep-room.done"),
			duration: 7000,
		});
		// The room syncs isTemporary=false back, which hides this banner.
	} catch (err) {
		console.error(err);
		toastStore.addToast({
			style: ToastStyle.Error,
			content: i18n.global.t("keep-room.failed"),
			duration: 8000,
		});
	} finally {
		busy.value = false;
	}
}

defineExpose({ keep, canKeep });
</script>

<style lang="scss" scoped>
.keep-room {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 10px 12px;
	border: 1px solid var(--line);
	border-radius: 10px;
	background: color-mix(in srgb, var(--primary) 8%, var(--card));
	color: var(--foreground);
}

.keep-room-icon {
	flex: none;
	color: var(--primary);
}

.keep-room-copy {
	display: flex;
	min-width: 0;
	flex-direction: column;
	gap: 2px;
}

.keep-room-title {
	margin: 0;
	font-size: 0.86rem;
	font-weight: 600;
}

.keep-room-text {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.78rem;
	line-height: 1.4;
}

.keep-room-dismiss {
	flex: none;
	margin-left: auto;
}
</style>
