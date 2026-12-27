import type express from "express";
import type WebSocket from "ws";
import { wss } from "./websockets.js";
import { getLogger } from "./logger.js";
import storage from "./storage.js";
import type { Request } from "express";
import { createSubscriber } from "./redisclient.js";
import {
	type ClientMessage,
	type RoomRequest,
	RoomRequestType,
	type ServerMessage,
	type ServerMessageError,
	type ServerMessageReaction,
	type ServerMessageSync,
	type ServerMessageUser,
	type ServerMessageYou,
	type ServerMessageSignal,
	type ServerMessageVoice,
	type ClientMessageSignal,
	type ApplySettingsRequest,
} from "ott-common/models/messages.js";
import {
	BadApiArgumentException,
	ChatMutedException,
	ClientNotFoundInRoomException,
	LengthOutOfRangeException,
	MissingToken,
	RoomNotFoundException,
} from "./exceptions.js";
import {
	getVoiceIceServers,
	isVoiceEnabled,
	warmRelayChannels,
	relayRefreshAt,
	type RelaySelection,
} from "./voice.js";
import { decideVoiceJoin, recordUsage, selectRelayChannel } from "./voice-budget.js";
import {
	type MySession,
	OttWebsocketError,
	type AuthToken,
	type ClientId,
	type RoomSettings,
} from "ott-common/models/types.js";
import roommanager from "./roommanager.js";
import { hasRoomAccess } from "./room-password.js";
import {
	ANNOUNCEMENT_CHANNEL,
	MAX_CHAT_MESSAGE_LENGTH,
	ROOM_NAME_REGEX,
} from "ott-common/constants.js";
import { assertQueueBatchSize } from "./queue-limits.js";
import { RoomSettingsSchema } from "ott-common/models/zod-schemas.js";
import { muteUserRequestSchema, transferOwnershipRequestSchema } from "./ws-schemas.js";
import { Grants } from "ott-common/permissions.js";
import { fromZodError } from "zod-validation-error";
import tokens, { type SessionInfo } from "./auth/tokens.js";
import { Counter, Gauge, Histogram } from "prom-client";
import { replacer } from "ott-common/serialize.js";
import { type Client, ClientJoinStatus, DirectClient, BalancerClient } from "./client.js";
import {
	type BalancerConnection,
	type MsgB2M,
	balancerManager,
	buildGossipMessage,
	initBalancerConnections,
} from "./balancer.js";
import usermanager from "./usermanager.js";
import { conf } from "./ott-config.js";
import { UnloadReason } from "./generated.js";
import { InvalidTokenException } from "ott-common/exceptions.js";
import { RoomUser } from "./room.js";

const log = getLogger("clientmanager");

// Membership and identity updates are server lifecycle events, never client requests.
const CLIENT_ROOM_REQUEST_TYPES = new Set<RoomRequestType>([
	RoomRequestType.PlaybackRequest,
	RoomRequestType.SkipRequest,
	RoomRequestType.SeekRequest,
	RoomRequestType.AddRequest,
	RoomRequestType.RemoveRequest,
	RoomRequestType.OrderRequest,
	RoomRequestType.VoteRequest,
	RoomRequestType.PromoteRequest,
	RoomRequestType.ChatRequest,
	RoomRequestType.UndoRequest,
	RoomRequestType.ApplySettingsRequest,
	RoomRequestType.PlayNowRequest,
	RoomRequestType.ShuffleRequest,
	RoomRequestType.PlaybackSpeedRequest,
	RoomRequestType.RestoreQueueRequest,
	RoomRequestType.KickRequest,
	RoomRequestType.UpdateQueueItemRequest,
	RoomRequestType.TemporaryPlaybackSpeedRequest,
	RoomRequestType.AddNoteRequest,
	RoomRequestType.DeleteNoteRequest,
	RoomRequestType.MuteUserRequest,
	RoomRequestType.TransferOwnershipRequest,
]);

const connections = new Set<Client>();
const connectionsById = new Map<ClientId, Client>();
const roomJoins = new Map<string, Set<Client>>();
const roomJoinsByLower = new Map<string, string>();
const pendingRoomJoins = new Map<Client, Promise<void>>();
const pendingIdentityUpdates = new WeakMap<Client, Promise<boolean>>();
const lastUsernameChangedNotifyAt = new WeakMap<Client, number>();
const USERNAME_NOTIFY_COOLDOWN_MS = 2000;
const lastReactionAt = new WeakMap<Client, number>();
const REACTION_COOLDOWN_MS = 800;
const voiceParticipants: Map<string, Set<ClientId>> = new Map();
// Cache entries are shared across rooms; delivery deadlines belong to each audience.
const voiceRefreshDeadlines = new WeakMap<Set<ClientId>, number>();
const roomRelayChannels: Map<string, RelaySelection> = new Map();
const pendingRelayChannels = new Map<string, Promise<RelaySelection | null>>();

function hasTurnUrl(server: { urls: string | string[] }): boolean {
	const urls = typeof server.urls === "string" ? [server.urls] : server.urls;
	return urls.some(url => url.startsWith("turn:") || url.startsWith("turns:"));
}

async function buildVoiceMessage(
	roomName: string,
	selection: RelaySelection | null,
): Promise<ServerMessageVoice> {
	const iceServers = await getVoiceIceServers(
		selection !== null,
		selection?.channel.id ?? null,
		selection?.endpoint?.id ?? null,
	);
	return {
		action: "voice",
		participants: [...(voiceParticipants.get(roomName) ?? [])],
		iceServers,
		maxParticipants: conf.get("voice.max_participants_per_room"),
		relay: selection !== null && iceServers.some(hasTurnUrl),
	};
}

/**
 * Broadcast voice presence to a room without leaking TURN credentials to spectators.
 * Non-participants only receive the participant list and direct STUN servers; admitted
 * voice participants receive the room's TURN relay credentials directly.
 */
async function broadcastVoicePresence(
	roomName: string,
	selection: RelaySelection | null,
): Promise<void> {
	const participants = voiceParticipants.get(roomName);
	const publicMsg = await buildVoiceMessage(roomName, null);
	if (!selection || !participants || participants.size === 0) {
		await broadcast(roomName, publicMsg);
		return;
	}
	const participantMsg = await buildVoiceMessage(roomName, selection);
	voiceRefreshDeadlines.set(participants, relayRefreshAt(selection));
	const clients = getClientsInRoom(roomName);
	for (const client of clients) {
		client.send(participants.has(client.id) ? participantMsg : publicMsg);
	}
}

/**
 * Kick every connected non-owner socket in a room after its password changes so existing
 * sessions cannot continue watching without re-verifying the new password.
 */
export function revokeRoomPasswordAccess(room: {
	name: string;
	owner: { id: number } | null;
}): void {
	const ownerId = room.owner?.id;
	for (const client of [...getClientsInRoom(room.name)]) {
		if (
			ownerId !== undefined &&
			client.session?.isLoggedIn &&
			client.session.user_id === ownerId
		) {
			continue;
		}
		client.kick(OttWebsocketError.ROOM_PASSWORD_REQUIRED);
	}
}

/** A room keeps one channel/endpoint for the lifetime of its voice session. */
async function getRoomRelayChannel(roomName: string): Promise<RelaySelection | null> {
	const existing = roomRelayChannels.get(roomName);
	if (existing) {
		return existing;
	}
	const pending = pendingRelayChannels.get(roomName);
	if (pending) {
		return pending;
	}
	const participants = voiceParticipants.get(roomName);
	const selecting = (async () => {
		const selection = await selectRelayChannel();
		// A departed voice session cannot assign a channel to the next session in that room.
		if (voiceParticipants.get(roomName) !== participants || !participants?.size) {
			return null;
		}
		if (selection) {
			roomRelayChannels.set(roomName, selection);
		}
		return selection;
	})();
	pendingRelayChannels.set(roomName, selecting);
	try {
		return await selecting;
	} finally {
		if (pendingRelayChannels.get(roomName) === selecting) {
			pendingRelayChannels.delete(roomName);
		}
	}
}

/**
 * Relay a WebRTC signal to exactly one other client. Both parties must already be in voice in the
 * same room, so this cannot be used to reach arbitrary sockets.
 */
function relayVoiceSignal(client: Client, msg: ClientMessageSignal): void {
	const participants = voiceParticipants.get(client.room);
	if (!participants?.has(client.id) || !participants.has(msg.to)) {
		return;
	}
	const target = getClient(msg.to);
	if (!target || target.room !== client.room) {
		return;
	}
	const relay: ServerMessageSignal = {
		action: "signal",
		from: client.id,
		signal: msg.signal,
	};
	target.send(relay);
}

async function setVoicePresence(client: Client, joinedVoice: boolean): Promise<void> {
	const result = await roommanager.getRoom(client.room, { mustAlreadyBeLoaded: true });
	if (!connections.has(client) || !result.ok || !result.value.getUser(client.id)) {
		return;
	}
	if (!client.token || !(await tokens.validate(client.token))) {
		await removeFromVoice(client);
		client.kick(OttWebsocketError.MISSING_TOKEN);
		return;
	}
	if (!connections.has(client)) {
		return;
	}
	if (!isVoiceEnabled() || client.joinStatus !== ClientJoinStatus.Joined) {
		if (joinedVoice) {
			client.send({ ...(await buildVoiceMessage(client.room, null)), denied: "disabled" });
		}
		return;
	}
	let participants = voiceParticipants.get(client.room);
	if (!participants) {
		participants = new Set();
		voiceParticipants.set(client.room, participants);
	}
	if (joinedVoice && !participants.has(client.id)) {
		let otherVoiceRooms = 0;
		for (const set of voiceParticipants.values()) {
			if (set !== participants && set.size > 0) {
				otherVoiceRooms++;
			}
		}
		// Budget checks and reservation are synchronous, so two joins cannot spend the same seat.
		const decision = decideVoiceJoin({
			roomParticipants: participants.size,
			roomAlreadyInVoice: participants.size > 0,
			voiceRoomCount: otherVoiceRooms,
		});
		if (!decision.allowed) {
			// A set created only to hold this refused join must not linger and count as a room.
			if (participants.size === 0) {
				voiceParticipants.delete(client.room);
				roomRelayChannels.delete(client.room);
				pendingRelayChannels.delete(client.room);
			}
			client.send({
				...(await buildVoiceMessage(client.room, null)),
				denied: decision.reason,
			});
			return;
		}
		participants.add(client.id);
	} else if (!joinedVoice) {
		participants.delete(client.id);
	}
	if (participants.size === 0) {
		voiceParticipants.delete(client.room);
		roomRelayChannels.delete(client.room);
		pendingRelayChannels.delete(client.room);
	}
	const selection = participants.size > 0 ? await getRoomRelayChannel(client.room) : null;
	await broadcastVoicePresence(client.room, selection);
}

/**
 * Called when a socket disconnects. Peers need the updated list, otherwise they keep a dead
 * connection and the participant lingers in everyone's UI.
 */
async function removeFromVoice(client: Client): Promise<void> {
	const participants = voiceParticipants.get(client.room);
	if (!participants?.delete(client.id)) {
		return;
	}
	if (participants.size === 0) {
		voiceParticipants.delete(client.room);
		roomRelayChannels.delete(client.room);
		pendingRelayChannels.delete(client.room);
	}
	try {
		const selection = participants.size > 0 ? await getRoomRelayChannel(client.room) : null;
		await broadcastVoicePresence(client.room, selection);
	} catch (e) {
		log.error(`Failed to broadcast voice presence after ${client.id} left: ${e}`);
	}
}
export async function setup(): Promise<void> {
	log.debug("setting up client manager...");
	if (isVoiceEnabled()) {
		// Warm every channel's credential cache so the first voice join does not wait for the API.
		void warmRelayChannels();
	}
	const server = wss;
	server.on("connection", async (ws, req: Request & { session: MySession }) => {
		if (!req.url.startsWith(`${conf.get("base_url")}/api/room/`)) {
			log.error("Rejecting connection because the connection url was invalid");
			ws.close(OttWebsocketError.INVALID_CONNECTION_URL, "Invalid connection url");
			return;
		}
		await onDirectConnect(ws, req);
	});
	roommanager.on("publish", onRoomPublish);
	roommanager.on("unload", onRoomUnload);
	roommanager.on("command", handleCommand);

	usermanager.on("userModified", onUserModified);

	setupBalancerManager();
	initBalancerConnections();

	if (conf.get("env") !== "test") {
		log.silly("creating redis subscriber");
		const redisSubscriber = await createSubscriber();
		log.silly("subscribing to announcement channel");
		await redisSubscriber.subscribe(ANNOUNCEMENT_CHANNEL, onAnnouncement);
	}
}

export function setupBalancerManager() {
	balancerManager.on("connect", onBalancerConnect);
	balancerManager.on("disconnect", onBalancerDisconnect);
	balancerManager.on("message", onBalancerMessage);
	balancerManager.on("error", onBalancerError);
}

export function shutdown() {
	log.info("Shutting down client manager");
	balancerManager.shutdown();
	// kick/sendRaw can synchronously remove entries through onClientDisconnect.
	for (const client of [...connections]) {
		client.kick(OttWebsocketError.AWAY);
	}
}

/**
 * Called when a websocket connects.
 * @param socket
 */
async function onDirectConnect(socket: WebSocket, req: express.Request) {
	try {
		const roomName = parseWebsocketConnectionUrl(req);
		if (!ROOM_NAME_REGEX.test(roomName)) {
			log.warn("Rejecting connection because the room name was invalid");
			socket.close(OttWebsocketError.INVALID_CONNECTION_URL, "Invalid room name");
			return;
		}
		log.debug(`connection received: ${roomName}, waiting for auth token...`);
		const client = new DirectClient(roomName, socket);
		client.isReconnect = isReconnectRequest(req);
		addClient(client);
	} catch (e) {
		log.error(`Failed to process new client : ${e}`);
		socket.close(OttWebsocketError.UNKNOWN);
	}
}

/**
 * Extract the room name from the websocket connection url.
 * @returns Room name
 */
export function parseWebsocketConnectionUrl(req: express.Request): string {
	const connectUrl = new URL(req.url, `ws://${req.headers.host ?? "localhost"}`);
	const baseUrl = conf.get("base_url");
	const adjustedPath = baseUrl ? connectUrl.pathname.replace(baseUrl, "") : connectUrl.pathname;
	const rawRoomName = adjustedPath.split("/").slice(3)[0] ?? "";
	try {
		return decodeURIComponent(rawRoomName);
	} catch {
		return rawRoomName;
	}
}

/**
 * Whether the websocket connection url carries ?reconnect=true.
 */
function isReconnectRequest(req: express.Request): boolean {
	const connectUrl = new URL(req.url, `ws://${req.headers.host ?? "localhost"}`);
	return connectUrl.searchParams.get("reconnect") === "true";
}

export function addClient(client: Client) {
	log.info(`New ${client.clientType} client (${client.id}) joining room ${client.room}`);
	connections.add(client);
	connectionsById.set(client.id, client);
	client.on("auth", onClientAuth);
	client.on("reauth", onClientReauth);
	client.on("message", onClientMessage);
	client.on("disconnect", onClientDisconnect);
}

async function onClientAuth(client: Client, token: AuthToken, session: SessionInfo) {
	const joining = joinAuthenticatedClient(client, token, session);
	pendingRoomJoins.set(client, joining);
	try {
		await joining;
	} catch (error) {
		log.error(`Failed to finish joining client ${client.id}: ${String(error)}`);
		if (connections.has(client)) {
			client.kick(OttWebsocketError.UNKNOWN);
		}
	} finally {
		pendingRoomJoins.delete(client);
	}
}

/**
 * The identity behind an open socket changed (a login rotates the token, claiming a room
 * makes the viewer its owner). The viewer keeps their seat: the room learns the new
 * identity, everyone sees the updated name and role, and the client receives the
 * current state so its own permissions refresh.
 */
async function onClientReauth(client: Client, token: AuthToken, session: SessionInfo) {
	await pendingRoomJoins.get(client);
	const result = await roommanager.getRoom(client.room, { mustAlreadyBeLoaded: true });
	if (!connections.has(client) || !result.ok) {
		throw new InvalidTokenException();
	}
	const room = result.value;
	if (
		room.owner &&
		session.isLoggedIn &&
		session.user_id &&
		(await storage.hasBlocked(room.owner.id, session.user_id))
	) {
		// Re-authenticating into a blocked identity must not keep the seat in the room.
		client.kick(OttWebsocketError.ROOM_NOT_FOUND);
		throw new InvalidTokenException();
	}
	if (!(await hasRoomAccess(room, token, session))) {
		client.kick(OttWebsocketError.ROOM_PASSWORD_REQUIRED);
		throw new InvalidTokenException();
	}
	const user = room.getUser(client.id);
	if (!user) {
		throw new InvalidTokenException();
	}
	// Validate the replacement without mutating the member's current permissions.
	const replacement = new RoomUser(client.id, token);
	await replacement.updateInfo(client.getClientInfo());
	if (
		!connections.has(client) ||
		client.token !== token ||
		client.session !== session ||
		room.getUser(client.id) !== user
	) {
		throw new InvalidTokenException();
	}
	Object.assign(user, {
		token,
		user_id: replacement.user_id,
		user: replacement.user,
		unregisteredUsername: replacement.unregisteredUsername,
		joinedAt: user.joinedAt,
	});
	log.info(`Client ${client.id} re-authenticated in room ${room.name}`);
	// The room's own view of this viewer changed: publish it so the name and role in the
	// user list are correct for everyone.
	try {
		await room.syncUser(room.getUserInfo(client.id));
	} catch (error) {
		// Identity is already valid and committed; a broadcast failure must not roll
		// the socket back to a token that no longer matches its room membership.
		log.warn(`Could not publish the identity of client ${client.id}: ${String(error)}`);
	}
	if (!connections.has(client)) {
		return;
	}
	// A full sync gives the client its new role and permissions without a reconnect.
	client.send(
		Object.assign(
			{ action: "sync" },
			room.syncableState(),
			// Re-samples the position together with `serverTime`, so both describe one instant.
			room.playbackClock(),
		) as unknown as ServerMessageSync,
	);
}

async function joinAuthenticatedClient(client: Client, token: AuthToken, session: SessionInfo) {
	const result = await roommanager.getRoom(client.room);
	if (!connections.has(client)) {
		return;
	}
	if (!result.ok) {
		client.kick(OttWebsocketError.ROOM_NOT_FOUND);
		return;
	}
	const room = result.value;
	if (
		room.owner &&
		session.isLoggedIn &&
		session.user_id &&
		(await storage.hasBlocked(room.owner.id, session.user_id))
	) {
		// Do not reveal that the room exists but is blocked.
		client.kick(OttWebsocketError.ROOM_NOT_FOUND);
		return;
	}
	if (!(await hasRoomAccess(room, token, session))) {
		client.kick(OttWebsocketError.ROOM_PASSWORD_REQUIRED);
		return;
	}
	if (!connections.has(client)) {
		return;
	}
	client.room = room.name;
	room.holdEmptyPlaybackForJoin(client.isReconnect);

	// full sync
	const syncMsg = Object.assign(
		{ action: "sync" },
		room.syncableState(),
		// The full sync carries a position, so it carries the instant it was sampled.
		room.playbackClock(),
	) as unknown as ServerMessageSync;
	client.send(syncMsg);

	// join the room
	let clients = roomJoins.get(room.name);
	if (clients === undefined) {
		log.warn("room joins not present, creating");
		clients = new Set<Client>();
		roomJoins.set(room.name, clients);
		roomJoinsByLower.set(room.name.toLowerCase(), room.name);
	}
	clients.add(client);

	// actually join the room
	try {
		await makeRoomRequest(client, {
			type: RoomRequestType.JoinRequest,
			info: client.getClientInfo(),
			reconnect: client.isReconnect,
		});
	} catch (e) {
		log.error(`Failed to process join request for client ${client.id}: ${e}`);
		throw e;
	}
	if (!connections.has(client)) {
		// Disconnect waits for this operation, then removes the member that joinRoom may have added.
		return;
	}

	// Joining can adjust the authoritative position (for example when an empty room resumes).
	// Only the joining client needs that update; broadcasting it would force every other
	// viewer to re-align and briefly freeze their playback.
	const positionMsg: ServerMessageSync = {
		action: "sync",
		...room.playbackClock(),
	};
	client.send(positionMsg);

	// Notes are a variable-length list, so they are not part of `sync`; the joining client
	// gets the full list once and receives every later change as a broadcast.
	client.send(await room.notesSnapshot());

	// Recent chat is also replayed once to the joining client. It stays in memory only and
	// never rides along in `sync`.
	const chatHistory = room.chatHistorySnapshot();
	if (chatHistory.messages.length > 0) {
		client.send(chatHistory);
	}

	// initialize client info
	const clientsInit: ServerMessageUser = {
		action: "user",
		update: {
			kind: "init",
			value: room.users,
		},
	};
	client.send(clientsInit);

	const youmsg: ServerMessageYou = {
		action: "you",
		info: {
			id: client.id,
		},
	};
	client.send(youmsg);

	// Let the client know voice exists and who is already in it, before it joins.
	// Never hand out TURN credentials until this socket is admitted into voice.
	if (isVoiceEnabled()) {
		client.send(await buildVoiceMessage(room.name, null));
	}
}

/**
 * Per-connection message budget. Websocket messages never pass through the REST rate
 * limiter, so without this one connected client could spam chat and room requests as fast
 * as the socket accepts writes. Chat gets its own, much smaller bucket: people send a line
 * at a time, and a chat flood costs every viewer in the room.
 */
const MESSAGE_BUCKET_CAPACITY = 40;
const MESSAGE_BUCKET_REFILL_PER_SEC = 10;
const CHAT_BUCKET_CAPACITY = 5;
const CHAT_BUCKET_REFILL_PER_SEC = 0.5;

interface TokenBucket {
	tokens: number;
	updatedAt: number;
}

const messageBuckets = new WeakMap<Client, { general: TokenBucket; chat: TokenBucket }>();

function takeToken(bucket: TokenBucket, capacity: number, refillPerSec: number): boolean {
	const now = Date.now();
	const elapsedSec = Math.max(0, now - bucket.updatedAt) / 1000;
	bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * refillPerSec);
	bucket.updatedAt = now;
	if (bucket.tokens < 1) {
		return false;
	}
	bucket.tokens -= 1;
	return true;
}

/** @returns false when this connection is over its message budget. */
function consumeMessageBudget(client: Client, msg: ClientMessage): boolean {
	let buckets = messageBuckets.get(client);
	if (!buckets) {
		const now = Date.now();
		buckets = {
			general: { tokens: MESSAGE_BUCKET_CAPACITY, updatedAt: now },
			chat: { tokens: CHAT_BUCKET_CAPACITY, updatedAt: now },
		};
		messageBuckets.set(client, buckets);
	}
	if (!takeToken(buckets.general, MESSAGE_BUCKET_CAPACITY, MESSAGE_BUCKET_REFILL_PER_SEC)) {
		return false;
	}
	if (msg.action === "req" && msg.request?.type === RoomRequestType.ChatRequest) {
		return takeToken(buckets.chat, CHAT_BUCKET_CAPACITY, CHAT_BUCKET_REFILL_PER_SEC);
	}
	return true;
}

function sendClientError(client: Client, error: ServerMessageError): void {
	try {
		client.send(error);
	} catch (sendError) {
		log.error(`Failed to report a request error to client ${client.id}: ${sendError}`);
	}
}

async function onClientMessage(client: Client, msg: ClientMessage) {
	try {
		if (!consumeMessageBudget(client, msg)) {
			log.warn(`Client ${client.id} is over its message budget`);
			sendClientError(client, {
				action: "error",
				name: "TooManyRequests",
				message: "Too many requests. Slow down.",
			});
			return;
		}
		if (msg.action === "ping") {
			// DirectClient answers latency probes in onData; a probe that arrives through the
			// balancer lands here instead, and without a reply the client never gets a sample.
			// Both paths spend the same per-connection budget, so a burst stays bounded.
			if (client.takeLatencyReplyToken()) {
				client.send({ action: "pong", t0: msg.t0, serverTime: Date.now() });
			}
			return;
		}
		if (msg.action === "kickme") {
			client.kick(msg.reason ?? OttWebsocketError.UNKNOWN);
			return;
		}
		// Keep early one-shot frame acknowledgements, but never run them before membership exists.
		await pendingRoomJoins.get(client);
		if (msg.action !== "reauthenticate") {
			await pendingIdentityUpdates.get(client);
		}
		if (!connections.has(client)) {
			return;
		}
		if (client.joinStatus !== ClientJoinStatus.Joined) {
			client.kick(OttWebsocketError.MISSING_TOKEN);
			return;
		}
		if (msg.action === "reauthenticate") {
			if (pendingIdentityUpdates.has(client)) {
				sendClientError(client, {
					action: "error",
					name: "TooManyRequests",
					message: "An identity update is already in progress.",
				});
				return;
			}
			const pending = client.reauthenticate(msg.token);
			pendingIdentityUpdates.set(client, pending);
			try {
				if (!(await pending)) {
					throw new InvalidTokenException();
				}
			} finally {
				pendingIdentityUpdates.delete(client);
			}
			return;
		}
		if (msg.action === "status") {
			const request: RoomRequest = {
				type: RoomRequestType.UpdateUser,
				info: {
					id: client.id,
					status: msg.status,
					diagnostics: msg.diagnostics,
				},
				playbackPrepared: msg.playbackPrepared,
			};
			await makeRoomRequest(client, request);
		} else if (msg.action === "diagnostics") {
			// Diagnostics alone never change the player status the buffer gate reads.
			const request: RoomRequest = {
				type: RoomRequestType.UpdateUser,
				info: { id: client.id, diagnostics: msg.diagnostics },
			};
			await makeRoomRequest(client, request);
		} else if (msg.action === "req") {
			if (
				!msg.request ||
				typeof msg.request !== "object" ||
				Array.isArray(msg.request) ||
				!CLIENT_ROOM_REQUEST_TYPES.has(msg.request.type)
			) {
				log.warn(`Rejecting invalid or internal room request from client ${client.id}`);
				client.kick(OttWebsocketError.UNKNOWN);
				return;
			}
			// WS requests bypass the REST body schemas, so the settings path must run the
			// shared schema here: without it a crafted client can write unvalidated
			// settings (invalid enums, oversized danmaku sources) into the room state and
			// its persistence. Length violations keep their named exceptions so the client
			// can say what was wrong instead of falling back to the generic schema message.
			if (msg.request.type === RoomRequestType.ApplySettingsRequest) {
				const parsed = RoomSettingsSchema.safeParse(
					(msg.request as { settings?: unknown }).settings,
				);
				if (!parsed.success) {
					const issue = parsed.error.issues[0];
					if (
						issue &&
						(issue.path[0] === "title" || issue.path[0] === "description") &&
						issue.code === "too_big"
					) {
						throw new LengthOutOfRangeException(String(issue.path[0]), {
							max: Number(issue.maximum),
						});
					}
					throw new BadApiArgumentException(
						"settings",
						fromZodError(parsed.error).message,
					);
				}
				const { grants, ...rest } = parsed.data;
				const settings: Partial<RoomSettings> = { ...rest };
				// The wire format carries grants as [role, mask] tuples; an absent field
				// must stay absent so the room keeps its current permissions.
				if (grants !== undefined) {
					settings.grants = new Grants(grants);
				}
				msg.request.settings = settings;
			} else if (msg.request.type === RoomRequestType.ChatRequest) {
				const text = (msg.request as { text?: unknown }).text;
				if (
					typeof text !== "string" ||
					text.length === 0 ||
					text.length > MAX_CHAT_MESSAGE_LENGTH
				) {
					throw new LengthOutOfRangeException("chat message", {
						min: 1,
						max: MAX_CHAT_MESSAGE_LENGTH,
					});
				}
			} else if (msg.request.type === RoomRequestType.AddRequest) {
				const videos = (msg.request as { videos?: unknown }).videos;
				if (Array.isArray(videos)) {
					assertQueueBatchSize(videos.length);
				}
			} else if (msg.request.type === RoomRequestType.MuteUserRequest) {
				const parsed = muteUserRequestSchema.safeParse(msg.request);
				if (!parsed.success) {
					throw new BadApiArgumentException(
						"request",
						fromZodError(parsed.error).message,
					);
				}
				msg.request = parsed.data;
			} else if (msg.request.type === RoomRequestType.TransferOwnershipRequest) {
				const parsed = transferOwnershipRequestSchema.safeParse(msg.request);
				if (!parsed.success) {
					throw new BadApiArgumentException(
						"request",
						fromZodError(parsed.error).message,
					);
				}
				msg.request = parsed.data;
			}
			await makeRoomRequest(client, msg.request);
		} else if (msg.action === "reaction") {
			const lastAt = lastReactionAt.get(client);
			if (lastAt !== undefined && Date.now() - lastAt < REACTION_COOLDOWN_MS) {
				return;
			}
			const result = await roommanager.getRoom(client.room, { mustAlreadyBeLoaded: true });
			if (!connections.has(client) || !result.ok) {
				return;
			}
			const room = result.value;
			if (!room.getUser(client.id)) {
				return;
			}
			const mutedUntil = room.getMutedUntil(client.id);
			if (mutedUntil !== null) {
				throw new ChatMutedException(mutedUntil);
			}
			const now = Date.now();
			const prevAt = lastReactionAt.get(client);
			if (prevAt !== undefined && now - prevAt < REACTION_COOLDOWN_MS) {
				return;
			}
			lastReactionAt.set(client, now);
			const senderName = room.users.find(user => user.id === client.id)?.name || "Viewer";
			const reactionMsg: ServerMessageReaction = {
				action: "reaction",
				from: { id: client.id, name: senderName },
				reaction: msg.reaction,
				timestamp: now,
			};
			await broadcast(room.name, reactionMsg);
		} else if (msg.action === "voice") {
			await setVoicePresence(client, msg.joined);
		} else if (msg.action === "signal") {
			relayVoiceSignal(client, msg);
		} else if (msg.action === "notify") {
			if (msg.message === "usernameChanged") {
				const now = Date.now();
				const lastAt = lastUsernameChangedNotifyAt.get(client) ?? 0;
				if (now - lastAt < USERNAME_NOTIFY_COOLDOWN_MS) {
					return;
				}
				lastUsernameChangedNotifyAt.set(client, now);
				void (async () => {
					try {
						await onUserModified(client.token!);
					} catch (err) {
						log.warn(
							`Failed to process usernameChanged notify for client ${client.id}: ${String(err)}`,
						);
					}
				})();
			} else {
				log.warn(`Unknown notify message: ${msg.message}`);
			}
		} else {
			log.warn(`Unknown client message: ${(msg as { action: string }).action}`);
			return;
		}
	} catch (err) {
		const action =
			typeof msg === "object" && msg !== null && "action" in msg
				? String((msg as { action: unknown }).action)
				: "<invalid>";
		log.error(
			`Failed to process client (id=${client.id}, room=${client.room}) message (action=${action}): ${err}`,
		);
		if (err instanceof MissingToken) {
			// The connection cannot be authorized at all, so there is nothing to recover.
			log.error("Client is missing token, kicking client");
			client.kick(OttWebsocketError.MISSING_TOKEN);
			return;
		}
		// A failed request (bad video, permission denied, probe failure, ...) must never
		// drop the connection. Report it to the client that asked; explicit kicks use
		// handleCommand, and connection level failures above use their own codes.
		const errorMsg: ServerMessageError = {
			action: "error",
			name: err instanceof Error ? err.name : "UnknownError",
			message: err instanceof Error ? err.message : String(err),
		};
		if (err instanceof ChatMutedException) {
			errorMsg.until = err.until;
		}
		sendClientError(client, errorMsg);
	}
}

async function onClientDisconnect(client: Client) {
	log.debug(`Client ${client.id} disconnected`);
	if (connections.delete(client)) {
		if (connectionsById.get(client.id) === client) {
			connectionsById.delete(client.id);
		}
		const joins = roomJoins.get(client.room);
		if (joins) {
			joins.delete(client);
			if (joins.size === 0) {
				roomJoins.delete(client.room);
				if (roomJoinsByLower.get(client.room.toLowerCase()) === client.room) {
					roomJoinsByLower.delete(client.room.toLowerCase());
				}
			}
		}
	}

	await removeFromVoice(client);

	// A socket can close while joinRoom awaits identity lookup. Do not let its leave run before
	// the pending join adds the member, leaving a disconnected playback preparer in the room.
	try {
		await pendingRoomJoins.get(client);
		await pendingIdentityUpdates.get(client);
	} catch {
		// onClientAuth owns reporting the failed join; any partially added member still needs cleanup.
	}
	if (client.joinStatus !== ClientJoinStatus.Joined) {
		log.debug(`Client ${client.id} disconnected before joining`);
		return;
	}

	const result = await roommanager.getRoom(client.room, { mustAlreadyBeLoaded: true });
	if (!result.ok) {
		log.error(
			`Failed to get room ${client.room} when processing disconnect: ${result.value.name}: ${result.value.message}`,
		);
		return;
	}
	const room = result.value;
	if (!room.getUser(client.id)) {
		return;
	}
	// it's safe to bypass authenticating the leave request because this event is only triggered by the socket closing
	try {
		await room.processRequestUnsafe(
			{
				type: RoomRequestType.LeaveRequest,
			},
			client.id,
		);
	} catch (err) {
		log.error(`Failed to process leave request for client ${client.id}: ${err}`);
	}

	await broadcast(room.name, {
		action: "user",
		update: {
			kind: "remove",
			value: client.id,
		},
	});
}

function onBalancerConnect(conn: BalancerConnection) {
	log.info(`Connected to balancer ${conn.id}`);
	const result = conn.send(buildGossipMessage());
	if (!result.ok) {
		log.error(`Failed to send initial gossip message to balancer ${conn.id}: ${result.value}`);
	}
}

function onBalancerDisconnect(conn: BalancerConnection) {
	log.info(`Disconnected from balancer ${conn.id}`);
	// Match by connection object identity rather than conn.id so a stale socket closing after a
	// rapid reconnect never kicks clients already attached to the newer balancer connection.
	const leavingClients: BalancerClient[] = [];
	for (const client of connections) {
		if (client instanceof BalancerClient && client.conn === conn) {
			log.debug(`Kicking balancer client ${client.id}`);
			leavingClients.push(client);
		}
	}
	for (const client of leavingClients) {
		client.leave();
	}
}

async function onBalancerMessage(conn: BalancerConnection, message: MsgB2M) {
	log.silly(`balancer message: ${JSON.stringify(message)}`);

	/**
	 * This is a type that maps the message type to the handler for that message type.
	 *
	 * Useful for handling enums that are discriminated by a string, like the ones generated by typeshare.
	 */
	type EnumHandler<T extends { type: string; payload: T["payload"] }> = {
		[P in T["type"]]: (
			instruction: Extract<T, { type: P; payload: T["payload"] }>,
		) => Promise<void>;
	};

	// the intersection type makes it so that it throws a compile error if all the enum variants aren't handled
	const handlers: Record<MsgB2M["type"], unknown> & EnumHandler<MsgB2M> = {
		load: async message => {
			log.debug(`Balancer requested to load room ${message.payload.room}`);
			const msg = message.payload;
			await roommanager.getRoom(msg.room);
		},
		unload: async message => {
			log.debug(`Balancer requested to unload room ${message.payload.room}`);
			const msg = message.payload;
			try {
				await roommanager.unloadRoom(msg.room, UnloadReason.Commanded);
			} catch (err) {
				if (err instanceof RoomNotFoundException) {
					log.debug(`Balancer unload ignored for already-unloaded room ${msg.room}`);
					return;
				}
				throw err;
			}
		},
		join: async message => {
			const msg = message.payload;
			const client = new BalancerClient(msg.room, msg.client, conn);
			client.isReconnect = msg.reconnect ?? false;
			addClient(client);
			await client.auth(msg.token);
		},
		leave: async message => {
			const msg = message.payload;
			const client = connectionsById.get(msg.client);
			if (client instanceof BalancerClient) {
				client.leave();
			} else if (client === undefined) {
				// A Kick already emits disconnect on the Node side; the matching leave
				// message from the balancer is expected to arrive for an unknown client.
				log.debug(`Balancer leave for already-removed client ${msg.client}`);
			} else {
				log.error(`Balancer tried to make client leave that is not a balancer client`);
			}
		},
		client_msg: async message => {
			const msg = message.payload;
			const client = connectionsById.get(msg.client_id);
			if (client instanceof BalancerClient) {
				client.receiveMessage(msg.payload as ClientMessage);
			} else {
				log.error(
					`Balancer sent message for client that does not exist or is not a balancer client`,
				);
			}
		},
		init: async message => {
			const msg = message.payload;
			conn.id = msg.id;
			log.info(`Received init message: ${JSON.stringify(msg.id)}`);
		},
	};

	const handler = handlers[message.type];
	if (!handler) {
		log.error(`Unknown balancer message type: ${(message as { type: string }).type}`);
		return;
	}
	await handler(message as any); // this cast is safe because the type is checked and narrowed above
}

function onBalancerError(conn: BalancerConnection, error: Error) {
	log.error(`Error from balancer ${conn.id}: ${error.message}`);
}

async function makeRoomRequest(client: Client, request: RoomRequest): Promise<void> {
	if (!client.token) {
		throw new MissingToken();
	}
	const result = await roommanager.getRoom(client.room, {
		mustAlreadyBeLoaded: true,
	});
	if (!result.ok) {
		log.error(`Failed to get room ${client.room} when processing request`);
		return;
	}
	const room = result.value;
	await room.processUnauthorizedRequest(request, {
		token: client.token,
		clientId: client.id,
	});
}

const queueSyncSize = new Histogram({
	name: "ott_queue_sync_bytes",
	help: "Serialized queue sync payload size before transport framing",
	buckets: [512, 2048, 8192, 16384, 32768, 65536, 131072, 524288, 1048576],
});
const queueFanoutBytes = new Counter({
	name: "ott_queue_fanout_bytes_total",
	help: "Logical queue sync bytes times intended room recipients before transport framing",
});
async function broadcast(roomName: string, msg: ServerMessage) {
	const clients = roomJoins.get(roomName);
	if (!clients) {
		return;
	}
	const text = JSON.stringify(msg, replacer);
	if (msg.action === "sync" && msg.queue) {
		const size = Buffer.byteLength(text);
		queueSyncSize.observe(size);
		queueFanoutBytes.inc(size * clients.size);
	}
	const balancers = new Set<BalancerConnection>();
	for (const client of [...clients]) {
		if (client instanceof BalancerClient) {
			balancers.add(client.conn);
		} else {
			try {
				client.sendRaw(text);
			} catch (e) {
				if (e instanceof Error) {
					log.error(`failed to send to client: ${e.message}`);
				} else {
					log.error(`failed to send to client`);
				}
			}
		}
	}

	// broadcast to balancers using each client's active connection reference
	for (const conn of balancers) {
		conn.send({
			type: "room_msg",
			payload: {
				room: roomName,
				payload: msg,
			},
		});
	}
}

async function onRoomPublish(roomName: string, msg: ServerMessage) {
	await broadcast(roomName, msg);
}

async function handleCommand(roomName: string, command: ClientManagerCommand) {
	if (command.type === "kick") {
		const client = getClient(command.clientId);
		client?.kick(OttWebsocketError.KICKED);
	} else if (command.type === "send") {
		const client = getClient(command.clientId);
		if (!client || client.room.toLowerCase() !== roomName.toLowerCase()) {
			return;
		}
		try {
			client.send(command.message);
		} catch (error) {
			log.error(`Failed to send message to client ${client.id}: ${error}`);
		}
	}
}

const roomUnloadReasons: Record<UnloadReason, OttWebsocketError> = {
	[UnloadReason.Keepalive]: OttWebsocketError.ROOM_UNLOADED,
	[UnloadReason.Admin]: OttWebsocketError.ROOM_UNLOADED,
	[UnloadReason.Commanded]: OttWebsocketError.AWAY,
	[UnloadReason.Shutdown]: OttWebsocketError.AWAY,
};

function onRoomUnload(roomName: string, reason: UnloadReason) {
	const code = roomUnloadReasons[reason];
	const clients = roomJoins.get(roomName);
	log.debug(`Room unloaded, kicking ${clients?.size} clients`);
	if (clients) {
		for (const client of [...clients]) {
			client.kick(code);
		}
	}

	roomJoins.delete(roomName);
	if (roomJoinsByLower.get(roomName.toLowerCase()) === roomName) {
		roomJoinsByLower.delete(roomName.toLowerCase());
	}
	voiceParticipants.delete(roomName);
	roomRelayChannels.delete(roomName);
	pendingRelayChannels.delete(roomName);
}

function onAnnouncement(text: string) {
	log.debug(`Announcement: ${text}`);
	for (const client of [...connections]) {
		try {
			client.sendRaw(text);
		} catch (e) {
			if (e instanceof Error) {
				log.error(`failed to send to client: ${e.message}`);
			} else {
				log.error(`failed to send to client`);
			}
		}
	}
}

async function onUserModified(token: AuthToken): Promise<void> {
	log.debug(`User was modified, pulling info and telling rooms`);
	const tokenClients: Client[] = [];
	let modifiedUserId: number | undefined;
	for (const client of [...connections]) {
		if (client.token === token) {
			const session = await tokens.getSessionInfo(token);
			if (!connections.has(client) || client.token !== token) {
				continue;
			}
			client.session = session;
			tokenClients.push(client);
			if (client.session?.isLoggedIn) {
				modifiedUserId = client.session.user_id;
			}
		}
	}
	for (const client of tokenClients) {
		if (!connections.has(client) || client.token !== token) {
			continue;
		}
		await makeRoomRequest(client, {
			type: RoomRequestType.UpdateUser,
			info: client.getClientInfo(),
		});
	}
	if (modifiedUserId === undefined) {
		return;
	}
	for (const client of [...connections]) {
		if (
			client.token !== token &&
			client.session?.isLoggedIn &&
			client.session.user_id === modifiedUserId
		) {
			await makeRoomRequest(client, {
				type: RoomRequestType.UpdateUser,
				info: client.getClientInfo(),
			});
		}
	}
}

function getClientByToken(token: AuthToken, roomName: string): Client {
	for (const client of connections) {
		if (!client.token) {
			continue;
		}
		if (client.token === token && client.room.toLowerCase() === roomName.toLowerCase()) {
			return client;
		}
	}
	throw new ClientNotFoundInRoomException(roomName);
}

function getClient(id: ClientId): Client | undefined {
	return connectionsById.get(id);
}

function getClientsInRoom(roomName: string): Client[] {
	const direct = roomJoins.get(roomName);
	if (direct) {
		return [...direct];
	}
	const canonical = roomJoinsByLower.get(roomName.toLowerCase());
	if (canonical) {
		const mapped = roomJoins.get(canonical);
		if (mapped) {
			return [...mapped];
		}
	}
	return [];
}

/**
 * Drop the sockets that stopped answering pings. A connection the browser has abandoned behind
 * a proxy or a sleeping laptop would otherwise keep its user in the room, listed next to the
 * reconnect that replaced it.
 */
export function sweepDeadClients() {
	for (const client of [...connections]) {
		if (client instanceof DirectClient) {
			if (!client.isAlive) {
				client.socket.terminate();
				continue;
			}
			client.isAlive = false;
			client.ping();
		}
	}
}

setInterval(sweepDeadClients, 10000).unref();

/**
 * Accrue estimated relayed volume while voice is active. Accounting in the unit Cloudflare bills
 * on is what lets the budget act as a cost brake instead of a rough guess.
 */
const voiceUsageTickSeconds = Math.max(1, conf.get("voice.usage_tick_seconds"));
setInterval(() => {
	const rooms = [...voiceParticipants.entries()].map(([roomName, participants]) => {
		const selection = roomRelayChannels.get(roomName);
		return {
			participants: participants.size,
			channelId: selection?.channel.id ?? null,
			endpointId: selection?.endpoint?.id ?? null,
		};
	});
	void recordUsage(rooms, voiceUsageTickSeconds);
}, voiceUsageTickSeconds * 1000).unref();

// Refresh short-lived TURN credentials for active voice participants so long calls stay live.
// Even the shortest supported lifetime leaves 60s after the 80% renewal point.
const VOICE_REFRESH_CHECK_MS = 20_000;
async function refreshVoiceRoom(
	roomName: string,
	participants: Set<ClientId>,
	selection: RelaySelection,
): Promise<void> {
	try {
		const msg = await buildVoiceMessage(roomName, selection);
		if (
			voiceParticipants.get(roomName) !== participants ||
			roomRelayChannels.get(roomName) !== selection ||
			!msg.relay
		) {
			return;
		}
		voiceRefreshDeadlines.set(participants, relayRefreshAt(selection));
		for (const client of getClientsInRoom(roomName)) {
			if (participants.has(client.id)) {
				client.send(msg);
			}
		}
	} catch (err) {
		log.debug(`Failed to refresh voice credentials for ${roomName}: ${String(err)}`);
	}
}

/** Disconnect a blocked user from any loaded room owned by the blocker. */
export function disconnectBlockedUser(blockerId: number, blockedUserId: number): void {
	for (const room of roommanager.rooms) {
		if (room.owner?.id !== blockerId) {
			continue;
		}
		for (const client of [...getClientsInRoom(room.name)]) {
			if (client.session?.isLoggedIn && client.session.user_id === blockedUserId) {
				// Do not reveal that the room exists but is blocked.
				client.kick(OttWebsocketError.ROOM_NOT_FOUND);
			}
		}
	}
}

export function refreshDueVoiceRooms() {
	if (!isVoiceEnabled()) {
		return;
	}
	for (const [roomName, participants] of voiceParticipants.entries()) {
		if (
			participants.size === 0 ||
			Date.now() < (voiceRefreshDeadlines.get(participants) ?? 0)
		) {
			continue;
		}
		const selection = roomRelayChannels.get(roomName);
		if (!selection) {
			continue;
		}
		void refreshVoiceRoom(roomName, participants, selection);
	}
}
setInterval(refreshDueVoiceRooms, VOICE_REFRESH_CHECK_MS).unref();

export type ClientManagerCommand = CmdKick | CmdSend;

interface CmdBase {
	type: string;
}

export interface CmdKick extends CmdBase {
	type: "kick";
	clientId: ClientId;
}

export interface CmdSend extends CmdBase {
	type: "send";
	clientId: ClientId;
	message: ServerMessage;
}

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const gaugeWebsocketConnections = new Gauge({
	name: "ott_websocket_connections",
	help: "The number of active websocket connections (deprecated)",
	collect() {
		this.set(connections.size);
	},
});

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const gaugeClients = new Gauge({
	name: "ott_clients_connected",
	help: "The number of clients connected.",
	labelNames: ["clientType", "joinStatus"],
	collect() {
		this.reset();
		for (const client of connections) {
			const clientType = client instanceof DirectClient ? "direct" : "balancer.js";
			this.labels(clientType, ClientJoinStatus[client.joinStatus]).inc();
		}
	},
});

export default {
	setup,
	shutdown,
	disconnectBlockedUser,
	onUserModified,
	getClientByToken,
	makeRoomRequest,
	addClient,
	getClient,
	getClientsInRoom,
	revokeRoomPasswordAccess,
};
