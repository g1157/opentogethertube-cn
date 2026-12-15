import { computed, onUnmounted, ref, watch, type CSSProperties, type Ref } from "vue";

const PORTRAIT_CHAT_LOCK_CLASS = "ott-portrait-chat-lock";
const MIN_VIEWPORT_HEIGHT = 200;
const KEYBOARD_HEIGHT_DELTA = 100;

interface SavedScroll {
	x: number;
	y: number;
}

/**
 * Tracks the visible viewport above a mobile soft keyboard while portrait split-view chat is
 * open, locks background scrolling without mutating body inline styles (avoiding conflicts with
 * player-fullscreen.ts), and restores the pre-chat scroll position when closing.
 */
export function usePortraitChatViewport(
	active: Ref<boolean>,
	isFullscreen: Ref<boolean>,
	onViewportChange?: () => void,
) {
	const viewportTop = ref(0);
	const viewportHeight = ref(0);
	const keyboardOpen = ref(false);
	let savedScroll: SavedScroll | null = null;
	let listening = false;
	let wasKeyboardOpen = false;

	function restoreScroll(scroll: SavedScroll) {
		window.scrollTo({
			left: scroll.x,
			top: scroll.y,
			behavior: "auto",
		});
	}

	function syncViewport() {
		if (typeof window === "undefined") {
			return;
		}
		const vv = window.visualViewport;
		const nextTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
		const rawHeight = vv ? vv.height : window.innerHeight;
		const nextHeight = Math.max(MIN_VIEWPORT_HEIGHT, Math.round(rawHeight));
		// A pinch-zoom shrinks the visual viewport without opening a keyboard.
		const nextKeyboardOpen =
			vv && (vv.scale ?? 1) <= 1.01
				? window.innerHeight - vv.height > KEYBOARD_HEIGHT_DELTA
				: false;

		viewportTop.value = nextTop;
		viewportHeight.value = nextHeight;
		keyboardOpen.value = nextKeyboardOpen;

		// If the browser nudged document scroll while typing, snap back as soon as the keyboard
		// dismisses so the user never has to manually scroll back up to the player.
		if (wasKeyboardOpen && !nextKeyboardOpen && savedScroll && !isFullscreen.value) {
			if (window.scrollX !== savedScroll.x || window.scrollY !== savedScroll.y) {
				restoreScroll(savedScroll);
			}
		}
		wasKeyboardOpen = nextKeyboardOpen;
		onViewportChange?.();
	}

	function attach() {
		if (listening || typeof window === "undefined") {
			return;
		}
		listening = true;
		savedScroll = { x: window.scrollX, y: window.scrollY };
		wasKeyboardOpen = false;
		document.documentElement.classList.add(PORTRAIT_CHAT_LOCK_CLASS);
		window.visualViewport?.addEventListener("resize", syncViewport);
		window.visualViewport?.addEventListener("scroll", syncViewport);
		window.addEventListener("resize", syncViewport);
		syncViewport();
	}

	function detach(restorePosition: boolean) {
		if (!listening || typeof window === "undefined") {
			return;
		}
		listening = false;
		window.visualViewport?.removeEventListener("resize", syncViewport);
		window.visualViewport?.removeEventListener("scroll", syncViewport);
		window.removeEventListener("resize", syncViewport);
		document.documentElement.classList.remove(PORTRAIT_CHAT_LOCK_CLASS);
		const scrollToRestore = savedScroll;
		savedScroll = null;
		wasKeyboardOpen = false;
		keyboardOpen.value = false;
		if (restorePosition && scrollToRestore && !isFullscreen.value) {
			restoreScroll(scrollToRestore);
		}
	}

	watch(
		active,
		isActive => {
			if (isActive) {
				attach();
			} else {
				detach(true);
			}
		},
		{ immediate: true, flush: "sync" },
	);

	onUnmounted(() => {
		detach(false);
	});

	const style = computed<CSSProperties | undefined>(() => {
		if (!active.value || viewportHeight.value <= 0) {
			return undefined;
		}
		return {
			"--portrait-vv-top": `${viewportTop.value}px`,
			"--portrait-vv-height": `${viewportHeight.value}px`,
		};
	});

	return {
		viewportTop,
		viewportHeight,
		keyboardOpen,
		style,
	};
}
