<template>
	<div v-if="visible" class="keep-room" data-cy="keep-room-banner" role="status">
		<v-icon :icon="mdiBookmarkOutline" size="20" class="keep-room-icon" />
		<div class="keep-room-copy">
			<p class="keep-room-title">{{ $t("keep-room.title") }}</p>
			<p class="keep-room-text">{{ $t("keep-room.text") }}</p>
		</div>
		<v-btn
			class="keep-room-dismiss"
			variant="text"
			size="small"
			icon
			:aria-label="$t('keep-room.dismiss')"
			data-cy="keep-room-dismiss"
			@click="dismissed = true"
		>
			<v-icon :icon="mdiClose" size="18" />
		</v-btn>
		<v-btn
			color="primary"
			variant="flat"
			size="small"
			:loading="busy"
			data-cy="keep-room-action"
			@click="keep"
		>
			{{ $t("keep-room.action") }}
		</v-btn>
	</div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { mdiBookmarkOutline, mdiClose } from "@mdi/js";
import { Role } from "ott-common/models/types";
import { useStore } from "@/store";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { promoteRoom } from "@/util/roomcreator";
import { rememberRoom } from "@/util/recent-rooms";

const store = useStore();
const busy = ref(false);
const dismissed = ref(false);

/**
 * Only the person who could actually do it is offered the button: the owner, or anyone in a
 * room that has no owner yet (they claim it by logging in).
 */
const canKeep = computed(() => {
	if (!store.state.room.hasOwner) {
		return true;
	}
	return store.getters["users/self"]?.role === Role.Owner;
});

const hasSomethingToKeep = computed(() => store.state.room.queue.length > 0);

const visible = computed(
	() =>
		store.state.room.isTemporary &&
		canKeep.value &&
		hasSomethingToKeep.value &&
		!dismissed.value,
);

async function keep(): Promise<void> {
	if (busy.value) {
		return;
	}
	if (!store.state.user?.loggedIn) {
		// Keeping a room writes a row that has to belong to somebody.
		store.commit("misc/SET_LOGIN_FORM", true);
		return;
	}
	busy.value = true;
	try {
		await promoteRoom(store.state.room.name);
		rememberRoom({
			name: store.state.room.name,
			title: store.state.room.title,
			isTemporary: false,
		});
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Success,
			content: i18n.global.t("keep-room.done"),
			duration: 7000,
		});
		// The room syncs isTemporary=false back, which hides this banner.
	} catch (err) {
		console.error(err);
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Error,
			content: i18n.global.t("keep-room.failed"),
			duration: 8000,
		});
	} finally {
		busy.value = false;
	}
}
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
