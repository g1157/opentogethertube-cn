import { measureLatest } from "../util/performance";
import { inject, type InjectionKey, type App, type Plugin, ref, type Ref } from "vue";
import type {
	ClientMessage,
	ClientMessageAuthenticate,
	ServerMessage,
	ServerMessageActionType,
	ServerMessagePong,
} from "ott-common/models/messages";
import { OttWebsocketError, type AuthToken } from "ott-common/models/types";
import {
	noteLatencySample,
	resetLatencySamples,
	subscribeServerClock,
} from "@/util/connection-latency";
import { getAuthToken, setAuthToken } from "@/util/token";
import { useUsersStore } from "@/stores/users";

/** A generic close may be transient; retry a couple of times before giving up. */
const MAX_UNKNOWN_RECONNECTS = 2;
/** A stale token close is recoverable a couple of times; repeated rejection is terminal. */
const MAX_TOKEN_RECOVERIES = 2;
/** Latency probes are client-driven; this is long enough to be free and short enough to stay current. */
const LATENCY_PROBE_INTERVAL_MS = 15_000;
/**
 * A joining client needs several samples at once: the clock offset comes from the reply
 * with the smallest round trip, and a single probe on a busy link is the least reliable one.
 */
const LATENCY_BURST_SIZE = 3;
const LATENCY_BURST_SPACING_MS = 250;
/**
 * A half-open socket keeps its OPEN state and silently swallows messages; unanswered probes
 * are the only signal. Two missed replies (one interval each) is ~30–45s since the last pong.
 */
const MAX_UNANSWERED_PROBES = 2;

export interface OttRoomConnection {
	active: Ref<boolean>;
	connected: Ref<boolean>;
	kickReason: Ref<OttWebsocketError | null>;
	issue: Ref<"timeout" | "network" | null>;

	connect(roomName: string): void;
	reconnect(): void;
	/**
	 * Tell the server that the identity behind this socket changed (a login rotates the
	 * token). The server updates the viewer in place, so the room keeps its seat and the
	 * client picks up its new role.
	 */
	reauthenticate(): void;
	disconnect(): void;
	send(message: ClientMessage): void;
	addMessageHandler(action: ServerMessageActionType, handler: (msg: ServerMessage) => void): void;
	removeMessageHandler(
		action: ServerMessageActionType,
		handler: (msg: ServerMessage) => void,
	): void;
	clearAllMessageHandlers(): void;
}

export const connectionInjectKey: InjectionKey<OttRoomConnection> = Symbol("ott:connection");

export function useConnection(): OttRoomConnection {
	const connection = inject(connectionInjectKey);
	if (!connection) {
		throw new Error("No connection available, did you forget to install the plugin?");
	}
	return connection;
}

type ConnectionEventKind = "connected" | "disconnected" | "kicked";

export type ConnectionEvent =
	ConnectionEventConnected | ConnectionEventDisconnected | ConnectionEventKicked;

export interface ConnectionEventConnected {
	kind: "connected";
}

export interface ConnectionEventDisconnected {
	kind: "disconnected";
}

export interface ConnectionEventKicked {
	kind: "kicked";
	reason: OttWebsocketError;
}

function getReconnectDelayMs(
	reconnectAttempts: number,
	reconnectDelay: number,
	reconnectDelayIncrease: number,
	randomValue = Math.random(),
) {
	const baseDelay = reconnectDelay + reconnectDelayIncrease * reconnectAttempts;
	return Math.min(30000, Math.round(baseDelay * (0.5 + randomValue)));
}

export class OttRoomConnectionReal implements OttRoomConnection {
	/**
	 * Indicates if the client is actively attempting to maintain a connection. Not an indication of whether the connection is connected, see `connected`.
	 * @returns true if the client is actively attempting to maintain a connection to a room.
	 */
	active = ref(false);
	reconnecting = ref(false);
	connected = ref(false);
	roomName = ref("");
	reconnectAttempts = ref(0);
	reconnectDelay = 1000;
	reconnectDelayIncrease = 2000;
	kickReason: Ref<OttWebsocketError | null> = ref(null);
	issue: Ref<"timeout" | "network" | null> = ref(null);

	private socket: WebSocket | null = null;
	private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
	private connectTimeout: ReturnType<typeof setTimeout> | null = null;
	private recoveryStart: number | null = null;
	private resumeTimer: ReturnType<typeof setTimeout> | null = null;
	private hiddenSince: number | null = null;
	private latencyTimer: ReturnType<typeof setInterval> | null = null;
	private burstTimers: ReturnType<typeof setTimeout>[] = [];
	/** Probe send times on the monotonic clock; the epoch `t0` stays on the wire. */
	private probeSentAt = new Map<number, number>();
	/** The join burst runs once per connection, and only for a server that shares its clock. */
	private burstSent = false;
	private stopClockSubscription: (() => void) | null = null;
	/** Probes sent since the last pong; see MAX_UNANSWERED_PROBES. */
	private unansweredProbes = 0;
	private tokenRecoveryAttempts = 0;
	private connectionGeneration = 0;
	private recoveringToken = false;
	private readonly onOnline = () => {
		if (this.active.value && !this.connected.value && !this.recoveringToken) {
			this.reconnect();
		}
	};
	private readonly onOffline = () => {
		if (this.active.value) {
			this.failConnection("network");
		}
	};
	private cancelResumeCheck() {
		if (this.resumeTimer !== null) {
			clearTimeout(this.resumeTimer);
		}
		this.resumeTimer = null;
	}
	private readonly onVisibilityChange = () => {
		this.cancelResumeCheck();
		// Browsers throttle timers in background tabs, so a retry scheduled before the tab was
		// hidden can still be waiting when the viewer comes back. Retry right away instead of
		// making them watch the remaining backoff. Only for a drop we already know about: a
		// first connect that is still in flight must not be restarted (it would also be
		// relabelled as a session resume).
		if (document.hidden) {
			this.hiddenSince = Date.now();
			return;
		}
		const check =
			this.hiddenSince !== null && Date.now() - this.hiddenSince >= LATENCY_PROBE_INTERVAL_MS;
		this.hiddenSince = null;
		if (
			this.active.value &&
			!this.connected.value &&
			this.issue.value &&
			!this.recoveringToken
		) {
			this.reconnect();
			return;
		}
		// A hidden tab was throttled, so its probes may be minutes old and its estimate stale.
		if (this.active.value && this.connected.value) {
			this.sendLatencyProbe("extra");
			// Any inbound data cancels both deadlines, including a delayed periodic reply.
			if (check) {
				this.resumeTimer = setTimeout(() => {
					this.sendLatencyProbe("extra");
					this.resumeTimer = setTimeout(() => {
						if (!document.hidden && this.connected.value) {
							this.failConnection("network");
						}
					}, 5000);
				}, 5000);
			}
		}
	};
	private messageHandlers = new Map<ServerMessageActionType, ((msg: ServerMessage) => void)[]>();
	private eventHandlers = new Map<ConnectionEventKind, ((e: unknown) => void)[]>();

	get connectionUrl() {
		return `${window.location.protocol.startsWith("https") ? "wss" : "ws"}://${
			window.location.host
		}${(import.meta.env.OTT_BASE_URL as string | undefined) ?? ""}/api/room/${encodeURIComponent(
			this.roomName.value,
		)}`;
	}

	connect(roomName: string) {
		if (this.active.value) {
			console.log("connect(): connection is already active, ignoring");
			return;
		}
		// A new room means a new path to the server; old round trips describe the old one.
		resetLatencySamples();
		this.hiddenSince = null;
		this.recoveryStart = performance.now();
		this.roomName.value = roomName;
		this.active.value = true;
		this.kickReason.value = null;
		this.issue.value = null;
		this.reconnectAttempts.value = 0;
		this.tokenRecoveryAttempts = 0;
		this.connectionGeneration++;
		this.recoveringToken = false;
		window.addEventListener("online", this.onOnline);
		window.addEventListener("offline", this.onOffline);
		document.addEventListener("visibilitychange", this.onVisibilityChange);
		this.doConnect(this.connectionUrl);
	}

	reconnect() {
		if (!this.active.value) {
			console.log("reconnect(): connection is not active, ignoring");
			return;
		}
		if (this.recoveringToken) {
			console.log("reconnect(): token recovery already in progress, ignoring");
			return;
		}
		console.log("reconnecting...");
		this.recoveryStart ??= performance.now();
		this.reconnectAttempts.value += 1;
		this.doConnect(`${this.connectionUrl}?reconnect=true`);
	}

	private doConnect(url: string) {
		this.clearTimers();
		this.closeSocket();
		// A reconnect may land on another server, so the old round trips and the clock offset
		// they produced describe a path that no longer exists.
		resetLatencySamples();
		this.connected.value = false;
		try {
			const socket = new WebSocket(url);
			this.socket = socket;
			// Closing an old socket is asynchronous. Its late events must never affect its replacement.
			socket.addEventListener("open", () => {
				if (this.socket === socket) {
					this.onOpen();
				}
			});
			socket.addEventListener("close", e => {
				if (this.socket === socket) {
					this.onClose(e);
				}
			});
			socket.addEventListener("message", e => {
				if (this.socket === socket) {
					this.onMessage(e);
				}
			});
			socket.addEventListener("error", () => {
				if (this.socket === socket) {
					this.failConnection("network");
				}
			});
			// Cover both a stalled WebSocket upgrade and an open socket that never completes room auth.
			this.connectTimeout = setTimeout(() => {
				if (this.socket === socket) {
					this.failConnection("timeout");
				}
			}, 15000);
		} catch {
			this.failConnection("network");
		}
	}

	send(message: ClientMessage) {
		if (!this.active.value) {
			throw new Error("send(): connection is not active");
		}
		if (!this.connected.value || this.socket?.readyState !== WebSocket.OPEN) {
			throw new Error("send(): connection is not connected");
		}
		const text = JSON.stringify(message);
		this.socket.send(text);
	}

	disconnect() {
		this.connectionGeneration++;
		this.recoveringToken = false;
		this.active.value = false;
		this.connected.value = false;
		this.reconnecting.value = false;
		this.issue.value = null;
		this.clearTimers();
		this.closeSocket();
		this.removeWindowListeners();
		this.roomName.value = "";
	}

	/**
	 * Hand the server the current token so it can update this connection's identity.
	 * A socket that is not connected yet authenticates with the current token anyway, so
	 * there is nothing to send yet.
	 */
	reauthenticate() {
		if (!this.active.value || !this.connected.value) {
			return;
		}
		const token = getAuthToken();
		if (!token) {
			return;
		}
		try {
			this.send({ action: "reauthenticate", token });
		} catch (err) {
			console.warn("Could not re-authenticate the room connection", err);
		}
	}

	private onOpen() {
		const token = getAuthToken();
		if (!token || !token.trim()) {
			if (!this.recoveringToken && this.tokenRecoveryAttempts < MAX_TOKEN_RECOVERIES) {
				this.tokenRecoveryAttempts += 1;
				this.closeSocket();
				this.clearTimers();
				this.issue.value = "network";
				this.reconnecting.value = true;
				setAuthToken(null);
				void this.recoverMissingToken();
			} else {
				this.finishKicked(OttWebsocketError.MISSING_TOKEN);
			}
			return;
		}
		try {
			const authMsg: ClientMessageAuthenticate = {
				action: "auth",
				token,
			};
			this.socket!.send(JSON.stringify(authMsg));
		} catch {
			this.failConnection("network");
		}
	}

	private finishKicked(reason: number, dispatchDisconnected = true) {
		this.clearTimers();
		this.reconnecting.value = false;
		this.issue.value = null;
		this.kickReason.value = reason;
		this.active.value = false;
		this.removeWindowListeners();
		if (dispatchDisconnected) {
			this.dispatchEvent({ kind: "disconnected" });
		}
		this.dispatchEvent({ kind: "kicked", reason });
	}

	private async recoverMissingToken() {
		const gen = this.connectionGeneration;
		this.recoveringToken = true;
		try {
			try {
				await useUsersStore().getNewToken();
			} catch (error) {
				console.warn("Could not refresh the auth token", error);
			}
			if (!this.active.value || gen !== this.connectionGeneration) {
				return;
			}
			if (!getAuthToken()?.trim()) {
				this.finishKicked(OttWebsocketError.MISSING_TOKEN, false);
				return;
			}
			this.recoveringToken = false;
			this.reconnect();
		} finally {
			if (gen === this.connectionGeneration) {
				this.recoveringToken = false;
			}
		}
	}

	private onClose(e: { code: number }) {
		this.recoveryStart ??= performance.now();
		if (e.code >= 4000) {
			this.closeSocket();
			this.connected.value = false;
			if (
				e.code === OttWebsocketError.MISSING_TOKEN &&
				this.tokenRecoveryAttempts < MAX_TOKEN_RECOVERIES
			) {
				this.tokenRecoveryAttempts += 1;
				this.clearTimers();
				this.issue.value = "network";
				this.reconnecting.value = true;
				// The server rejected the stored token; clear it before asking for a fresh guest token.
				setAuthToken(null);
				this.dispatchEvent({ kind: "disconnected" });
				void this.recoverMissingToken();
				return;
			}
			if (
				e.code === OttWebsocketError.UNKNOWN &&
				this.reconnectAttempts.value < MAX_UNKNOWN_RECONNECTS
			) {
				// The server could not say why the connection was closed. Try again before
				// showing the disconnected overlay, so a transient failure can recover.
				this.clearTimers();
				this.issue.value = "network";
				this.reconnecting.value = true;
				this.dispatchEvent({ kind: "disconnected" });
				this.reconnectTimeout = setTimeout(
					() => this.reconnect(),
					this.getReconnectDelay(),
				);
				return;
			}
			this.finishKicked(e.code);
		} else if (this.active.value) {
			this.failConnection("network");
		}
	}

	private clearTimers() {
		if (this.connectTimeout !== null) {
			clearTimeout(this.connectTimeout);
		}
		if (this.reconnectTimeout !== null) {
			clearTimeout(this.reconnectTimeout);
		}
		this.connectTimeout = null;
		this.reconnectTimeout = null;
	}

	private closeSocket() {
		this.stopLatencyProbes();
		const socket = this.socket;
		this.socket = null;
		try {
			socket?.close();
		} catch {
			// Already closed or blocked sockets must not prevent cleanup or a fresh attempt.
		}
	}

	private removeWindowListeners() {
		window.removeEventListener("online", this.onOnline);
		window.removeEventListener("offline", this.onOffline);
		document.removeEventListener("visibilitychange", this.onVisibilityChange);
	}

	private failConnection(issue: "timeout" | "network") {
		this.recoveryStart ??= performance.now();
		this.clearTimers();
		this.closeSocket();
		this.connected.value = false;
		if (!this.active.value) {
			return;
		}
		this.issue.value = issue;
		this.reconnecting.value = true;
		this.dispatchEvent({ kind: "disconnected" });
		this.reconnectTimeout = setTimeout(() => this.reconnect(), this.getReconnectDelay());
	}

	private getReconnectDelay() {
		return getReconnectDelayMs(
			this.reconnectAttempts.value,
			this.reconnectDelay,
			this.reconnectDelayIncrease,
		);
	}

	private onMessage(e: { data: string | unknown }) {
		this.cancelResumeCheck();
		if (typeof e.data === "string") {
			try {
				const msg = JSON.parse(e.data) as ServerMessage;
				if (msg.action === "pong") {
					// Echoed send timestamp; no handler is registered for the reply itself.
					this.onPongReply(msg);
					return;
				}
				if (
					msg.action === "sync" &&
					typeof msg.name === "string" &&
					!this.connected.value
				) {
					this.clearTimers();
					if (this.recoveryStart !== null) {
						const label = this.reconnectAttempts.value
							? "ott:room-recovery"
							: "ott:room-first-sync";
						measureLatest(label, this.recoveryStart);
						this.recoveryStart = null;
					}
					this.connected.value = true;
					this.reconnecting.value = false;
					this.reconnectAttempts.value = 0;
					this.tokenRecoveryAttempts = 0;
					this.issue.value = null;
					this.dispatchEvent({ kind: "connected" });
					// Probes need a joined client; the server rejects any message sent earlier.
					this.startLatencyProbes();
				}
				this.handleMessage(msg);
			} catch {
				console.error("unable to process room message");
			}
		}
	}

	/**
	 * Keep a recent round-trip estimate while the room is joined. Sync anchors subtract
	 * half of it so a message that spent time in flight does not leave this viewer that
	 * far behind the room clock.
	 */
	private startLatencyProbes() {
		this.stopLatencyProbes();
		this.unansweredProbes = 0;
		this.burstSent = false;
		this.sendLatencyProbe();
		this.latencyTimer = setInterval(() => this.sendLatencyProbe(), LATENCY_PROBE_INTERVAL_MS);
		// A local clock step invalidated the samples; measure again right away instead of
		// waiting for the next interval with no usable offset.
		this.stopClockSubscription = subscribeServerClock(event => {
			if (event === "reset") {
				this.sendLatencyProbe("extra");
				this.burstSent = false;
			}
		});
	}

	private stopLatencyProbes() {
		this.cancelResumeCheck();
		if (this.latencyTimer !== null) {
			clearInterval(this.latencyTimer);
			this.latencyTimer = null;
		}
		for (const timer of this.burstTimers) {
			clearTimeout(timer);
		}
		this.burstTimers = [];
		this.probeSentAt.clear();
		this.stopClockSubscription?.();
		this.stopClockSubscription = null;
	}

	/**
	 * Turn a reply into a sample. The round trip is measured on the monotonic clock, so a
	 * wall-clock step during the probe cannot invent a bogus latency; `t0` only has to be an
	 * echoable number. When the server shared its own clock, the sample also gives the
	 * offset between the two clocks.
	 */
	private onPongReply(msg: ServerMessagePong) {
		const sentAt = this.probeSentAt.get(msg.t0);
		this.probeSentAt.delete(msg.t0);
		const receivedAt = Date.now();
		const rttMs = sentAt === undefined ? receivedAt - msg.t0 : performance.now() - sentAt;
		// Any reply proves the socket is alive, whatever its latency.
		this.unansweredProbes = 0;
		if (typeof msg.serverTime === "number" && Number.isFinite(msg.serverTime)) {
			// Assume the reply spent half the round trip on the way back.
			noteLatencySample(rttMs, receivedAt, msg.serverTime - (receivedAt - rttMs / 2));
			this.startLatencyBurst();
		} else {
			// An older server has no clock to share; the round trip still helps.
			noteLatencySample(rttMs, receivedAt);
		}
	}

	/**
	 * Take a few samples in quick succession once a reply proves the server shares its
	 * clock. They are sent on their own timers, not on the periodic one, so a reply that a
	 * legacy server drops can never look like a dead socket.
	 */
	private startLatencyBurst() {
		if (this.burstSent) {
			return;
		}
		this.burstSent = true;
		for (let index = 1; index <= LATENCY_BURST_SIZE; index++) {
			this.burstTimers.push(
				setTimeout(() => this.sendLatencyProbe("extra"), index * LATENCY_BURST_SPACING_MS),
			);
		}
	}

	/**
	 * `periodic` probes answer for the half-open detection; `extra` probes (the join burst, a
	 * tab that came back, a clock step) are free, so a server that ignores them cannot make
	 * the client believe its socket died.
	 */
	private sendLatencyProbe(kind: "periodic" | "extra" = "periodic") {
		if (
			!this.active.value ||
			!this.connected.value ||
			this.socket?.readyState !== WebSocket.OPEN
		) {
			return;
		}
		if (kind === "periodic" && this.unansweredProbes >= MAX_UNANSWERED_PROBES) {
			// The socket still looks open but nothing is coming back: treat it as a drop so
			// the reconnect path takes over instead of leaving the room silently dead.
			this.failConnection("network");
			return;
		}
		try {
			const t0 = Date.now();
			this.probeSentAt.set(t0, performance.now());
			// Only probes still on the wire matter; this keeps a lost reply from growing it.
			while (this.probeSentAt.size > 8) {
				const oldest = this.probeSentAt.keys().next().value;
				if (oldest === undefined) {
					break;
				}
				this.probeSentAt.delete(oldest);
			}
			this.socket.send(JSON.stringify({ action: "ping", t0 }));
			if (kind === "periodic") {
				this.unansweredProbes += 1;
			}
		} catch {
			// A probe must never surface as an error; the next tick retries.
		}
	}

	addMessageHandler(action: ServerMessageActionType, handler: (msg: ServerMessage) => void) {
		const handlers = this.messageHandlers.get(action) ?? [];
		handlers.push(handler);
		this.messageHandlers.set(action, handlers);
	}

	removeMessageHandler(action: ServerMessageActionType, handler: (msg: ServerMessage) => void) {
		const handlers = this.messageHandlers.get(action) ?? [];
		const index = handlers.indexOf(handler);
		if (index >= 0) {
			handlers.splice(index, 1);
			this.messageHandlers.set(action, handlers);
		}
	}

	clearAllMessageHandlers(): void {
		this.messageHandlers.clear();
	}

	private handleMessage(msg: ServerMessage) {
		const handlers = this.messageHandlers.get(msg.action) ?? [];
		if (handlers.length === 0) {
			console.error("connection: no message handlers for message: ", msg.action);
			return;
		}
		for (const handler of [...handlers]) {
			handler(msg);
		}
	}

	addEventHandler(event: ConnectionEventKind, handler: (e: unknown) => void) {
		const handlers = this.eventHandlers.get(event) ?? [];
		handlers.push(handler);
		this.eventHandlers.set(event, handlers);
	}

	removeEventHandler(event: ConnectionEventKind, handler: (e: unknown) => void) {
		const handlers = this.eventHandlers.get(event) ?? [];
		const index = handlers.indexOf(handler);
		if (index >= 0) {
			handlers.splice(index, 1);
			this.eventHandlers.set(event, handlers);
		}
	}

	dispatchEvent(e: ConnectionEvent) {
		console.info("dispatching event", e);
		const handlers = this.eventHandlers.get(e.kind) ?? [];
		for (const handler of [...handlers]) {
			handler(e);
		}
	}
}

export const OttRoomConnectionPlugin: Plugin = (app: App, options) => {
	const connection = new OttRoomConnectionReal();
	app.provide(connectionInjectKey, connection);
};

export default OttRoomConnectionPlugin;

export class OttRoomConnectionMock implements OttRoomConnection {
	active: Ref<boolean> = ref(false);
	connected: Ref<boolean> = ref(false);
	kickReason: Ref<OttWebsocketError | null> = ref(null);
	issue: Ref<"timeout" | "network" | null> = ref(null);

	sent: ClientMessage[] = [];
	private messageHandlers = new Map<ServerMessageActionType, ((msg: ServerMessage) => void)[]>();

	public mockReset() {
		this.sent = [];
	}

	public mockReceive(msg: ServerMessage) {
		this.handleMessage(msg);
	}

	// biome-ignore lint/suspicious/noEmptyBlockStatements: biome migration
	public connect(roomName: string) {}
	// biome-ignore lint/suspicious/noEmptyBlockStatements: biome migration
	public reconnect() {}
	// biome-ignore lint/suspicious/noEmptyBlockStatements: biome migration
	public reauthenticate() {}
	// biome-ignore lint/suspicious/noEmptyBlockStatements: biome migration
	public disconnect() {}
	public send(message: ClientMessage) {
		this.sent.push(message);
	}

	public addMessageHandler(
		action: ServerMessageActionType,
		handler: (msg: ServerMessage) => void,
	) {
		const handlers = this.messageHandlers.get(action) ?? [];
		handlers.push(handler);
		this.messageHandlers.set(action, handlers);
	}

	public removeMessageHandler(
		action: ServerMessageActionType,
		handler: (msg: ServerMessage) => void,
	) {
		const handlers = this.messageHandlers.get(action) ?? [];
		const index = handlers.indexOf(handler);
		if (index >= 0) {
			handlers.splice(index, 1);
			this.messageHandlers.set(action, handlers);
		}
	}

	clearAllMessageHandlers(): void {
		this.messageHandlers.clear();
	}

	private handleMessage(msg: ServerMessage) {
		const handlers = this.messageHandlers.get(msg.action) ?? [];
		if (handlers.length === 0) {
			return;
		}
		for (const handler of [...handlers]) {
			handler(msg);
		}
	}
}

export const MockOttRoomConnectionPlugin: Plugin = (app: App, options) => {
	const connection = new OttRoomConnectionMock();
	app.provide(connectionInjectKey, connection);
};
