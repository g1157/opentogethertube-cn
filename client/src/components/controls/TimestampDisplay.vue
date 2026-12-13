<template>
	<div class="media-control timestamp-display">
		<ClickToEdit
			:model-value="currentPosition"
			:disabled="disabled"
			:aria-label="$t('player.progress')"
			@change="seek"
			:value-formatter="secondsToTimestamp"
			:value-parser="timestampToSeconds"
		/>
		<span class="video-length-separator">/</span>
		<span class="video-length">
			{{ lengthDisplay }}
		</span>
	</div>
</template>

<script lang="ts" setup>
import { computed, inject } from "vue";
import { useStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { PlayerActionsKey } from "@/util/player-actions";
import { secondsToTimestamp, timestampToSeconds } from "@/util/timestamp";
import { resolveVideoLength } from "@/util/video-length";
import ClickToEdit from "../ClickToEdit.vue";

withDefaults(
	defineProps<{
		currentPosition?: number;
		disabled?: boolean;
	}>(),
	{
		currentPosition: 0,
		disabled: false,
	},
);

const store = useStore();
const roomapi = useRoomApi(useConnection());
const actions = inject(PlayerActionsKey, undefined);
function seek(position: number) {
	if (actions) {
		actions.seek(position);
	} else {
		roomapi.seek(position);
	}
}

const lengthDisplay = computed(() => {
	const length = resolveVideoLength(
		store.state.room.currentSource?.length,
		store.state.playerDuration,
	);
	return secondsToTimestamp(length ?? 0);
});
</script>

<style lang="scss" scoped>
@use "./media-controls.scss";

.timestamp-display {
	font-family: var(--font-mono);
	font-size: 0.82rem;
	font-variant-numeric: tabular-nums;
	letter-spacing: 0.01em;
}

.video-length-separator {
	opacity: 0.55;
	margin: 0 3px;
}

.video-length {
	opacity: 0.8;
}
</style>
