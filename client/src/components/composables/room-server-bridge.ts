import { onUnmounted, watch, type Ref } from "vue";
import debounce from "lodash/debounce";
import type {
	ServerMessage,
	ServerMessageActionType,
	ServerMessageError,
	ServerMessageEvent,
	ServerMessageEventCustom,
	ServerMessageNotes,
	ServerMessageSync,
	ServerMessageUser,
	ServerMessageYou,
} from "ott-common/models/messages";
import { PlayerStatus } from "ott-common/models/types";
import type { OttRoomConnection } from "@/plugins/connection";
import { useAppStore, useEventsStore, useNotesStore, useRoomStore, useUsersStore } from "@/store";
import type { RoomApi } from "@/util/roomapi";

export interface UseRoomServerBridgeOptions {
	connection: OttRoomConnection;
	roomapi?: RoomApi;
	/**
	 * Optional deterministic post-dispatch callback for `sync` messages. Runs strictly after
	 * `roomStore.sync(message)` inside the single `"sync"` listener so room
	 * playback logic never depends on handler registration order across sibling components.
	 */
	onSync?: (message: ServerMessageSync) => void | Promise<void>;
	/** Gate controlling whether `onSync` runs (e.g. after room auth token is ready). */
	isSyncActive?: () => boolean;
}

/**
 * Room-scoped WebSocket → store message bridge and auth state notifier.
 *
 * Replaces the legacy invisible `<ServerMessageHandler />` and `<WorkaroundUserStateNotifier />`
 * components so message routing and `sync` ordering live in one deterministic lifecycle.
 */
export function useRoomServerBridge(options: UseRoomServerBridgeOptions) {
	const { connection, roomapi, onSync, isSyncActive } = options;
	const appStore = useAppStore();
	const eventsStore = useEventsStore();
	const notesStore = useNotesStore();
	const roomStore = useRoomStore();
	const usersStore = useUsersStore();

	const syncHandler = (message: ServerMessage) => {
		const syncMessage = message as ServerMessageSync;
		// Pinia actions run synchronously before returning their Promise, so calling
		// `onSync` immediately preserves deterministic synchronous ordering after store updates.
		void roomStore.sync(syncMessage);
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

	const nonSyncRoutes: Array<[ServerMessageActionType, (message: ServerMessage) => void]> = [
		["announcement", message => appStore.announcement(message as { text: string })],
		["user", message => usersStore.user(message as ServerMessageUser)],
		["you", message => usersStore.setYou(message as ServerMessageYou)],
		["event", message => eventsStore.event(message as ServerMessageEvent)],
		["eventcustom", message => eventsStore.eventCustom(message as ServerMessageEventCustom)],
		["error", message => appStore.error(message as ServerMessageError)],
		["notes", message => notesStore.setNotes(message as ServerMessageNotes)],
	];
	const otherHandlers = nonSyncRoutes.map(([action, handler]) => {
		connection.addMessageHandler(action, handler);
		return { action, handler };
	});

	const loginUnsub = roomapi
		? appStore.$onAction(({ name, after }) => {
				if (name === "login" || name === "logout") {
					after(() => {
						if (connection.connected.value) {
							roomapi.notify("usernameChanged");
						}
					});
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
	playbackBlocked?: Readonly<Ref<boolean>>;
}

/**
 * Reports local `PLAYBACK_STATUS` transitions over WebSocket (debounced) so the server's
 * buffer gate knows which foreground viewers are genuinely waiting on media data.
 *
 * Replaces the legacy `<WorkaroundPlaybackStatusUpdater />` component.
 */
export function usePlaybackStatusReporter(options: UsePlaybackStatusReporterOptions) {
	const { connection, playbackBlocked } = options;
	const appStore = useAppStore();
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

	const stopStatusWatch = watch(
		() => appStore.playerStatus,
		status => sendPlaybackStatusDebounced(status as PlayerStatus | null),
		{ flush: "sync" },
	);

	function reportCurrentStatus(resetDedup = false) {
		sendPlaybackStatusDebounced.cancel();
		if (resetDedup) {
			lastReported = undefined;
		}
		sendPlaybackStatus(appStore.playerStatus as PlayerStatus | null);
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
		stopStatusWatch();
		stopConnectedWatch();
		stopBlockedWatch();
		sendPlaybackStatusDebounced.cancel();
		document.removeEventListener("visibilitychange", onVisibilityChange);
	}

	onUnmounted(dispose);

	return { dispose };
}
