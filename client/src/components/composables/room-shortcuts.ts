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
	} = options;

	const shortcuts = new KeyboardShortcuts();
	let lastHeldSeekAt = Number.NEGATIVE_INFINITY;
	let arrowHoldTimer: ReturnType<typeof setTimeout> | null = null;
	let arrowHoldPlaying = false;

	function armArrowHold() {
		if (arrowHoldTimer !== null || arrowHoldPlaying) {
			return;
		}
		arrowHoldTimer = setTimeout(() => {
			arrowHoldTimer = null;
			arrowHoldPlaying = temporarySpeed.start();
		}, ARROW_HOLD_MS);
	}

	function releaseArrowHold() {
		if (arrowHoldTimer !== null) {
			clearTimeout(arrowHoldTimer);
			arrowHoldTimer = null;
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
		if (granted("playback.seek")) {
			seekDelta(store.state.settings.seekSeconds);
		}
		armArrowHold();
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
			volume.volume.value = clamp(
				volume.volume.value + 5 * (e.code === "ArrowDown" ? -1 : 1),
				0,
				100,
			);
			activateVideoControls();
		},
	);
	shortcuts.bind({ code: "KeyM" }, () => {
		volume.isMuted.value = !volume.isMuted.value;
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
	shortcuts.bind({ code: "KeyT" }, () => {
		// Opening chat with the keyboard should leave the caret in the composer, so the next
		// keystroke types instead of triggering another shortcut.
		if (chatOpen.value) {
			setChatActivated(false);
		} else {
			activateAndFocusChat();
		}
	});
	shortcuts.bind([{ code: "Enter" }, { code: "NumpadEnter" }], () => activateAndFocusChat());
	shortcuts.bind({ code: "KeyF" }, () => {
		void toggleFullscreen();
	});
	shortcuts.bind({ code: "Slash", shiftKey: true }, () => {
		shortcutHelp.value = true;
	});
	shortcuts.bind({ code: "Escape" }, () => {
		if (chatOpen.value) {
			setChatActivated(false);
		} else if (store.state.fullscreen) {
			void exitFullscreen();
		}
	});
	shortcuts.bind({ code: "F12", ctrlKey: true, shiftKey: true }, () => {
		debugMode.value = !debugMode.value;
	});

	function onKeyDown(e: KeyboardEvent) {
		shortcuts.handleKeyDown(e);
	}
	function onKeyUp(e: KeyboardEvent) {
		if (e.code === "ArrowRight") {
			releaseArrowHold();
		}
	}
	function onWindowBlur() {
		releaseArrowHold();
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
