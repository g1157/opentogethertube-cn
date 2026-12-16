import { defineStore } from "pinia";
import type {
	ServerMessageUser,
	ServerMessageYou,
	PartialUserInfo,
} from "ott-common/models/messages";
import { type ClientId, Role, type RoomUserInfo } from "ott-common/models/types";
import { API } from "@/common-http";
import { getAuthToken, setAuthToken } from "@/util/token";
import type { GrantMask } from "ott-common/permissions";
import { useRoomStore } from "./room";
import { useSettingsStore } from "./settings";

export interface UsersState {
	users: Map<ClientId, RoomUserInfo>;
	you: {
		id: ClientId;
	};
}

/** The grant currently in flight, so overlapping callers share one identity instead of two. */
let pendingGrant: Promise<void> | null = null;

function readToken(): string | null {
	return getAuthToken();
}

function writeToken(token: string | null): void {
	setAuthToken(token);
}

export const useUsersStore = defineStore("users", {
	state: (): UsersState => ({
		users: new Map(),
		you: {
			id: "",
		},
	}),
	getters: {
		token(): string | null {
			return readToken();
		},
		self(state): RoomUserInfo | undefined {
			return state.users.get(state.you.id);
		},
		grants(): GrantMask {
			const room = useRoomStore();
			return room.grants.getMask(this.self?.role ?? Role.Owner);
		},
	},
	actions: {
		initUsers(payload: RoomUserInfo[]) {
			this.users = new Map(payload.map(u => [u.id, u]));
		},
		updateUser(payload: PartialUserInfo) {
			const user = this.users.get(payload.id);
			if (!user) {
				this.users.set(payload.id, payload as RoomUserInfo);
			} else {
				Object.assign(user, payload);
			}
		},
		removeUser(payload: ClientId) {
			this.users.delete(payload);
		},
		setYou(payload: ServerMessageYou) {
			this.you = payload.info;
		},
		setAuthToken(token: string) {
			writeToken(token);
		},
		user(message: ServerMessageUser) {
			switch (message.update.kind) {
				case "init":
					this.initUsers(message.update.value);
					break;
				case "update":
					this.updateUser(message.update.value);
					break;
				case "remove":
					this.removeUser(message.update.value);
					break;
				default:
					console.error("Unknown user update kind", message.update);
					break;
			}
		},
		async getNewToken() {
			// A page loaded straight into a room asks for a token twice: the app bootstrap and the
			// room's own wait. Two grants in flight mint two guests for one device, and the second
			// name then shows up next to the first. One grant, shared by both callers, keeps the
			// device on a single identity.
			if (pendingGrant) {
				await pendingGrant;
				return;
			}
			const settings = useSettingsStore();
			pendingGrant = (async () => {
				// Re-present the stored token so the server returns the same identity instead of
				// minting a fresh guest on every load (which splits a browser's tabs into separate
				// users and resets the nickname). The server mints a new one if it is invalid.
				const existing = readToken()?.trim();
				// The generated guest nickname follows this header, so send the chosen UI language
				// instead of relying on the browser's own Accept-Language.
				const resp = await API.get("/auth/grant", {
					headers: {
						"Accept-Language": settings.locale,
						...(existing ? { Authorization: `Bearer ${existing}` } : {}),
					},
				});
				this.setAuthToken(resp.data.token);
			})();
			try {
				await pendingGrant;
			} finally {
				pendingGrant = null;
			}
		},
	},
});

function hasStoredToken(): boolean {
	return Boolean(getAuthToken()?.trim());
}

const RETRY_INTERVAL_MS = 3000;
const DEFAULT_TIMEOUT_MS = 15000;

/**
 * Wait until the browser holds an auth token, actively re-requesting one while we wait.
 *
 * A single failed /api/auth/grant used to wedge the room page forever: the old promise
 * only resolved when a token was written, never rejected, and nothing ever retried the
 * grant — leaving the page on "connecting..." with no websocket and no error. Now the
 * wait is bounded, grants are retried while we wait, and the timeout rejects so the
 * caller can show an error and try again.
 */
export async function waitForToken(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
	const usersStore = useUsersStore();
	if (hasStoredToken()) {
		return;
	}
	const deadline = Date.now() + timeoutMs;
	let lastError: unknown;
	while (!hasStoredToken()) {
		if (Date.now() >= deadline) {
			throw new Error(
				`Timed out waiting for an auth token${lastError ? `: ${String(lastError)}` : ""}`,
			);
		}
		try {
			await usersStore.getNewToken();
		} catch (e) {
			// Rate limits, tunnel blips, cold servers: keep trying until the deadline.
			lastError = e;
		}
		if (hasStoredToken()) {
			return;
		}
		await new Promise(resolve => setTimeout(resolve, RETRY_INTERVAL_MS));
	}
}
