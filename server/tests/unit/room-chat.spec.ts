import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RoomRequestType, type MuteUserRequest } from "ott-common/models/messages.js";
import { Role } from "ott-common/models/types.js";
import { Room, RoomUser } from "../../room.js";
import type { User } from "../../models/user.js";
import { loadModels } from "../../models/index.js";
import { buildClients } from "../../redisclient.js";
import { loadConfigFile, conf } from "../../ott-config.js";
import { BadApiArgumentException, ChatMutedException } from "../../exceptions.js";
import { PermissionDeniedException } from "ott-common/exceptions.js";
import permissions from "ott-common/permissions.js";
import clientmanager from "../../clientmanager.js";
import { Client } from "../../client.js";
import roommanager from "../../roommanager.js";
import { UnloadReason } from "../../generated.js";
import tokens, { type SessionInfo } from "../../auth/tokens.js";
import { OttWebsocketError } from "ott-common/models/types.js";
import usermanager from "../../usermanager.js";

function makeUser(id: number, username: string): User {
	return {
		id,
		username,
		avatarVersion: null,
		bio: null,
		profileHidden: false,
		createdAt: new Date(1_700_000_000_000),
	} as User;
}

function addUser(
	room: Room,
	id: string,
	options: { userId?: number; username: string; token?: string },
): RoomUser {
	const user = new RoomUser(id, options.token ?? `${id}-token`);
	user.unregisteredUsername = options.username;
	if (options.userId !== undefined) {
		user.user_id = options.userId;
		user.user = makeUser(options.userId, options.username);
	}
	room.realusers.push(user);
	return user;
}

function contextFor(room: Room, clientId: string) {
	const info = room.getUserInfo(clientId);
	return { clientId, username: info.name, role: info.role };
}

describe("room chat history", () => {
	const rooms: Room[] = [];
	const originalLimit = conf.get("room.chat_history_size");

	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
	});

	afterEach(() => {
		conf.set("room.chat_history_size", originalLimit);
		for (const room of rooms.splice(0)) {
			room.dispose();
		}
	});

	function createRoom(name: string) {
		const output = { publish: vi.fn(), command: vi.fn() };
		const room = new Room({ name, isTemporary: true }, output);
		room.cancelPendingPersistence();
		vi.spyOn(room, "throttledSync").mockReturnValue(undefined);
		rooms.push(room);
		addUser(room, "alice", { username: "Alice", token: "alice-token" });
		return { room, output };
	}

	it("keeps the newest messages up to the configured limit and exposes isolated snapshots", async () => {
		conf.set("room.chat_history_size", 2);
		const { room, output } = createRoom("chat-history-trim");
		const context = contextFor(room, "alice");
		for (const text of ["one", "two", "three"]) {
			await room.processRequest({ type: RoomRequestType.ChatRequest, text }, context);
		}

		const snapshot = room.chatHistorySnapshot();
		expect(snapshot.action).toBe("chat-history");
		expect(snapshot.messages.map(message => message.text)).toEqual(["two", "three"]);
		expect(snapshot.messages.every(message => typeof message.id === "string")).toBe(true);
		expect(snapshot.messages.every(message => typeof message.timestamp === "number")).toBe(
			true,
		);
		expect(output.publish).toHaveBeenCalledWith(
			"chat-history-trim",
			expect.objectContaining({ action: "chat", text: "three" }),
		);

		snapshot.messages[0].text = "mutated";
		snapshot.messages[0].from.name = "mutated";
		expect(room.chatHistorySnapshot().messages[0]).toMatchObject({
			text: "two",
			from: { name: "Alice" },
		});
	});

	it("disables history when the configured size is zero", async () => {
		conf.set("room.chat_history_size", 0);
		const { room } = createRoom("chat-history-disabled");
		await room.processRequest(
			{ type: RoomRequestType.ChatRequest, text: "hello" },
			contextFor(room, "alice"),
		);
		expect(room.chatHistorySnapshot()).toEqual({ action: "chat-history", messages: [] });
	});

	it("never includes history in syncable room state", async () => {
		const { room } = createRoom("chat-history-not-synced");
		await room.processRequest(
			{ type: RoomRequestType.ChatRequest, text: "private history" },
			contextFor(room, "alice"),
		);
		expect(JSON.stringify(room.syncableState())).not.toContain("private history");
		expect(JSON.stringify(room.serializeState())).not.toContain("private history");
	});
});

describe("room chat mutes", () => {
	const rooms: Room[] = [];
	let nextRoom = 0;

	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		for (const room of rooms.splice(0)) {
			room.dispose();
		}
	});

	function createRoom() {
		const owner = makeUser(1, "Owner");
		const output = { publish: vi.fn(), command: vi.fn() };
		const room = new Room(
			{ name: `mute-room-${nextRoom++}`, isTemporary: true, owner },
			output,
		);
		room.cancelPendingPersistence();
		vi.spyOn(room, "throttledSync").mockReturnValue(undefined);
		rooms.push(room);
		addUser(room, "owner", { userId: 1, username: "Owner", token: "owner-token" });
		addUser(room, "mod", { userId: 2, username: "Mod", token: "mod-token" });
		addUser(room, "trusted", { userId: 3, username: "Trusted", token: "trusted-token" });
		addUser(room, "guest", { username: "Guest", token: "shared-guest-token" });
		addUser(room, "guest-other", { username: "Other", token: "shared-guest-token" });
		room.userRoles.get(Role.Moderator)!.add(2);
		room.userRoles.get(Role.TrustedUser)!.add(3);
		return { room, output };
	}

	it("grants mute to moderators by default and upgrades old permission revisions", () => {
		const grants = new permissions.Grants();
		expect(grants.granted(Role.Moderator, "manage-users.mute")).toBe(true);
		expect(grants.granted(Role.TrustedUser, "manage-users.mute")).toBe(false);
		expect(permissions.ROOM_PERMISSIONS_REVISION).toBe(2);
		expect(permissions.PERMISSIONS).toHaveLength(30);

		const oldGrants = new permissions.Grants();
		oldGrants.setRoleGrants(
			Role.Moderator,
			oldGrants.getMask(Role.Moderator) &
				~permissions.parseIntoGrantMask(["manage-users.mute"]),
		);
		expect(oldGrants.granted(Role.Moderator, "manage-users.mute")).toBe(false);
		permissions.applyPermissionAdditions(oldGrants, 1);
		expect(oldGrants.granted(Role.Moderator, "manage-users.mute")).toBe(true);
		expect(oldGrants.granted(Role.UnregisteredUser, "configure-room.set-danmaku-source")).toBe(
			true,
		);
	});

	it("mutes by stable guest identity, broadcasts mutedUntil, and unmutes", async () => {
		const { room, output } = createRoom();
		const mod = contextFor(room, "mod");
		const before = Date.now();
		await room.processRequest(
			{
				type: RoomRequestType.MuteUserRequest,
				clientId: "guest",
				action: "mute",
				durationSeconds: 300,
			},
			mod,
		);

		const mutedUntil = room.getMutedUntil("guest");
		expect(mutedUntil).not.toBeNull();
		expect(mutedUntil!).toBeGreaterThanOrEqual(before + 300_000);
		expect(room.getMutedUntil("guest-other")).toBe(mutedUntil);
		expect(room.getUserInfo("guest").mutedUntil).toBe(mutedUntil);
		const published = () => output.publish.mock.calls.map(call => call[1]);
		expect(published()).toContainEqual({
			action: "user",
			update: { kind: "update", value: expect.objectContaining({ id: "guest", mutedUntil }) },
		});
		expect(published()).toContainEqual({
			action: "user",
			update: {
				kind: "update",
				value: expect.objectContaining({ id: "guest-other", mutedUntil }),
			},
		});

		await expect(
			room.processRequest(
				{ type: RoomRequestType.ChatRequest, text: "blocked" },
				contextFor(room, "guest"),
			),
		).rejects.toMatchObject({ name: "ChatMutedException", until: mutedUntil });
		await expect(
			room.processRequest(
				{ type: RoomRequestType.ChatRequest, text: "blocked too" },
				contextFor(room, "guest-other"),
			),
		).rejects.toBeInstanceOf(ChatMutedException);

		output.publish.mockClear();
		await room.processRequest(
			{ type: RoomRequestType.MuteUserRequest, clientId: "guest", action: "unmute" },
			mod,
		);
		expect(room.getMutedUntil("guest")).toBeNull();
		expect(room.getUserInfo("guest").mutedUntil).toBeNull();
		expect(output.publish.mock.calls.map(call => call[1])).toContainEqual({
			action: "user",
			update: {
				kind: "update",
				value: expect.objectContaining({ id: "guest", mutedUntil: null }),
			},
		});
		await expect(
			room.processRequest(
				{ type: RoomRequestType.ChatRequest, text: "allowed" },
				contextFor(room, "guest"),
			),
		).resolves.toBeUndefined();
	});

	it("rejects unauthorized, self, owner, and same-or-higher-role mutes", async () => {
		const { room } = createRoom();
		const trusted = contextFor(room, "trusted");
		const mod = contextFor(room, "mod");

		await expect(
			room.processRequest(
				{
					type: RoomRequestType.MuteUserRequest,
					clientId: "guest",
					action: "mute",
					durationSeconds: 300,
				},
				trusted,
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
		for (const target of ["mod", "owner"]) {
			await expect(
				room.processRequest(
					{
						type: RoomRequestType.MuteUserRequest,
						clientId: target,
						action: "mute",
						durationSeconds: 300,
					},
					mod,
				),
			).rejects.toBeInstanceOf(PermissionDeniedException);
		}
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.MuteUserRequest,
					clientId: "guest",
					action: "mute",
					durationSeconds: 300,
				},
				contextFor(room, "guest"),
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
	});

	it("validates durations and actions at the room boundary", async () => {
		const { room } = createRoom();
		const mod = contextFor(room, "mod");
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.MuteUserRequest,
					clientId: "guest",
					action: "mute",
					durationSeconds: 100,
				} as unknown as MuteUserRequest,
				mod,
			),
		).rejects.toBeInstanceOf(BadApiArgumentException);
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.MuteUserRequest,
					clientId: "guest",
					action: "unmute",
					durationSeconds: 300,
				} as unknown as MuteUserRequest,
				mod,
			),
		).rejects.toBeInstanceOf(BadApiArgumentException);
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.MuteUserRequest,
					clientId: "missing",
					action: "mute",
					durationSeconds: 300,
				},
				mod,
			),
		).rejects.toThrow();
	});

	it("expires a mute automatically and broadcasts the cleared state", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
		const { room, output } = createRoom();
		await room.processRequest(
			{
				type: RoomRequestType.MuteUserRequest,
				clientId: "guest",
				action: "mute",
				durationSeconds: 300,
			},
			contextFor(room, "mod"),
		);
		expect(room.getMutedUntil("guest")).not.toBeNull();
		output.publish.mockClear();

		await vi.advanceTimersByTimeAsync(300_000);
		expect(room.getMutedUntil("guest")).toBeNull();
		expect(output.publish.mock.calls.map(call => call[1])).toContainEqual({
			action: "user",
			update: {
				kind: "update",
				value: expect.objectContaining({ id: "guest", mutedUntil: null }),
			},
		});
	});
});

class TestClient extends Client {
	sendRawMock = vi.fn<(msg: string) => void>();
	kickMock = vi.fn<(code: OttWebsocketError) => void>();

	get clientType() {
		return "test";
	}

	sendRaw(msg: string): void {
		this.sendRawMock(msg);
	}

	kick(code: OttWebsocketError): void {
		this.kickMock(code);
		this.emit("disconnect", this);
	}
}

function sentMessages(client: TestClient): Record<string, unknown>[] {
	return client.sendRawMock.mock.calls.map(
		call => JSON.parse(call[0]) as Record<string, unknown>,
	);
}

async function authenticate(client: Client, token: string, session: SessionInfo) {
	await tokens.setSessionInfo(token, session);
	await client.auth(token);
}

describe("ClientManager chat history and mute enforcement", () => {
	const roomName = "chat-history-join-room";

	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
		await clientmanager.setup();
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await roommanager.unloadRoom(roomName, UnloadReason.Admin);
	});

	it("replays history once on join, rejects muted reactions, and validates balancer mute payloads", async () => {
		await roommanager.createRoom({ name: roomName, isTemporary: true });
		const room = (await roommanager.getRoom(roomName)).unwrap();
		addUser(room, "seed", { username: "Seed", token: "seed-token" });
		await room.processRequest(
			{ type: RoomRequestType.ChatRequest, text: "welcome" },
			{ clientId: "seed", username: "Seed", role: Role.UnregisteredUser },
		);

		const owner = makeUser(1, "Owner");
		room.owner = owner;
		addUser(room, "owner-client", { userId: 1, username: "Owner", token: "owner-token" });

		const modUser = await usermanager.registerUser({
			email: null,
			username: `chat-mod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
			password: "password1234",
		});
		const guest = new TestClient(roomName);
		const moderator = new TestClient(roomName);
		clientmanager.addClient(guest);
		clientmanager.addClient(moderator);
		try {
			await authenticate(guest, "chat-guest-token", { isLoggedIn: false, username: "Guest" });
			await authenticate(moderator, "chat-mod-token", {
				isLoggedIn: true,
				user_id: modUser.id,
			});
			await vi.waitFor(() =>
				expect(clientmanager.getClientsInRoom(roomName)).toHaveLength(2),
			);
			const history = sentMessages(guest).find(msg => msg.action === "chat-history");
			expect(history).toMatchObject({
				action: "chat-history",
				messages: [expect.objectContaining({ text: "welcome" })],
			});

			room.userRoles.get(Role.Moderator)!.add(modUser.id);
			guest.sendRawMock.mockClear();
			moderator.sendRawMock.mockClear();

			moderator.emit("message", moderator, {
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId: guest.id,
					action: "mute",
					durationSeconds: 300,
				},
			});
			await vi.waitFor(() => expect(room.getMutedUntil(guest.id)).not.toBeNull());
			const mutedUntil = room.getMutedUntil(guest.id)!;

			guest.sendRawMock.mockClear();
			guest.emit("message", guest, { action: "reaction", reaction: "heart" });
			await vi.waitFor(() =>
				expect(sentMessages(guest).find(msg => msg.action === "error")).toMatchObject({
					name: "ChatMutedException",
					until: mutedUntil,
				}),
			);
			expect(guest.kickMock).not.toHaveBeenCalled();

			// Balancer connections bypass DirectClient's schema parser, so ClientManager
			// must reject malformed mute payloads without kicking the socket.
			moderator.sendRawMock.mockClear();
			moderator.emit("message", moderator, {
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId: guest.id,
					action: "mute",
					durationSeconds: 123,
				},
			} as never);
			await vi.waitFor(() =>
				expect(sentMessages(moderator).find(msg => msg.action === "error")).toMatchObject({
					name: "BadApiArgumentException",
				}),
			);
			expect(moderator.kickMock).not.toHaveBeenCalled();
		} finally {
			guest.kick(OttWebsocketError.AWAY);
			moderator.kick(OttWebsocketError.AWAY);
			await modUser.destroy();
		}
	});
});

describe("ownership transfer request schema", () => {
	it("rejects malformed transfer requests", async () => {
		const { transferOwnershipRequestSchema } = await import("../../ws-schemas.js");
		expect(
			transferOwnershipRequestSchema.safeParse({
				type: RoomRequestType.TransferOwnershipRequest,
				action: "offer",
				targetClientId: "target",
			}).success,
		).toBe(true);
		for (const payload of [
			{ type: RoomRequestType.TransferOwnershipRequest, action: "offer" },
			{ type: RoomRequestType.TransferOwnershipRequest, action: "bogus" },
			{
				type: RoomRequestType.TransferOwnershipRequest,
				action: "accept",
				targetClientId: "target",
			},
			{
				type: RoomRequestType.TransferOwnershipRequest,
				action: "offer",
				targetClientId: "target",
				extra: true,
			},
		]) {
			expect(transferOwnershipRequestSchema.safeParse(payload).success).toBe(false);
		}
	});
});
