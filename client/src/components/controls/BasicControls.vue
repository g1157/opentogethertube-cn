<template>
	<div>
		<v-btn
			v-if="!compact"
			variant="text"
			icon
			@click="seekDelta(-seekStep)"
			:disabled="disabled || !granted('playback.seek')"
			class="media-control"
			:aria-label="$t('room.rewind', { seconds: seekStep })"
		>
			<v-icon :icon="mdiChevronLeft" />
			<v-tooltip activator="parent" location="top" :disabled="!canHover">
				<span>{{ $t("room.rewind", { seconds: seekStep }) }}</span>
				<kbd class="ott-kbd-hint">←</kbd>
			</v-tooltip>
		</v-btn>
		<v-btn
			variant="text"
			icon
			@click="togglePlayback()"
			:disabled="disabled || (!needsLocalPlayback && !granted('playback.play-pause'))"
			class="media-control"
			data-cy="playback-toggle"
			:aria-label="needsLocalPlayback ? $t('common.play') : $t('room.play-pause')"
			:aria-pressed="isPlayingVisual"
		>
			<v-icon :icon="isPlayingVisual ? mdiPause : mdiPlay" />
			<v-tooltip activator="parent" location="top" :disabled="!canHover">
				<span>{{ needsLocalPlayback ? $t("common.play") : $t("room.play-pause") }}</span>
				<kbd class="ott-kbd-hint">Space</kbd>
			</v-tooltip>
		</v-btn>
		<v-btn
			variant="text"
			icon
			@click="seekDelta(seekStep)"
			v-if="!compact"
			:disabled="disabled || !granted('playback.seek')"
			class="media-control"
			:aria-label="$t('room.skip', { seconds: seekStep })"
		>
			<v-icon :icon="mdiChevronRight" />
			<v-tooltip activator="parent" location="top" :disabled="!canHover">
				<span>{{ $t("room.skip", { seconds: seekStep }) }}</span>
				<kbd class="ott-kbd-hint">→</kbd>
			</v-tooltip>
		</v-btn>
		<v-btn
			variant="text"
			icon
			@click="skip()"
			v-if="!compact"
			:disabled="disabled || !granted('playback.skip')"
			class="media-control"
			:aria-label="
				store.state.room.enableVoteSkip ? $t('room.next-video-vote') : $t('room.next-video')
			"
		>
			<v-icon :icon="mdiSkipForward" />
			<v-tooltip activator="parent" location="top" :disabled="!canHover">
				<span>
					{{
						store.state.room.enableVoteSkip
							? $t("room.next-video-vote")
							: $t("room.next-video")
					}}
				</span>
				<kbd class="ott-kbd-hint">End</kbd>
			</v-tooltip>
		</v-btn>
	</div>
</template>

<script lang="ts" setup>
import { mdiChevronLeft, mdiPlay, mdiPause, mdiChevronRight, mdiSkipForward } from "@mdi/js";
import clamp from "lodash/clamp";
import { computed, inject, onMounted, onUnmounted, watch } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { useStore } from "@/store";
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

const store = useStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const actions = inject(PlayerActionsKey, undefined);
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const needsLocalPlayback = computed(() => actions?.playbackBlocked.value ?? false);
const isPlayingVisual = computed(
	() =>
		Boolean(store.state.room.isPlaying) &&
		Boolean(store.state.room.currentSource?.id) &&
		!needsLocalPlayback.value,
);
// The arrow keys, the swipe gesture and these buttons share one step, so the label and
// the actual jump always agree.
const seekStep = computed(() => store.state.settings.seekSeconds);

// Setup Media Session API handlers for the controls in PiP
onMounted(() => {
	if ("mediaSession" in navigator) {
		navigator.mediaSession.setActionHandler("play", () => {
			if (needsLocalPlayback.value || granted("playback.play-pause")) {
				togglePlayback();
			}
		});

		navigator.mediaSession.setActionHandler("pause", () => {
			if (granted("playback.play-pause")) {
				togglePlayback();
			}
		});

		navigator.mediaSession.setActionHandler("nexttrack", () => {
			if (granted("playback.skip")) {
				skip();
			}
		});
	}
});

// The PiP window (and the OS media keys) draw their play/pause control from this state. Leaving
// it unset made the floating window offer "play" over a playing video, and a press then looked
// like it did nothing.
watch(
	() => store.state.room.isPlaying,
	playing => {
		if ("mediaSession" in navigator) {
			navigator.mediaSession.playbackState = playing ? "playing" : "paused";
		}
	},
	{ immediate: true },
);

onUnmounted(() => {
	if ("mediaSession" in navigator) {
		navigator.mediaSession.setActionHandler("play", null);
		navigator.mediaSession.setActionHandler("pause", null);
		navigator.mediaSession.setActionHandler("nexttrack", null);
	}
});

/** Send a message to play or pause the video, depending on the current state. */
function togglePlayback() {
	if (actions) {
		actions.togglePlayback();
		return;
	}
	if (!store.state.room.currentSource?.id) {
		// Nothing to play; an idle room must not gain a phantom isPlaying.
		return;
	}
	if (store.state.room.isPlaying) {
		roomapi.pause();
		emit("pause");
	} else {
		roomapi.play();
		emit("play");
	}
}

function seekDelta(delta: number) {
	const length =
		resolveVideoLength(store.state.room.currentSource?.length, store.state.playerDuration) ?? 0;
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

<style lang="scss" scoped>
@use "./media-controls.scss";
</style>
