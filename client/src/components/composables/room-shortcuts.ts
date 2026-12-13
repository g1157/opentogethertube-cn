import { onMounted, onUnmounted, provide, type Ref } from "vue";
import clamp from "lodash/clamp";
import type { PermissionName } from "ott-common/permissions";
import type { Store } from "vuex";
import type { FullOTTStoreState } from "@/store";
import { KeyboardShortcuts, RoomKeyboardShortcutsKey } from "@/util/keyboard-shortcuts";
import type { RoomApi } from "@/util/roomapi";

export interface UseRoomShortcutsOptions {
	store: Store<FullOTTStoreState>;
	roomapi: RoomApi;
	granted: (permission: PermissionName) => boolean;
	mediaPlaybackBlocked: Readonly<Ref<boolean>>;
	togglePlayback: () => void;
	seekDelta: (delta: number) => void;
	requestRoomSeek: (position: number) => void;
	cancelPreparation: () => void;
	temporarySpeed: { start: () => boolean; stop: () => void };
	volume: { volume: Ref<number>; isMuted: Ref<boolean> };
	danmakuAvailable: Readonly<Ref<boolean>>;
	activateVideoControls: () => void;
	chatOpen: Readonly<Ref<boolean>>;
	setChatActivated: (active: boolean) => void;
	activateAndFocusChat: () => void;
	toggleFullscreen: () => void | Promise<unknown>;
	exitFullscreen: () => void | Promise<unknown>;
	shortcutHelp: Ref<boolean>;
	debugMode: Ref<boolean>;
	statsOpen?: Ref<boolean>;
	onOpenCommandPalette?: () => void;
	onVolumeAdjust?: (percent: number) => void;
	onStepRate?: (direction: -1 | 1) => void;
	onToggleCaptions?: () => void;
	onToggleLayout?: () => void;
	onToggleSidebar?: () => void;
	onTogglePip?: () => void;
	onToggleVoice?: () => void;
	onOpenRoomSettings?: () => void;
}

// Holding the right arrow plays fast, the way the touch hold does: a tap still seeks one
// step, and only a hold long enough to mean it starts the room's temporary speed.
const ARROW_HOLD_MS = 500;
/**
 * A held seek key repeats faster than the room can settle; one step per this interval
 * keeps the walk going without burning the message budget.
 */
const HELD_SEEK_MIN_INTERVAL_MS = 150;

/**
 * Room keyboard shortcut registry and right-arrow hold temporary-speed gesture.
 */
export function useRoomShortcuts(options: UseRoomShortcutsOptions) {
	const {
		store,
		roomapi,
		granted,
		mediaPlaybackBlocked,
		togglePlayback,
		seekDelta,
		requestRoomSeek,
		cancelPreparation,
		temporarySpeed,
		volume,
		danmakuAvailable,
		activateVideoControls,
		chatOpen,
		setChatActivated,
		activateAndFocusChat,
		toggleFullscreen,
		exitFullscreen,
		shortcutHelp,
		debugMode,
		statsOpen,
		onOpenCommandPalette,
		onVolumeAdjust,
		onStepRate,
		onToggleCaptions,
		onToggleLayout,
		onToggleSidebar,
		onTogglePip,
		onToggleVoice,
		onOpenRoomSettings,
	} = options;

	const shortcuts = new KeyboardShortcuts();
	let lastHeldSeekAt = Number.NEGATIVE_INFINITY;
	let arrowHoldTimer: ReturnType<typeof setTimeout> | null = null;
	let arrowHoldPlaying = false;
	let arrowDeferredSeek = false;

	function armArrowHold() {
		if (arrowHoldTimer !== null || arrowHoldPlaying) {
			return;
		}
		arrowHoldTimer = setTimeout(() => {
			arrowHoldTimer = null;
			arrowDeferredSeek = false;
			arrowHoldPlaying = temporarySpeed.start();
		}, ARROW_HOLD_MS);
	}

	function releaseArrowHold(commitTapSeek = false) {
		if (arrowHoldTimer !== null) {
			clearTimeout(arrowHoldTimer);
			arrowHoldTimer = null;
		}
		if (commitTapSeek && arrowDeferredSeek && !arrowHoldPlaying) {
			arrowDeferredSeek = false;
			if (granted("playback.seek")) {
				seekDelta(store.state.settings.seekSeconds);
			}
		} else {
			arrowDeferredSeek = false;
		}
		if (arrowHoldPlaying) {
			arrowHoldPlaying = false;
			temporarySpeed.stop();
		}
	}

	shortcuts.bind([{ code: "Space" }, { code: "KeyK" }], () => {
		if (mediaPlaybackBlocked.value || granted("playback.play-pause")) {
			togglePlayback();
		}
	});
	shortcuts.bind({ code: "ArrowRight", repeat: true }, (e: KeyboardEvent) => {
		if (e.repeat) {
			return;
		}
		const canHoldSpeed =
			store.state.room.isPlaying &&
			!mediaPlaybackBlocked.value &&
			Boolean(store.state.room.currentSource?.id);
		if (canHoldSpeed) {
			// Defer the seek until keyup so holding ArrowRight for 2x speed never skips content first.
			arrowDeferredSeek = true;
			armArrowHold();
			return;
		}
		if (granted("playback.seek")) {
			seekDelta(store.state.settings.seekSeconds);
		}
	});
	shortcuts.bind(
		["ArrowLeft", "KeyJ", "KeyL"].map(code => ({ code, repeat: true })),
		(e: KeyboardEvent) => {
			if (!granted("playback.seek")) {
				return;
			}
			const now = performance.now();
			if (e.repeat && now - lastHeldSeekAt < HELD_SEEK_MIN_INTERVAL_MS) {
				return;
			}
			lastHeldSeekAt = now;
			const backward = e.code === "ArrowLeft" || e.code === "KeyJ";
			const step = store.state.settings.seekSeconds;
			seekDelta(backward ? -step : step);
		},
	);
	shortcuts.bind({ code: "Home" }, () => {
		if (granted("playback.seek")) {
			requestRoomSeek(0);
		}
	});
	shortcuts.bind({ code: "End" }, () => {
		if (granted("playback.skip")) {
			cancelPreparation();
			roomapi.skip();
		}
	});
	shortcuts.bind(
		[
			{ code: "ArrowUp", repeat: true },
			{ code: "ArrowDown", repeat: true },
		],
		(e: KeyboardEvent) => {
			const next = clamp(volume.volume.value + 5 * (e.code === "ArrowDown" ? -1 : 1), 0, 100);
			volume.volume.value = next;
			onVolumeAdjust?.(next);
			activateVideoControls();
		},
	);
	shortcuts.bind({ code: "KeyM" }, () => {
		volume.isMuted.value = !volume.isMuted.value;
		onVolumeAdjust?.(volume.isMuted.value ? 0 : volume.volume.value);
		activateVideoControls();
	});
	shortcuts.bind({ code: "KeyD" }, () => {
		if (!danmakuAvailable.value) {
			return;
		}
		store.commit("settings/UPDATE", {
			danmakuEnabled: !store.state.settings.danmakuEnabled,
		});
		activateVideoControls();
	});
	shortcuts.bind({ code: "KeyT" }, () => setChatActivated(!chatOpen.value));
	shortcuts.bind([{ code: "Enter" }, { code: "NumpadEnter" }], () => activateAndFocusChat());
	shortcuts.bind({ code: "KeyF" }, () => {
		void toggleFullscreen();
	});
	shortcuts.bind([{ code: "BracketLeft" }, { code: "Comma", shiftKey: true }], () => {
		onStepRate?.(-1);
	});
	shortcuts.bind([{ code: "BracketRight" }, { code: "Period", shiftKey: true }], () => {
		onStepRate?.(1);
	});
	shortcuts.bind({ code: "KeyC" }, () => {
		onToggleCaptions?.();
		activateVideoControls();
	});
	shortcuts.bind({ code: "KeyW" }, () => {
		onToggleLayout?.();
	});
	shortcuts.bind({ code: "KeyN" }, () => {
		onToggleSidebar?.();
	});
	shortcuts.bind({ code: "KeyI" }, () => {
		if (statsOpen) {
			statsOpen.value = !statsOpen.value;
		}
	});
	shortcuts.bind({ code: "KeyP" }, () => {
		onTogglePip?.();
	});
	shortcuts.bind({ code: "KeyV" }, () => {
		onToggleVoice?.();
	});
	shortcuts.bind({ code: "KeyS" }, () => {
		onOpenRoomSettings?.();
	});
	shortcuts.bind({ code: "Slash", shiftKey: true }, () => {
		shortcutHelp.value = true;
	});
	shortcuts.bind({ code: "Escape" }, () => {
		if (statsOpen?.value) {
			statsOpen.value = false;
		} else if (chatOpen.value) {
			setChatActivated(false);
		} else if (store.state.fullscreen) {
			void exitFullscreen();
		}
	});
	shortcuts.bind({ code: "F12", ctrlKey: true, shiftKey: true }, () => {
		debugMode.value = !debugMode.value;
	});

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof Element)) {
			return false;
		}
		return Boolean(
			target.closest(
				'input, textarea, select, [contenteditable="true"], [role="textbox"], [data-player-shortcuts="off"]',
			),
		);
	}

	function onKeyDown(e: KeyboardEvent) {
		if (
			onOpenCommandPalette &&
			(e.ctrlKey || e.metaKey) &&
			!e.altKey &&
			!e.shiftKey &&
			e.key.toLowerCase() === "k"
		) {
			e.preventDefault();
			onOpenCommandPalette();
			return;
		}
		// Support "?" on non-US keyboard layouts where "?" is not Shift+Slash.
		if (
			e.key === "?" &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.altKey &&
			!e.isComposing &&
			!isTypingTarget(e.target) &&
			!document.querySelector(".v-dialog.v-overlay--active, .v-menu.v-overlay--active")
		) {
			e.preventDefault();
			shortcutHelp.value = true;
			return;
		}
		shortcuts.handleKeyDown(e);
	}
	function onKeyUp(e: KeyboardEvent) {
		if (e.code === "ArrowRight") {
			releaseArrowHold(true);
		}
	}
	function onWindowBlur() {
		releaseArrowHold(false);
	}

	provide(RoomKeyboardShortcutsKey, shortcuts);

	onMounted(() => {
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onWindowBlur);
	});

	onUnmounted(() => {
		window.removeEventListener("keydown", onKeyDown);
		window.removeEventListener("keyup", onKeyUp);
		window.removeEventListener("blur", onWindowBlur);
		releaseArrowHold();
	});

	return { shortcuts, releaseArrowHold };
}
