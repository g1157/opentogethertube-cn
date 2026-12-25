import { computed, inject, onUnmounted, provide, useTemplateRef, watch } from "vue";
import { useAppStore } from "@/store";
import { createPlayerFullscreen, PlayerFullscreenKey } from "@/util/player-fullscreen";
import { fullscreenNoticeHost } from "@/util/toast";

/**
 * Fullscreen for the room player. The player container is the fullscreen element, so the
 * controls, the brightness scrim and the notices have to live inside it.
 *
 * The injected fullscreen handle and the native/fallback split are covered by
 * `util/player-fullscreen`; this only binds it to the room's template ref and to the
 * store's `fullscreen` flag.
 */
export function useRoomFullscreen() {
	const appStore = useAppStore();
	const fullscreenContainer = useTemplateRef<HTMLDivElement>("fullscreenContainer");
	const fullscreen = createPlayerFullscreen(
		() => fullscreenContainer.value,
		active => appStore.setFullscreen(active),
	);
	provide(PlayerFullscreenKey, fullscreen);
	onUnmounted(() => fullscreen.dispose());
	const fullscreenOverlayDefaults = computed(() => {
		const attach = appStore.fullscreen ? fullscreenContainer.value : false;
		const menuOpts = {
			attach,
			...(attach && fullscreen.rotated ? { locationStrategy: "static" } : {}),
		};
		const dialogOpts = { attach, ...(attach ? { scrim: false } : {}) };
		return {
			UiMenu: menuOpts,
			UiTooltip: { attach },
			UiDialog: dialogOpts,
		};
	});

	// A native fullscreen element only renders its own subtree: notices and the
	// connection bar have to live inside the player while it is fullscreen, or they are
	// silently lost (toasts already teleport there through this ref).
	function syncFullscreenNoticeHost() {
		fullscreenNoticeHost.value =
			appStore.fullscreen && fullscreenContainer.value ? fullscreenContainer.value : null;
	}
	watch([() => appStore.fullscreen, fullscreenContainer], syncFullscreenNoticeHost, {
		flush: "post",
	});

	return {
		fullscreenContainer,
		fullscreen,
		fullscreenOverlayDefaults,
		/** Must run once on mount so an already-fullscreen player gets the notice host. */
		syncFullscreenNoticeHost,
	};
}

/** VDialog and VMenu reset Vuetify defaults. Nested menus still need the video host. */
export function usePlayerMenuProps() {
	const appStore = useAppStore();
	const fullscreen = inject(PlayerFullscreenKey, null);
	return computed(() => ({
		attach: appStore.fullscreen ? ".player-fullscreen" : false,
		locationStrategy:
			appStore.fullscreen && fullscreen?.rotated
				? ("static" as const)
				: ("connected" as const),
	}));
}
