<template>
	<div v-if="waitingNames" class="buffer-gate-notice" role="status" data-cy="buffer-gate-notice">
		<v-icon :icon="mdiProgressDownload" size="small" />
		<span>{{ $t("room.buffer-gate-waiting", { names: waitingNames }) }}</span>
	</div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { mdiProgressDownload } from "@mdi/js";
import { BufferGateMode, PlayerStatus } from "ott-common/models/types";
import { useRoomStore, useUsersStore } from "@/store";

const roomStore = useRoomStore();
const usersStore = useUsersStore();
const { locale } = useI18n();

function formatNameList(names: string[], loc: string): string {
	if (names.length <= 1) {
		return names[0] ?? "";
	}
	if (typeof Intl !== "undefined" && typeof Intl.ListFormat === "function") {
		try {
			return new Intl.ListFormat(loc || undefined, {
				style: "short",
				type: "conjunction",
			}).format(names);
		} catch {
			// Fall back to locale-neutral separator when the locale tag is unsupported.
		}
	}
	return names.join(", ");
}

const waitingNames = computed(() => {
	const room = roomStore;
	// A solo room holds the clock regardless of the setting, so its notice must not require
	// the opt-in value there; in a shared room only the setting can pause everyone.
	const soloRoom = usersStore.users.size <= 1;
	if (
		(room.bufferGateMode !== BufferGateMode.Pause && !soloRoom) ||
		room.isPlaying ||
		!room.currentSource ||
		room.playbackPreparation ||
		room.temporaryPlaybackSpeed
	) {
		return "";
	}
	// Existing room/user sync is sufficient. This describes buffering, not who paused the room.
	// One viewer's stall holds the room too, so a solo room shows the notice as well.
	const names: string[] = [];
	for (const viewer of usersStore.users.values()) {
		if (!room.grants.granted(viewer.role, "playback.play-pause")) {
			continue;
		}
		if (viewer.status === PlayerStatus.buffering) {
			names.push(viewer.name);
		}
	}
	return formatNameList(names, locale.value);
});
</script>

<style scoped>
.buffer-gate-notice {
	position: absolute;
	top: 3.5rem;
	left: 50%;
	transform: translateX(-50%);
	z-index: 3;
	display: flex;
	align-items: center;
	gap: 0.4rem;
	max-width: calc(100% - 2rem);
	padding: 0.45rem 0.7rem;
	border-radius: 0.5rem;
	background: rgb(0 0 0 / 75%);
	color: white;
	font-size: 0.875rem;
	pointer-events: none;
}
.buffer-gate-notice span {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
</style>
