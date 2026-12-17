import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import _ from "lodash";
import {
	CachedVideo,
	Room as DbRoom,
	RoomSubscription as DbRoomSubscription,
	RoomVisit as DbRoomVisit,
	User,
	loadModels,
} from "../../models/index.js";
import storage from "../../storage.js";
import permissions from "ott-common/permissions.js";
import { Visibility, QueueMode, BufferGateMode, Role } from "ott-common/models/types.js";
import type { Video } from "ott-common/models/video.js";
import { Room } from "../../room.js";
import { roomToDb, roomToDbPartial } from "../../storage/room.js";
import { buildClients } from "../../redisclient.js";

describe("Storage: Room Spec", { retry: 3 }, () => {
	beforeAll(async () => {
		loadModels();
		await buildClients();
	});

	afterEach(async () => {
		await DbRoom.destroy({ where: { name: "example" } });
		await DbRoom.destroy({ where: { name: "Example" } });
		await DbRoom.destroy({ where: { name: "capitalizedexampleroom" } });
		await DbRoom.destroy({ where: { name: "CapitalizedExampleRoom" } });
	});

	it("roomToDb and roomToDbPartial should return the same object", () => {
		const user = new User();
		user.id = 1;
		const room = new Room({
			name: "example",
			title: "Example Room",
			description: "This is an example room.",
			owner: user,
		});
		const dbroom = roomToDb(room);
		const dbroomPartial = roomToDbPartial(room);
		expect(dbroom).toMatchObject(dbroomPartial);
	});

	it("persists passwordHash when saving a room and reloading it", async () => {
		const room = new Room({
			name: "example",
			title: "Locked room",
			visibility: Visibility.Public,
			isTemporary: false,
			passwordHash: "$argon2id$test-hash",
		});
		expect(roomToDb(room).passwordHash).toBe("$argon2id$test-hash");
		expect(await storage.saveRoom(room)).toBe(true);
		expect(await storage.getRoomPasswordHash("example")).toBe("$argon2id$test-hash");
		const loaded = await storage.getRoomByName("example");
		expect(loaded?.passwordHash).toBe("$argon2id$test-hash");
	});

	it("persists the permissions revision so a role removal survives a reload", async () => {
		const permission = permissions.PERMISSIONS.find(
			p => p.name === "configure-room.set-danmaku-source",
		);
		expect(permission).toBeDefined();
		const grants = new permissions.Grants();
		grants.setRoleGrants(
			Role.UnregisteredUser,
			grants.getMask(Role.UnregisteredUser) & ~permission!.mask,
		);

		await DbRoom.destroy({ where: { name: "permrevision" } });
		const room = new Room({
			name: "permrevision",
			isTemporary: false,
			grants,
			permissionsRevision: permissions.ROOM_PERMISSIONS_REVISION,
		});
		expect(await storage.saveRoom(room)).toBe(true);

		const reloaded = await storage.getRoomByName("permrevision");
		expect(reloaded).not.toBeNull();
		expect(reloaded!.permissionsRevision).toBe(permissions.ROOM_PERMISSIONS_REVISION);
		// Loading must not re-apply the additions over the owner's removal.
		expect(reloaded!.grants.granted(Role.UnregisteredUser, permission!.name)).toBe(false);
		await DbRoom.destroy({ where: { name: "permrevision" } });
	});

	it("should return room object without extra properties", async () => {
		await storage.saveRoom(
			new Room({
				name: "example",
				title: "Example Room",
				description: "This is an example room.",
				visibility: Visibility.Public,
				queueMode: QueueMode.Vote,
			}),
		);

		await new Promise(resolve => setTimeout(resolve, 200));

		const room = await storage.getRoomByName("example");
		expect(room).not.toBeNull();
		expect(room).toBeDefined();
		expect(typeof room).toEqual("object");
		expect(room).not.toBeInstanceOf(DbRoom);
		expect(room).toEqual(
			expect.objectContaining({
				name: "example",
				title: "Example Room",
				description: "This is an example room.",
				visibility: Visibility.Public,
				queueMode: QueueMode.Vote,
				owner: null,
			}),
		);
	});

	it("should return room object from room name, case insensitive", async () => {
		await storage.saveRoom(
			new Room({
				name: "CapitalizedExampleRoom",
				title: "Example Room",
				description: "This is an example room.",
				visibility: Visibility.Public,
			}),
		);

		const room = await storage.getRoomByName("capitalizedexampleroom");
		expect(room).toMatchObject({
			name: "CapitalizedExampleRoom",
			title: "Example Room",
			description: "This is an example room.",
			visibility: Visibility.Public,
			owner: null,
		});
	});

	it("should load queueMode from storage", async () => {
		await storage.saveRoom(new Room({ name: "example", queueMode: QueueMode.Vote }));

		const room = await storage.getRoomByName("example");
		expect(_.pick(room, "queueMode")).toEqual({
			queueMode: QueueMode.Vote,
		});
	});

	it("round-trips bufferGateMode through full and partial database writes", async () => {
		await storage.saveRoom(new Room({ name: "example", bufferGateMode: BufferGateMode.Pause }));
		expect((await storage.getRoomByName("example"))?.bufferGateMode).toBe(BufferGateMode.Pause);
		await storage.updateRoom({ name: "example", bufferGateMode: BufferGateMode.Off });
		expect((await storage.getRoomByName("example"))?.bufferGateMode).toBe(BufferGateMode.Off);
	});

	it("should create room in database", async () => {
		expect(await DbRoom.findOne({ where: { name: "example" } })).toBeNull();

		expect(
			await storage.saveRoom(
				new Room({
					name: "example",
					title: "Example Room",
					description: "This is an example room.",
					visibility: Visibility.Public,
				}),
			),
		).toBe(true);

		await new Promise(resolve => setTimeout(resolve, 200));

		const room = await DbRoom.findOne({ where: { name: "example" } });
		expect(room).toBeInstanceOf(DbRoom);
		expect(room?.id).toBeDefined();
		expect(room).toMatchObject({
			name: "example",
			title: "Example Room",
			description: "This is an example room.",
			visibility: Visibility.Public,
		});
	});

	it("should not create room if name matches existing room, case insensitive", async () => {
		await storage.saveRoom(
			new Room({ name: "CapitalizedExampleRoom", visibility: Visibility.Public }),
		);

		expect(
			await storage.saveRoom(
				new Room({ name: "capitalizedexampleroom", visibility: Visibility.Public }),
			),
		).toBe(false);
	});

	it("should update the matching room in the database with the provided properties", async () => {
		expect(await DbRoom.findOne({ where: { name: "example" } })).toBeNull();
		expect(await storage.saveRoom(new Room({ name: "example" }))).toBe(true);

		expect(
			await storage.updateRoom({
				name: "example",
				title: "Example Room",
				description: "This is an example room.",
				visibility: Visibility.Unlisted,
			}),
		).toBe(true);

		// HACK: wait for the database to update. This test is flaky without this.
		await new Promise(resolve => setTimeout(resolve, 200));

		const room = await DbRoom.findOne({ where: { name: "example" } });
		expect(room).toBeInstanceOf(DbRoom);
		expect(room?.id).toBeDefined();
		expect(room).toMatchObject({
			name: "example",
			title: "Example Room",
			description: "This is an example room.",
			visibility: Visibility.Unlisted,
		});
	});

	it("should fail to update if provided properties does not include name", () => {
		return expect(
			storage.updateRoom({
				title: "Example Room",
				description: "This is an example room.",
				visibility: Visibility.Unlisted,
			}),
		).rejects.toThrow();
	});

	it("should return true if room name is taken", async () => {
		expect(await DbRoom.findOne({ where: { name: "example" } })).toBeNull();
		expect(await storage.isRoomNameTaken("example")).toBe(false);
		expect(await storage.saveRoom(new Room({ name: "example" }))).toBe(true);
		expect(await storage.isRoomNameTaken("example")).toBe(true);
	});

	it("should return true if room name is taken, case insensitive", async () => {
		await storage.saveRoom(new Room({ name: "Example" }));
		expect(await storage.isRoomNameTaken("example")).toBe(true);
		expect(await storage.isRoomNameTaken("exAMple")).toBe(true);
	});

	it("deletes room subscriptions and visits with the room, case insensitively", async () => {
		const roomName = "CascadeExampleRoom";
		const user = await User.create({
			username: "cascade-delete-user",
			salt: Buffer.from("salt"),
			hash: Buffer.from("hash"),
		});
		try {
			await storage.saveRoom(new Room({ name: roomName, isTemporary: false }));
			await storage.followRoom(user.id, roomName.toUpperCase());
			await storage.recordRoomVisit(user.id, roomName.toLowerCase());
			expect(await storage.isFollowingRoom(user.id, roomName)).toBe(true);
			expect(await DbRoomSubscription.count({ where: { userId: user.id } })).toBe(1);
			expect(await DbRoomVisit.count({ where: { userId: user.id } })).toBe(1);

			expect(await storage.deleteRoom(roomName.toLowerCase())).toBe(true);

			expect(await storage.isFollowingRoom(user.id, roomName)).toBe(false);
			expect(await DbRoomSubscription.count({ where: { userId: user.id } })).toBe(0);
			expect(await DbRoomVisit.count({ where: { userId: user.id } })).toBe(0);
		} finally {
			await DbRoomSubscription.destroy({ where: { userId: user.id } });
			await DbRoomVisit.destroy({ where: { userId: user.id } });
			await storage.deleteRoom(roomName);
			await user.destroy();
		}
	});

	it("should save and load permissions correctly", async () => {
		const grants = permissions.defaultPermissions();
		grants.masks[0] ^= permissions.parseIntoGrantMask(["playback"]);
		await storage.saveRoom(new Room({ name: "example", grants: grants }));

		let room = await storage.getRoomByName("example");
		expect(room?.grants).toEqual(grants);

		grants.masks[0] ^= permissions.parseIntoGrantMask(["manage-queue"]);
		await storage.updateRoom({ name: "example", grants });

		room = await storage.getRoomByName("example");
		expect(room?.grants).toEqual(grants);
	});

	it("should load permissions as an instance of Grants", async () => {
		await storage.saveRoom(new Room({ name: "example", grants: new permissions.Grants() }));

		const room = await storage.getRoomByName("example");
		expect(room?.grants).toBeInstanceOf(permissions.Grants);
		expect(room?.grants).toEqual(new permissions.Grants());
	});

	it("should save and load userRoles correctly", async () => {
		let userRoles = new Map([
			[2, new Set([1, 2, 3])],
			[3, new Set([4])],
			[4, new Set([8, 9])],
		]);
		await storage.saveRoom(new Room({ name: "example", userRoles }));

		await new Promise(resolve => setTimeout(resolve, 200));

		let room = await storage.getRoomByName("example");
		expect(room?.userRoles).toEqual(userRoles);

		userRoles = new Map([
			[2, new Set([1, 3])],
			[3, new Set([4, 7])],
			[4, new Set([8])],
		]);
		await storage.updateRoom({ name: "example", userRoles });

		await new Promise(resolve => setTimeout(resolve, 200));

		room = await storage.getRoomByName("example");
		expect(room?.userRoles).toEqual(userRoles);
	});
});

describe("Storage: CachedVideos Spec", () => {
	afterEach(async () => {
		// This is isolation safe because this is the only file to use the CachedVideo table
		await CachedVideo.destroy({ where: {} });
	});

	it("should create or update cached video without failing", async () => {
		const video: Video = {
			service: "youtube",
			id: "-29I-VbvPLQ",
			title: "tmp181mfK",
			description: "tmp181mfK",
			thumbnail: "https://i.ytimg.com/vi/-29I-VbvPLQ/mqdefault.jpg",
			length: 10,
		};
		expect(await storage.updateVideoInfo(video)).toBe(true);
	});

	it("should fail validation, no null allowed for service", async () => {
		const video = {
			service: null,
			id: "-29I-VbvPLQ",
			title: "tmp181mfK",
			description: "tmp181mfK",
			thumbnail: "https://i.ytimg.com/vi/-29I-VbvPLQ/mqdefault.jpg",
			length: 10,
		};
		expect(await storage.updateVideoInfo(video as unknown as Video, false)).toBe(false);
	});

	it("should fail validation, no null allowed for serviceId", async () => {
		const video = {
			service: "youtube",
			id: null,
			title: "tmp181mfK",
			description: "tmp181mfK",
			thumbnail: "https://i.ytimg.com/vi/-29I-VbvPLQ/mqdefault.jpg",
			length: 10,
		};
		expect(await storage.updateVideoInfo(video as unknown as Video, false)).toBe(false);
	});

	it("should return the attributes that a video object should have", () => {
		let attributes = storage.getVideoInfoFields();
		expect(attributes.length).toBeGreaterThan(0);
		expect(attributes).not.toContain("id");
		expect(attributes).not.toContain("service");
		expect(attributes).not.toContain("serviceId");
		expect(attributes).not.toContain("createdAt");
		expect(attributes).not.toContain("updatedAt");

		attributes = storage.getVideoInfoFields("youtube");
		expect(attributes).not.toContain("mime");
		attributes = storage.getVideoInfoFields("googledrive");
		expect(attributes).not.toContain("description");
	});

	it("should create or update multiple videos without failing", async () => {
		const videos: Video[] = [
			{
				service: "direct",
				id: "abc123",
				title: "test video 1",
			},
			{
				service: "direct",
				id: "abc456",
				title: "test video 2",
			},
			{
				service: "direct",
				id: "abc789",
				title: "test video 3",
			},
			{
				service: "direct",
				id: "def123",
				title: "test video 4",
			},
			{
				service: "direct",
				id: "def456",
				title: "test video 5",
			},
		];
		expect(await storage.updateManyVideoInfo(videos)).toBe(true);
	});

	it("should get multiple videos without failing", async () => {
		const videos: Video[] = [
			{
				service: "direct",
				id: "abc123",
				title: "test video 1",
			},
			{
				service: "direct",
				id: "abc456",
				title: "test video 2",
			},
			{
				service: "direct",
				id: "abc789",
				title: "test video 3",
			},
			{
				service: "direct",
				id: "def123",
				title: "test video 4",
			},
			{
				service: "direct",
				id: "def456",
				title: "test video 5",
			},
		];
		await CachedVideo.bulkCreate(
			_.cloneDeep(videos).map(video => {
				const videoStorable: Omit<Video, "id"> & { serviceId: string } = {
					serviceId: video.id,
					..._.omit(video, "id"),
				};
				return videoStorable;
			}),
		);
		expect(await storage.getManyVideoInfo(videos)).toEqual(videos);
	});

	it("should return the same number of videos as requested even when some are not in the database", async () => {
		const videos: Video[] = [
			{
				service: "direct",
				id: "abc123",
				title: "test video 1",
			},
			{
				service: "direct",
				id: "abc456",
				title: "test video 2",
			},
			{
				service: "direct",
				id: "abc789",
				title: "test video 3",
			},
			{
				service: "direct",
				id: "def123",
			},
			{
				service: "direct",
				id: "def456",
			},
		];
		await CachedVideo.bulkCreate(
			_.cloneDeep(videos)
				.splice(0, 3)
				.map(video => {
					const videoStorable: Omit<Video, "id"> & { serviceId: string } = {
						serviceId: video.id,
						..._.omit(video, "id"),
					};
					return videoStorable;
				}),
		);
		expect(await storage.getManyVideoInfo(videos)).toEqual(videos);
	});
});

describe("Storage: CachedVideos: bulk inserts/updates", () => {
	beforeEach(async () => {
		// This is isolation safe because this is the only file to use the CachedVideo table
		await CachedVideo.destroy({ where: {} });
	});

	afterEach(async () => {
		// This is isolation safe because this is the only file to use the CachedVideo table
		await CachedVideo.destroy({ where: {} });
	});

	it("should create 2 entries and update 3 entries", async () => {
		// setup
		const existingVideos = [
			{
				service: "direct",
				serviceId: "abc123",
				title: "existing video 1",
			},
			{
				service: "direct",
				serviceId: "abc456",
				title: "existing video 2",
			},
			{
				service: "direct",
				serviceId: "abc789",
				title: "existing video 3",
			},
		] as const;
		for (const video of existingVideos) {
			await CachedVideo.create(video);
		}

		// test
		const videos: Video[] = [
			{
				service: "direct",
				id: "abc123",
				title: "test video 1",
			},
			{
				service: "direct",
				id: "abc456",
				title: "test video 2",
			},
			{
				service: "direct",
				id: "abc789",
				title: "test video 3",
			},
			{
				service: "direct",
				id: "def123",
				title: "test video 4",
			},
			{
				service: "direct",
				id: "def456",
				title: "test video 5",
			},
		];
		await storage.updateManyVideoInfo(videos);

		expect(await storage.getVideoInfo("direct", "abc123")).toEqual(videos[0]);
		expect(await storage.getVideoInfo("direct", "abc456")).toEqual(videos[1]);
		expect(await storage.getVideoInfo("direct", "abc789")).toEqual(videos[2]);
		expect(await storage.getVideoInfo("direct", "def123")).toEqual(videos[3]);
		expect(await storage.getVideoInfo("direct", "def456")).toEqual(videos[4]);
	});

	it("fails closed when the room password hash lookup errors", async () => {
		const spy = vi.spyOn(DbRoom, "findOne").mockRejectedValue(new Error("database is down"));
		await expect(storage.getRoomPasswordHash("example")).rejects.toThrow("database is down");
		spy.mockRestore();
	});
});
