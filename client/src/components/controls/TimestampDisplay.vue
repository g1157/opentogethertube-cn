<template>
	<div class="media-control">
		<ClickToEdit
			:model-value="currentPosition"
			:disabled="disabled"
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
import { useRoomStore, useAppStore } from "@/store";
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

const roomStore = useRoomStore();
const appStore = useAppStore();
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
	const length = resolveVideoLength(roomStore.currentSource?.length, appStore.playerDuration);
	return secondsToTimestamp(length ?? 0);
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";
</style>

<style lang="scss" scoped>
@media (pointer: coarse) {
	.media-control :deep(.editable) {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding-inline: 6px;
	}
}
</style>
