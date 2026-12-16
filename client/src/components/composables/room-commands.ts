import { computed, nextTick, onMounted, onUnmounted, ref, type Ref } from "vue";
import type { Router } from "vue-router";
import type { PermissionName } from "ott-common/permissions";
import type { QueueItem, Video } from "ott-common/models/video";
import { useSettingsStore } from "@/store";
import { RoomLayoutMode } from "@/stores/settings";
import type { RoomApi } from "@/util/roomapi";
import type { MediaPlayerV2, useCaptions, usePlaybackRate, useVolume } from "./media-player";
import type { RoomSidebarTab } from "./room-sidebar";

const APPLE_PLATFORM = /(Mac|iPhone|iPad|iPod)/i;

export interface RoomChatCommandHandle {
	activateAndFocus(): void;
	setActivated(active: boolean): void;
}

export interface RoomSettingsFormHandle {
	loadRoomSettings(): Promise<void>;
	$el: HTMLElement;
}

export interface UseRoomCommandsOptions {
	router: Router;
	roomapi: RoomApi;
	granted: (permission: PermissionName) => boolean;
	currentSource: Readonly<Ref<Video | null>>;
	player: MediaPlayerV2;
	volume: ReturnType<typeof useVolume>;
	playbackRate: ReturnType<typeof usePlaybackRate>;
	captions: ReturnType<typeof useCaptions>;
	danmakuAvailable: Readonly<Ref<boolean>>;
	toggleFullscreen: () => void | Promise<unknown>;
	activateVideoControls: () => void;
	chat: Readonly<Ref<RoomChatCommandHandle | null>>;
	chatOpen: Readonly<Ref<boolean>>;
	chatDockedInSidebar: Readonly<Ref<boolean>>;
	voice: {
		available: Readonly<Ref<boolean>>;
		joined: Readonly<Ref<boolean>>;
		join: () => Promise<void> | void;
		leave: () => void;
		toggleMute: () => void;
	};
	sidebar: {
		toggle: () => void;
		switchTab: (tab: RoomSidebarTab) => void;
	};
	queueTab: Ref<number>;
	pendingAdd: Ref<{ text: string } | { emby: true } | null>;
	settingsTabLoaded: Ref<boolean>;
	roomSettingsForm: Readonly<Ref<RoomSettingsFormHandle | null>>;
	goTo: (target: HTMLElement) => unknown;
	cancelPreparation: () => void;
	openPreferences: () => void;
}

export function useRoomCommands(options: UseRoomCommandsOptions) {
	const settingsStore = useSettingsStore();
	const {
		router,
		roomapi,
		granted,
		currentSource,
		player,
		volume,
		playbackRate,
		captions,
		danmakuAvailable,
		toggleFullscreen,
		activateVideoControls,
		chat,
		chatOpen,
		chatDockedInSidebar,
		voice,
		sidebar,
		queueTab,
		pendingAdd,
		settingsTabLoaded,
		roomSettingsForm,
		goTo,
		cancelPreparation,
		openPreferences,
	} = options;

	const isApplePlatform =
		typeof navigator !== "undefined" &&
		APPLE_PLATFORM.test(navigator.platform || navigator.userAgent || "");
	const commandPaletteShortcut = isApplePlatform ? "⌘K" : "Ctrl K";
	const commandPaletteOpen = ref(false);
	const commandPaletteLoaded = ref(false);

	function openCommandPalette() {
		commandPaletteLoaded.value = true;
		commandPaletteOpen.value = true;
	}

	function onPaletteHotkey(e: KeyboardEvent) {
		if (e.code !== "KeyK" || !(e.ctrlKey || e.metaKey) || e.altKey) {
			return;
		}
		e.preventDefault();
		// Second press closes, so the same keystroke both summons and dismisses it.
		if (commandPaletteOpen.value) {
			commandPaletteOpen.value = false;
		} else {
			openCommandPalette();
		}
	}

	onMounted(() => window.addEventListener("keydown", onPaletteHotkey));
	onUnmounted(() => window.removeEventListener("keydown", onPaletteHotkey));

	const captionsSupportedForPalette = computed(
		() =>
			currentSource.value?.service === "youtube" ||
			(captions.isCaptionsSupported.value && captions.captionsTracks.value.length > 0),
	);
	const pipBrowserSupported = computed(() => {
		if (typeof document === "undefined") {
			return false;
		}
		const pipDoc = document as Document & { pictureInPictureEnabled?: boolean };
		return Boolean(pipDoc.pictureInPictureEnabled);
	});

	function openRoomSettingsTab() {
		settingsTabLoaded.value = true;
		queueTab.value = 2;
		void nextTick().then(() => {
			if (!roomSettingsForm.value) {
				return;
			}
			void roomSettingsForm.value.loadRoomSettings();
			goTo(roomSettingsForm.value.$el);
		});
	}

	function toggleChatCommand() {
		if (chatDockedInSidebar.value) {
			chat.value?.activateAndFocus();
		} else {
			chat.value?.setActivated(!chatOpen.value);
		}
	}

	function focusChatCommand() {
		chat.value?.activateAndFocus();
	}

	function toggleVoiceCommand() {
		if (!voice.available.value) {
			return;
		}
		if (voice.joined.value) {
			voice.leave();
		} else {
			void voice.join();
		}
	}

	function toggleVoiceMuteCommand() {
		if (!voice.available.value) {
			return;
		}
		if (voice.joined.value) {
			voice.toggleMute();
		} else {
			void voice.join();
		}
	}

	function toggleSidebarCommand() {
		sidebar.toggle();
	}

	function switchSidebarTabCommand(tab: RoomSidebarTab) {
		sidebar.switchTab(tab);
	}

	function navigateCommand(path: string) {
		void router.push(path);
	}

	function skipVideo() {
		if (!granted("playback.skip")) {
			return;
		}
		cancelPreparation();
		roomapi.skip();
	}

	function stepPlaybackRate(direction: -1 | 1) {
		if (!granted("playback.speed") || !currentSource.value?.id) {
			return;
		}
		const rates = playbackRate.availablePlaybackRates.value.length
			? playbackRate.availablePlaybackRates.value
			: [0.5, 0.75, 1, 1.25, 1.5, 2];
		const current = playbackRate.playbackRate.value || 1;
		let idx = rates.findIndex(r => Math.abs(r - current) < 0.01);
		if (idx < 0) {
			idx = rates.reduce(
				(best, r, i) =>
					Math.abs(r - current) < Math.abs(rates[best] - current) ? i : best,
				0,
			);
		}
		const nextIdx = Math.min(rates.length - 1, Math.max(0, idx + direction));
		if (rates[nextIdx] !== undefined && Math.abs(rates[nextIdx] - current) >= 0.01) {
			roomapi.setPlaybackRate(rates[nextIdx]);
		}
	}

	function setPlaybackRateCommand(rate: number) {
		if (!granted("playback.speed") || !currentSource.value?.id) {
			return;
		}
		roomapi.setPlaybackRate(rate);
	}

	function setVolumeCommand(nextVol: number) {
		const clamped = Math.min(100, Math.max(0, Math.round(nextVol)));
		if (volume.isMuted.value && clamped > 0) {
			volume.isMuted.value = false;
		}
		volume.volume.value = clamped;
		activateVideoControls();
	}

	function adjustVolumeCommand(delta: number) {
		setVolumeCommand(volume.volume.value + delta);
	}

	function toggleMuteCommand() {
		volume.isMuted.value = !volume.isMuted.value;
		activateVideoControls();
	}

	function toggleCaptionsCommand() {
		if (!captionsSupportedForPalette.value) {
			return;
		}
		captions.toggleEnabled();
	}

	function toggleDanmakuCommand() {
		if (!danmakuAvailable.value) {
			return;
		}
		settingsStore.update({
			danmakuEnabled: !settingsStore.danmakuEnabled,
		});
	}

	function togglePipCommand() {
		if (!pipBrowserSupported.value) {
			return;
		}
		const video =
			player.player.value?.getVideoElement?.() ??
			document.querySelector<HTMLVideoElement>(".player-container video");
		if (!video) {
			return;
		}
		if (document.pictureInPictureElement) {
			void document.exitPictureInPicture();
		} else {
			void video.requestPictureInPicture().catch(() => undefined);
		}
	}

	function toggleLayoutCommand() {
		settingsStore.update({
			roomLayout:
				settingsStore.roomLayout === RoomLayoutMode.theater
					? RoomLayoutMode.default
					: RoomLayoutMode.theater,
		});
	}

	function toggleFullscreenCommand() {
		void toggleFullscreen();
	}

	function openEmbyFromPalette() {
		queueTab.value = 1;
		pendingAdd.value = { emby: true };
	}

	function playQueueItem(video: QueueItem) {
		if (granted("manage-queue.play-now")) {
			roomapi.playNow(video);
		}
	}

	return {
		commandPaletteShortcut,
		commandPaletteOpen,
		commandPaletteLoaded,
		openCommandPalette,
		captionsSupportedForPalette,
		pipBrowserSupported,
		openPreferences,
		openRoomSettingsTab,
		toggleChatCommand,
		focusChatCommand,
		toggleVoiceCommand,
		toggleVoiceMuteCommand,
		toggleSidebarCommand,
		switchSidebarTabCommand,
		navigateCommand,
		skipVideo,
		stepPlaybackRate,
		setPlaybackRateCommand,
		setVolumeCommand,
		adjustVolumeCommand,
		toggleMuteCommand,
		toggleCaptionsCommand,
		toggleDanmakuCommand,
		togglePipCommand,
		toggleLayoutCommand,
		toggleFullscreenCommand,
		openEmbyFromPalette,
		playQueueItem,
	};
}
