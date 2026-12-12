import { onUnmounted, watch, type Ref } from "vue";
import debounce from "lodash/debounce";
import type { ServerMessage, ServerMessageSync } from "ott-common/models/messages";
import { PlayerStatus } from "ott-common/models/types";
import type { Store } from "vuex";
import type { OttRoomConnection } from "@/plugins/connection";
import type { FullOTTStoreState } from "@/store";
import type { RoomApi } from "@/util/roomapi";

const NON_SYNC_STORE_ROUTES = [
	["announcement", "announcement"],
	["user", "users/user"],
	["you", "users/you"],
	["event", "event"],
	["eventcustom", "eventcustom"],
	["error", "error"],
	["notes", "notes/notes"],
] as const;

export interface UseRoomServerBridgeOptions {
	connection: OttRoomConnection;
	store: Store<FullOTTStoreState>;
	roomapi?: RoomApi;
	/**
	 * Optional deterministic post-dispatch callback for `sync` messages. Runs strictly after
	 * `store.dispatch("room/sync", message)` inside the single `"sync"` listener so room
	 * playback logic never depends on handler registration order across sibling components.
	 */
	onSync?: (message: ServerMessageSync) => void | Promise<void>;
	/** Gate controlling whether `onSync` runs (e.g. after room auth token is ready). */
	isSyncActive?: () => boolean;
}

/**
 * Room-scoped WebSocket → Vuex message bridge and auth state notifier.
 *
 * Replaces the legacy invisible `<ServerMessageHandler />` and `<WorkaroundUserStateNotifier />`
 * components so message routing and `sync` ordering live in one deterministic lifecycle.
 */
export function useRoomServerBridge(options: UseRoomServerBridgeOptions) {
	const { connection, store, roomapi, onSync, isSyncActive } = options;

	const syncHandler = (message: ServerMessage) => {
		const syncMessage = message as ServerMessageSync;
		// Vuex `room/sync` commits synchronously before returning its Promise, so calling
		// `onSync` immediately preserves deterministic synchronous ordering after store updates.
		void store.dispatch("room/sync", syncMessage);
		if (!onSync || (isSyncActive && !isSyncActive())) {
			return;
		}
		// A throwing/rejecting sync handler must not become an unhandled rejection: the room keeps
		// running on the store state, and the failure stays visible in the console.
		void Promise.resolve(onSync(syncMessage)).catch(error => {
			console.error("room sync handler failed", error);
		});
	};
	connection.addMessageHandler("sync", syncHandler);

	const otherHandlers = NON_SYNC_STORE_ROUTES.map(([action, storeAction]) => {
		const handler = (message: ServerMessage) => {
			void store.dispatch(storeAction, message);
		};
		connection.addMessageHandler(action, handler);
		return { action, handler };
	});

	const loginUnsub = roomapi
		? store.subscribe(mutation => {
				if (mutation.type === "LOGIN" || mutation.type === "LOGOUT") {
					roomapi.notify("usernameChanged");
				}
			})
		: null;

	function dispose() {
		connection.removeMessageHandler("sync", syncHandler);
		for (const { action, handler } of otherHandlers) {
			connection.removeMessageHandler(action, handler);
		}
		loginUnsub?.();
	}

	onUnmounted(dispose);

	return { dispose };
}

export interface UsePlaybackStatusReporterOptions {
	connection: OttRoomConnection;
	store: Store<FullOTTStoreState>;
	playbackBlocked?: Readonly<Ref<boolean>>;
}

/**
 * Reports local `PLAYBACK_STATUS` transitions over WebSocket (debounced) so the server's
 * buffer gate knows which foreground viewers are genuinely waiting on media data.
 *
 * Replaces the legacy `<WorkaroundPlaybackStatusUpdater />` component.
 */
export function usePlaybackStatusReporter(options: UsePlaybackStatusReporterOptions) {
	const { connection, store, playbackBlocked } = options;
	let lastReported: PlayerStatus | undefined;

	function sendPlaybackStatus(status: PlayerStatus | null) {
		if (!connection.connected.value || !status) {
			return;
		}
		if (status === PlayerStatus.buffering) {
			if (playbackBlocked?.value) {
				status = PlayerStatus.none;
			} else if (document.hidden) {
				// Deliberately treat background stalls as ready: browsers throttle background tabs.
				// Send ready rather than silence so an earlier buffering report is cleared on server.
				status = PlayerStatus.ready;
			}
		}
		if (status === lastReported) {
			return;
		}
		connection.send({
			action: "status",
			status,
		});
		lastReported = status;
	}

	const sendPlaybackStatusDebounced = debounce(sendPlaybackStatus, 200, { maxWait: 500 });

	const playbackStatusUnsub = store.subscribe(mutation => {
		// Subscribers run AFTER Vuex has updated state, so comparing state to the payload drops every update.
		if (mutation.type === "PLAYBACK_STATUS") {
			sendPlaybackStatusDebounced(mutation.payload as PlayerStatus | null);
		}
	});

	function reportCurrentStatus(resetDedup = false) {
		sendPlaybackStatusDebounced.cancel();
		if (resetDedup) {
			lastReported = undefined;
		}
		sendPlaybackStatus(store.state.playerStatus as PlayerStatus | null);
	}

	const onVisibilityChange = () => reportCurrentStatus(false);
	document.addEventListener("visibilitychange", onVisibilityChange);
	const stopConnectedWatch = watch(
		() => connection.connected.value,
		() => reportCurrentStatus(true),
		{ immediate: true },
	);
	const stopBlockedWatch = watch(
		() => playbackBlocked?.value,
		() => reportCurrentStatus(false),
	);

	function dispose() {
		playbackStatusUnsub();
		stopConnectedWatch();
		stopBlockedWatch();
		sendPlaybackStatusDebounced.cancel();
		document.removeEventListener("visibilitychange", onVisibilityChange);
	}

	onUnmounted(dispose);

	return { dispose };
}
