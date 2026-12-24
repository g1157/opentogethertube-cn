import crypto from "node:crypto";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RoomRequestType, type ServerMessage } from "ott-common/models/messages.js";
import { Role, Visibility, type RoomUserInfo } from "ott-common/models/types.js";
import { Room, RoomUser } from "../../room.js";
import type { User } from "../../models/user.js";
import { Room as DbRoom, loadModels } from "../../models/index.js";
import { buildClients, redisClient } from "../../redisclient.js";
import { loadConfigFile } from "../../ott-config.js";
import storage from "../../storage.js";
import { BadApiArgumentException, ClientNotFoundInRoomException } from "../../exceptions.js";
import { PermissionDeniedException } from "ott-common/exceptions.js";
import usermanager from "../../usermanager.js";
import type { ClientManagerCommand } from "../../clientmanager.js";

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

type Output = {
	publish: ReturnType<typeof vi.fn<(roomName: string, message: ServerMessage) => void>>;
	command: ReturnType<typeof vi.fn<(roomName: string, command: ClientManagerCommand) => void>>;
};

function published(output: Output): Record<string, unknown>[] {
	return output.publish.mock.calls.map(call => call[1] as unknown as Record<string, unknown>);
}

function commands(output: Output): Record<string, unknown>[] {
	return output.command.mock.calls.map(call => call[1] as unknown as Record<string, unknown>);
}

function transferMessages(output: Output, state?: string) {
	return commands(output)
		.filter(command => command.type === "send")
		.map(command => command.message as Record<string, unknown>)
		.filter(
			message =>
				message.action === "ownership-transfer" &&
				(state === undefined || message.state === state),
		);
}

function addLoggedInUsers(room: Room) {
	addUser(room, "owner", { userId: 1, username: "Owner", token: "owner-token" });
	addUser(room, "target", { userId: 2, username: "Target", token: "target-token" });
	addUser(room, "other", { userId: 3, username: "Other", token: "other-token" });
	addUser(room, "guest", { username: "Guest", token: "guest-token" });
	room.userRoles.get(Role.Administrator)!.add(1);
	room.userRoles.get(Role.Moderator)!.add(2);
	room.userRoles.get(Role.TrustedUser)!.add(2);
	room.userRoles.get(Role.TrustedUser)!.add(3);
}

describe("room ownership transfer", () => {
	const rooms: Room[] = [];
	let nextRoom = 0;
	const createdUserIds: number[] = [];
	const createdRoomNames: string[] = [];

	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
	});

	afterEach(async () => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		for (const room of rooms.splice(0)) {
			room.dispose();
		}
		for (const name of createdRoomNames.splice(0)) {
			await DbRoom.destroy({ where: { name } });
			await redisClient.del(`room:${name}`);
		}
		for (const id of createdUserIds.splice(0)) {
			const user = await usermanager.getUser({ id });
			await user?.destroy();
		}
	});

	function createTemporaryRoom() {
		const owner = makeUser(1, "Owner");
		const output: Output = { publish: vi.fn(), command: vi.fn() };
		const room = new Room(
			{ name: `ownership-room-${nextRoom++}`, isTemporary: true, owner },
			output,
		);
		room.cancelPendingPersistence();
		vi.spyOn(room, "throttledSync").mockReturnValue(undefined);
		rooms.push(room);
		addLoggedInUsers(room);
		return { room, output };
	}

	function offer(room: Room, target = "target") {
		return room.processRequest(
			{
				type: RoomRequestType.TransferOwnershipRequest,
				action: "offer",
				targetClientId: target,
			},
			contextFor(room, "owner"),
		);
	}

	it("transfers ownership, demotes the old owner, clears stale roles, and broadcasts updates", async () => {
		const { room, output } = createTemporaryRoom();
		const updateRoom = vi.spyOn(storage, "updateRoom").mockResolvedValue(true);
		const before = Date.now();
		await offer(room);

		const offered = transferMessages(output, "offered");
		expect(offered).toHaveLength(2);
		expect(new Set(offered.map(msg => (msg.from as RoomUserInfo).id))).toEqual(
			new Set(["owner"]),
		);
		expect(new Set(offered.map(msg => (msg.to as RoomUserInfo).id))).toEqual(
			new Set(["target"]),
		);
		expect(offered[0].expiresAt).toBeGreaterThanOrEqual(before + 60_000);

		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
			contextFor(room, "target"),
		);

		expect(room.owner?.id).toBe(2);
		expect(room.getRole(room.getUser("owner")!)).toBe(Role.RegisteredUser);
		expect(room.getRole(room.getUser("target")!)).toBe(Role.Owner);
		for (const role of [Role.Administrator, Role.Moderator, Role.TrustedUser]) {
			expect(room.userRoles.get(role)?.has(1)).toBe(false);
			expect(room.userRoles.get(role)?.has(2)).toBe(false);
		}
		expect(room.userRoles.get(Role.TrustedUser)?.has(3)).toBe(true);

		const userUpdates = published(output).filter(msg => msg.action === "user");
		expect(userUpdates).toContainEqual({
			action: "user",
			update: {
				kind: "update",
				value: expect.objectContaining({ id: "owner", role: Role.RegisteredUser }),
			},
		});
		expect(userUpdates).toContainEqual({
			action: "user",
			update: {
				kind: "update",
				value: expect.objectContaining({ id: "target", role: Role.Owner }),
			},
		});
		expect(published(output)).toContainEqual(
			expect.objectContaining({ action: "sync", hasOwner: true }),
		);

		const accepted = transferMessages(output, "accepted");
		expect(accepted).toHaveLength(2);
		expect(accepted[0]).toMatchObject({
			from: expect.objectContaining({ id: "owner", role: Role.RegisteredUser }),
			to: expect.objectContaining({ id: "target", role: Role.Owner }),
		});
		expect(updateRoom).not.toHaveBeenCalled();
	});

	it("cancels an offer when the owner cancels it", async () => {
		const { room, output } = createTemporaryRoom();
		await offer(room);
		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "cancel" },
			contextFor(room, "owner"),
		);
		expect(transferMessages(output, "cancelled")).toHaveLength(2);
		expect(room.owner?.id).toBe(1);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, "target"),
			),
		).rejects.toBeInstanceOf(BadApiArgumentException);
	});

	it("lets the target decline and leaves the owner unchanged", async () => {
		const { room, output } = createTemporaryRoom();
		await offer(room);
		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "decline" },
			contextFor(room, "target"),
		);
		expect(transferMessages(output, "declined")).toHaveLength(2);
		expect(room.owner?.id).toBe(1);
		expect(room.getRole(room.getUser("target")!)).toBe(Role.Moderator);
	});

	it("expires an offer after sixty seconds", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
		const { room, output } = createTemporaryRoom();
		await offer(room);
		await vi.advanceTimersByTimeAsync(59_999);
		expect(transferMessages(output, "expired")).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(1);
		expect(transferMessages(output, "expired")).toHaveLength(2);
		expect(room.owner?.id).toBe(1);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, "target"),
			),
		).rejects.toBeInstanceOf(BadApiArgumentException);
	});

	it("rejects invalid initiators, targets, and acceptors", async () => {
		const { room } = createTemporaryRoom();
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.TransferOwnershipRequest,
					action: "offer",
					targetClientId: "target",
				},
				contextFor(room, "other"),
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.TransferOwnershipRequest,
					action: "offer",
					targetClientId: "owner",
				},
				contextFor(room, "owner"),
			),
		).rejects.toBeInstanceOf(BadApiArgumentException);
		await expect(offer(room, "guest")).rejects.toBeInstanceOf(BadApiArgumentException);
		await expect(offer(room, "missing")).rejects.toBeInstanceOf(ClientNotFoundInRoomException);
		await offer(room);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, "other"),
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, "owner"),
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
	});

	it("replaces an earlier pending offer and notifies the previous target", async () => {
		const { room, output } = createTemporaryRoom();
		await offer(room, "target");
		output.command.mockClear();
		await offer(room, "other");
		expect(transferMessages(output, "cancelled")).toHaveLength(2);
		expect(transferMessages(output, "offered")).toHaveLength(2);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, "target"),
			),
		).rejects.toBeInstanceOf(PermissionDeniedException);
		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
			contextFor(room, "other"),
		);
		expect(room.owner?.id).toBe(3);
	});

	it.each(["owner", "target"])("cancels a pending offer when %s leaves", async leaver => {
		const { room, output } = createTemporaryRoom();
		await offer(room);
		output.command.mockClear();
		await room.leaveRoom({ type: RoomRequestType.LeaveRequest }, contextFor(room, leaver));
		expect(transferMessages(output, "cancelled")).toHaveLength(2);
		expect(room.owner?.id).toBe(1);
		const remaining = leaver === "owner" ? "target" : "owner";
		await expect(
			room.processRequest(
				{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
				contextFor(room, remaining),
			),
		).rejects.toThrow();
	});

	it("persists a permanent-room transfer and restores it without a Redis snapshot", async () => {
		const suffix = crypto.randomBytes(6).toString("hex");
		const ownerUser = await usermanager.registerUser({
			email: null,
			username: `own-owner-${suffix}`,
			password: "password1234",
		});
		const targetUser = await usermanager.registerUser({
			email: null,
			username: `own-target-${suffix}`,
			password: "password1234",
		});
		createdUserIds.push(ownerUser.id, targetUser.id);
		const name = `ownership-permanent-${suffix}`;
		createdRoomNames.push(name);
		const output: Output = { publish: vi.fn(), command: vi.fn() };
		const room = new Room(
			{
				name,
				isTemporary: false,
				visibility: Visibility.Public,
				owner: ownerUser,
			},
			output,
		);
		rooms.push(room);
		room.cancelPendingPersistence();
		vi.spyOn(room, "throttledSync").mockReturnValue(undefined);
		expect(await storage.saveRoom(room)).toBe(true);
		addUser(room, "owner", {
			userId: ownerUser.id,
			username: ownerUser.username,
			token: "owner-token",
		});
		addUser(room, "target", {
			userId: targetUser.id,
			username: targetUser.username,
			token: "target-token",
		});
		room.userRoles.get(Role.Moderator)!.add(targetUser.id);
		room.userRoles.get(Role.Administrator)!.add(ownerUser.id);

		await offer(room);
		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
			contextFor(room, "target"),
		);
		room.saveStateToRedisDebounced.cancel();

		const saved = await storage.getRoomByName(name);
		expect(saved?.owner?.id).toBe(targetUser.id);
		expect(saved?.userRoles.get(Role.Moderator)?.has(targetUser.id)).toBe(false);
		expect(saved?.userRoles.get(Role.Administrator)?.has(ownerUser.id)).toBe(false);
		await redisClient.del(`room:${name}`);

		const restored = new Room(saved!, {
			publish: vi.fn(),
			command: vi.fn(),
		});
		rooms.push(restored);
		restored.cancelPendingPersistence();
		vi.spyOn(restored, "throttledSync").mockReturnValue(undefined);
		expect(restored.owner?.id).toBe(targetUser.id);
		expect(restored.getRoleFromSession({ isLoggedIn: true, user_id: targetUser.id })).toBe(
			Role.Owner,
		);
		expect(restored.getRoleFromSession({ isLoggedIn: true, user_id: ownerUser.id })).toBe(
			Role.RegisteredUser,
		);
	});

	it("keeps temporary-room ownership in memory only", async () => {
		const { room } = createTemporaryRoom();
		const updateRoom = vi.spyOn(storage, "updateRoom").mockResolvedValue(true);
		await offer(room);
		await room.processRequest(
			{ type: RoomRequestType.TransferOwnershipRequest, action: "accept" },
			contextFor(room, "target"),
		);
		expect(updateRoom).not.toHaveBeenCalled();
	});
});
