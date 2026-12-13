<template>
	<v-btn
		variant="text"
		icon
		v-if="isBrowserSupported"
		:disabled="!currentVideo"
		:aria-pressed="isActive"
		class="media-control"
		:aria-label="$t('room.pip')"
		@click="toggle()"
	>
		<v-icon
			:icon="
				isActive ? mdiPictureInPictureBottomRight : mdiPictureInPictureBottomRightOutline
			"
		/>
		<v-tooltip activator="parent" location="top" :disabled="!canHover">
			{{ $t("room.pip") }}
		</v-tooltip>
	</v-btn>
</template>

<script lang="ts" setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useMediaQuery } from "@vueuse/core";
import { mdiPictureInPictureBottomRight, mdiPictureInPictureBottomRightOutline } from "@mdi/js";
import { i18n } from "@/i18n";
import { ToastStyle } from "@/models/toast";
import { useStore } from "@/store";
import { useMediaPlayer } from "@/components/composables";
import {
	isPictureInPictureSupported,
	togglePictureInPicture,
	type PictureInPictureFailure,
} from "@/util/picture-in-picture";
import toast from "@/util/toast";

const store = useStore();
const controls = useMediaPlayer();
const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
const isActive = ref(false);
const currentVideo = ref<HTMLVideoElement | null>(null);
let observer: MutationObserver | null = null;

/**
 * Firefox only shipped this API in 153, and both Chrome and Firefox can switch it off — a page
 * that merely checks that the property exists shows a button that always fails.
 */
const isBrowserSupported = isPictureInPictureSupported();

/**
 * The player's own element first: the room rebuilds it on a CORS fallback, and a queue preview
 * can put another `<video>` in the document before this one.
 */
function resolveVideo(): HTMLVideoElement | null {
	const owned = controls.player.value?.getVideoElement?.();
	if (owned) {
		return owned;
	}
	const container = document.querySelector(".player-container");
	return container?.querySelector("video") ?? document.querySelector("video");
}

function syncActive() {
	isActive.value =
		!!currentVideo.value && document.pictureInPictureElement === currentVideo.value;
}

function attachVideo(video: HTMLVideoElement | null) {
	if (currentVideo.value) {
		currentVideo.value.removeEventListener("enterpictureinpicture", syncActive);
		currentVideo.value.removeEventListener("leavepictureinpicture", syncActive);
		currentVideo.value.removeEventListener("loadedmetadata", syncActive);
	}
	if (video) {
		video.addEventListener("enterpictureinpicture", syncActive);
		video.addEventListener("leavepictureinpicture", syncActive);
		// Firefox sets `pictureInPictureElement` without guaranteeing the order of its events;
		// reading the state back on the element's own lifecycle keeps the icon honest.
		video.addEventListener("loadedmetadata", syncActive);
	}
	currentVideo.value = video;
	syncActive();
}

function observeVideo() {
	const video = resolveVideo();
	if (video !== currentVideo.value) {
		attachVideo(video);
	}
}

watch(
	[() => controls.player.value, () => store.state.room.currentSource?.id],
	() => {
		observeVideo();
		void nextTick(observeVideo);
	},
	{ flush: "post" },
);

onMounted(() => {
	observeVideo();
	// Scope the MutationObserver to the player subtree (not document.body) so chat/toast/dialog
	// updates across the app never wake this observer.
	const playerHost = document.querySelector(".player-container");
	if (playerHost && typeof MutationObserver !== "undefined") {
		observer = new MutationObserver(() => observeVideo());
		observer.observe(playerHost, { childList: true, subtree: true });
	}
});

onUnmounted(() => {
	attachVideo(null);
	observer?.disconnect();
	observer = null;
});

function failureMessage(failure: PictureInPictureFailure): string {
	return i18n.global.t(
		failure === "unsupported" || failure === "disabled"
			? "room.pip-unavailable"
			: "room.pip-failed",
	);
}

async function toggle() {
	const video = resolveVideo();
	if (video !== currentVideo.value) {
		attachVideo(video);
	}
	const outcome = await togglePictureInPicture(video);
	syncActive();
	if (outcome === "entered" || outcome === "left") {
		return;
	}
	// The old handler only logged this, so a refused request looked like a broken button —
	// which is exactly what Firefox's pref and its metadata rule look like from the outside.
	toast.add({
		style: ToastStyle.Error,
		content: failureMessage(outcome),
		duration: 6000,
	});
}
</script>

<style lang="scss" scoped>
@use "./media-controls.scss";
</style>
