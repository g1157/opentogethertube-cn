<template>
	<div class="transport-buttons">
		<UiButton
			v-if="!compact"
			variant="text"
			icon
			@click="seekDelta(-seekStep)"
			:disabled="disabled || !granted('playback.seek')"
			class="media-control"
			:aria-label="$t('room.rewind', { seconds: seekStep })"
		>
			<span class="jump-step backward" aria-hidden="true"
				><UiIcon :icon="mdiReplay" size="28" /><span>{{ seekStep }}</span></span
			>
			<UiTooltip activator="parent" location="bottom">
				<span>{{ $t("room.rewind", { seconds: seekStep }) }}</span>
			</UiTooltip>
		</UiButton>
		<UiButton
			variant="text"
			icon
			@click="togglePlayback()"
			:disabled="disabled || (!needsLocalPlayback && !granted('playback.play-pause'))"
			class="media-control"
			data-cy="playback-toggle"
			:aria-label="needsLocalPlayback ? $t('common.play') : $t('room.play-pause')"
		>
			<UiIcon
				:icon="
					roomStore.isPlaying && roomStore.currentSource?.id && !needsLocalPlayback
						? mdiPause
						: mdiPlay
				"
			/>
			<UiTooltip activator="parent" location="bottom">
				<span>{{ needsLocalPlayback ? $t("common.play") : $t("room.play-pause") }}</span>
			</UiTooltip>
		</UiButton>
		<UiButton
			variant="text"
			icon
			@click="seekDelta(seekStep)"
			v-if="!compact"
			:disabled="disabled || !granted('playback.seek')"
			class="media-control"
			:aria-label="$t('room.skip', { seconds: seekStep })"
		>
			<span class="jump-step forward" aria-hidden="true"
				><UiIcon :icon="mdiReplay" size="28" /><span>{{ seekStep }}</span></span
			>
			<UiTooltip activator="parent" location="bottom">
				<span>{{ $t("room.skip", { seconds: seekStep }) }}</span>
			</UiTooltip>
		</UiButton>
		<UiButton
			variant="text"
			icon
			@click="skip()"
			v-if="!compact"
			:disabled="disabled || !granted('playback.skip')"
			class="media-control"
			:aria-label="
				roomStore.enableVoteSkip ? $t('room.next-video-vote') : $t('room.next-video')
			"
		>
			<UiIcon :icon="mdiSkipForward" />
			<UiTooltip activator="parent" location="bottom">
				<span>
					{{
						roomStore.enableVoteSkip
							? $t("room.next-video-vote")
							: $t("room.next-video")
					}}
				</span>
			</UiTooltip>
		</UiButton>
	</div>
</template>

<script lang="ts" setup>
import { mdiReplay, mdiPlay, mdiPause, mdiSkipForward } from "@mdi/js";
import clamp from "lodash/clamp";
import { computed, inject } from "vue";
import { useSettingsStore, useRoomStore, useAppStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { PlayerActionsKey } from "@/util/player-actions";
import { resolveVideoLength } from "@/util/video-length";
import { useGrants } from "../composables/grants";

const props = withDefaults(
	defineProps<{
		currentPosition?: number;
		compact?: boolean;
		disabled?: boolean;
	}>(),
	{
		currentPosition: 0,
		disabled: false,
	},
);

const emit = defineEmits(["seek", "play", "pause", "skip"]);

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const appStore = useAppStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const actions = inject(PlayerActionsKey, undefined);
const needsLocalPlayback = computed(() => actions?.playbackBlocked.value ?? false);
// The arrow keys, the swipe gesture and these buttons share one step, so the label and
// the actual jump always agree.
const seekStep = computed(() => settingsStore.seekSeconds);

/** Send a message to play or pause the video, depending on the current state. */
function togglePlayback() {
	if (actions) {
		actions.togglePlayback();
		return;
	}
	if (!roomStore.currentSource?.id) {
		// Nothing to play; an idle room must not gain a phantom isPlaying.
		return;
	}
	if (roomStore.isPlaying) {
		roomapi.pause();
		emit("pause");
	} else {
		roomapi.play();
		emit("play");
	}
}

function seekDelta(delta: number) {
	const length =
		resolveVideoLength(roomStore.currentSource?.length, appStore.playerDuration) ?? 0;
	const position = clamp(props.currentPosition + delta, 0, length);
	if (actions) {
		actions.seek(position);
	} else {
		roomapi.seek(position);
	}
	emit("seek");
}

function skip() {
	roomapi.skip();
	emit("skip");
}
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./media-controls.scss";

.transport-buttons {
	display: inline-flex;
	align-items: center;

	.jump-step {
		display: grid;
		place-items: center;
		line-height: 1;

		> * {
			grid-area: 1 / 1;
		}

		> span {
			font-size: 10px;
			font-weight: 700;
			padding-top: 4px;
		}

		&.forward .ott-icon {
			transform: scaleX(-1);
		}
	}

	[data-cy="playback-toggle"]:not(:disabled) {
		background: radial-gradient(circle, white 60%, transparent 63%);
		color: #101318;
		border-radius: 50%;
	}
}
</style>
