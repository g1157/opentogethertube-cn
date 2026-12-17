import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import roommanager, { redisStateToState } from "../../roommanager.js";
import { Room as DbRoom, loadModels } from "../../models/index.js";
import { Room, RoomUser, type RoomStateFromRedis } from "../../room.js";
import { QueueMode, Role, Visibility } from "ott-common/models/types.js";
import dayjs from "dayjs";
import { RoomNotFoundException } from "../../exceptions.js";
import storage from "../../storage.js";
import { VideoQueue } from "../../../server/videoqueue.js";
import { buildClients, redisClient } from "../../redisclient.js";
import { UnloadReason } from "../../generated.js";

describe("Room manager", () => {
	beforeAll(async () => {
		loadModels();
		await buildClients();
	});

	afterEach(async () => {
		for (const room of [...roommanager.rooms]) {
			await roommanager.unloadRoom(room.name, UnloadReason.Admin);
		}
		roommanager.clearRooms();
	});

	it("routes only managed room messages and commands through the registry in order", async () => {
		const name = "managed-output";
		await roommanager.createRoom({ name, isTemporary: true });
		const managed = (await roommanager.getRoom(name)).unwrap();
		const detached = new Room({ name, isTemporary: true });
		const events: unknown[] = [];
		const offPublish = roommanager.on("publish", (room, msg) => events.push([room, msg]));
		const offCommand = roommanager.on("command", (room, cmd) => events.push([room, cmd]));
		try {
			const message = { action: "sync", isPlaying: false } as const;
			const command = { type: "kick", clientId: "guest" } as const;
			await detached.publish(message);
			await detached.command(command);
			expect(events).toEqual([]);
			await managed.publish(message);
			await managed.command(command);
			expect(events).toEqual([
				[name, message],
				[name, command],
			]);
		} finally {
			offPublish();
			offCommand();
			detached.cancelPendingPersistence();
		}
	});

	describe("creating a room", () => {
		it("should never save null to permissions or user role columns", { retry: 2 }, async () => {
			const roomName = "foo-76kdf943";
			await roommanager.createRoom({
				name: roomName,
				isTemporary: false,
				title: "asdf1234",
			});
			const room = await DbRoom.findOne({ where: { name: roomName } });
			expect(room).not.toBeNull();
			expect(room?.permissions).not.toBeNull();
			expect(room?.permissions).toBeInstanceOf(Array);
			// eslint-disable-next-line vitest/no-conditional-in-test
			if (Array.isArray(room?.permissions)) {
				const roles = room?.permissions.map(p => p[0]);
				expect(roles).not.toContain(Role.Administrator);
				expect(roles).not.toContain(Role.Owner);
			}
			expect(room?.["role-admin"]).toBeInstanceOf(Array);
			expect(room?.["role-mod"]).toBeInstanceOf(Array);
			expect(room?.["role-trusted"]).toBeInstanceOf(Array);
			await roommanager.unloadRoom(roomName, UnloadReason.Admin);
			await room?.destroy();
		});

		it("should be able to load saved settings from database", { retry: 2 }, async () => {
			const roomName = "foo-a3b5e323";
			await roommanager.createRoom({
				name: roomName,
				isTemporary: false,
				title: "asdf1234",
				description: "0987asdf",
				visibility: Visibility.Unlisted,
				queueMode: QueueMode.Vote,
			});
			const room = await DbRoom.findOne({ where: { name: roomName } });
			expect(room).not.toBeNull();
			expect(room).toMatchObject({
				name: roomName,
				title: "asdf1234",
				description: "0987asdf",
				visibility: Visibility.Unlisted,
				queueMode: QueueMode.Vote,
			});
			await roommanager.unloadRoom(roomName, UnloadReason.Admin);
			await room?.destroy();
		});
	});

	describe("loading from redis", () => {
		it("should save and load all needed props from redis", async () => {
			await roommanager.createRoom({ name: "test", isTemporary: true });
			const room = (await roommanager.getRoom("test")).unwrap();
			room.userRoles.get(Role.TrustedUser)?.add(8).add(10).add(12);
			room.userRoles.get(Role.Moderator)?.add(87).add(23);
			room.userRoles.get(Role.Administrator)?.add(9);
			room.grants.setRoleGrants(Role.UnregisteredUser, 1234);
			room.currentSource = { service: "direct", id: "video" };
			room.queue = new VideoQueue([
				{ service: "direct", id: "video2" },
				{ service: "direct", id: "video3" },
				{ service: "direct", id: "video4" },
			]);
			room.isPlaying = true;
			room._playbackStart = dayjs().subtract(10, "second");
			room.playbackPosition = 10;

			const text = room.serializeState();
			const options = JSON.parse(text) as RoomStateFromRedis;
			const loadedRoom = new Room(redisStateToState(options));
			// HACK: room constructor sets the on dirty callback, so we manually remove it here
			loadedRoom.queue.onDirty(undefined);

			expect(loadedRoom.name).toEqual(room.name);
			expect(loadedRoom.owner).toEqual(room.owner);
			expect(loadedRoom.hasOwner).toEqual(room.hasOwner);
			expect(loadedRoom.userRoles).toEqual(room.userRoles);
			expect(loadedRoom.grants).toEqual(room.grants);
			expect(loadedRoom.currentSource).toEqual(room.currentSource);
			expect(loadedRoom.queue).toEqual(room.queue);
			expect(loadedRoom.isPlaying).toEqual(room.isPlaying);
			// The snapshot must carry where the room actually is, not `playbackPosition`, which
			// is only re-anchored on pause/seek: storing the stale field made an OOM-killed
			// room restore minutes behind.
			expect(loadedRoom.playbackPosition).toBeCloseTo(20, 1);
			expect(loadedRoom.playbackPosition).toBeCloseTo(room.realPlaybackPosition, 1);
			expect(loadedRoom._playbackStart).not.toBeNull();
			// The snapshot describes a single instant, so reconstructing it must not add the ten
			// seconds that had already elapsed when it was taken.
			expect(loadedRoom.realPlaybackPosition).toBeCloseTo(20, 0);
		});

		it("stores a playing room's position and anchor for the same instant", () => {
			const room = new Room({ name: "test-snapshot-anchor", isTemporary: true });
			room.currentSource = { service: "direct", id: "video" };
			room.isPlaying = true;
			room.playbackPosition = 0;
			// The room has been playing for ten minutes from the start of the video.
			room._playbackStart = dayjs().subtract(600, "second");

			const loadedRoom = new Room(
				redisStateToState(JSON.parse(room.serializeState()) as RoomStateFromRedis),
			);
			loadedRoom.queue.onDirty(undefined);

			// Restoring immediately must not add those ten minutes a second time (which used to
			// put the room at 1200s).
			expect(loadedRoom.playbackPosition).toBeCloseTo(600, 0);
			expect(loadedRoom.realPlaybackPosition).toBeCloseTo(600, 0);
		});

		it("does not count process downtime as watched when restoring a temporary room", async () => {
			const roomName = "test-restore-downtime";
			await roommanager.createRoom({ name: roomName, isTemporary: true });
			const room = (await roommanager.getRoom(roomName)).unwrap();
			room.currentSource = { service: "direct", id: "video" };
			room.playbackPosition = 600;
			room.isPlaying = true;
			room._playbackStart = dayjs();
			await room.saveStateToRedisDebounced.flush();

			await roommanager.unloadRoom(roomName, UnloadReason.Admin, { preserveRedis: true });

			// Simulate ten minutes of process downtime: the snapshot still holds its own save
			// time as the anchor, so a naive restore adds the downtime to the position.
			const saved = JSON.parse(
				(await redisClient.get(`room:${roomName}`)) as string,
			) as RoomStateFromRedis;
			(saved as unknown as { _playbackStart: string })._playbackStart = dayjs()
				.subtract(600, "second")
				.toISOString();
			await redisClient.set(`room:${roomName}`, JSON.stringify(saved));

			const restored = (await roommanager.getRoom(roomName)).unwrap();
			expect(restored.isPlaying).toBe(true);
			expect(restored.playbackPosition).toBeCloseTo(600, 0);
			expect(restored.realPlaybackPosition).toBeCloseTo(600, 0);
		});

		it("should preserve saved links when an empty permanent room unloads before restoration", async () => {
			const roomName = "test-prevqueue-empty";
			try {
				await roommanager.createRoom({ name: roomName, isTemporary: false });
				const room = (await roommanager.getRoom(roomName)).unwrap();

				room.prevQueue = [{ service: "direct", id: "foo" }];
				room.queue = new VideoQueue([]);
				room.currentSource = null;

				await room.sync();

				let dbRoom = await DbRoom.findOne({ where: { name: roomName } });
				expect(dbRoom).not.toBeNull();
				expect(dbRoom?.prevQueue).toEqual([{ service: "direct", id: "foo" }]);

				// Leaving an empty room must not discard the saved queue awaiting restoration.
				await roommanager.unloadRoom(roomName, UnloadReason.Keepalive);

				dbRoom = await DbRoom.findOne({ where: { name: roomName } });
				expect(dbRoom).not.toBeNull();
				expect(dbRoom?.prevQueue).toEqual([{ service: "direct", id: "foo" }]);

				const loaded = (await roommanager.getRoom(roomName)).unwrap();
				expect(loaded.prevQueue).toBeNull();
				expect(loaded.queue.items.map(item => item.id)).toEqual(["foo"]);
			} finally {
				if (roommanager.rooms.some(room => room.name === roomName)) {
					await roommanager.unloadRoom(roomName, UnloadReason.Admin);
				}
				await DbRoom.destroy({ where: { name: roomName } });
			}
		});

		it("should preserve redis state when commanded to unload", async () => {
			const roomName = "test-commanded-unload-preserve-redis";
			await roommanager.createRoom({ name: roomName, isTemporary: true });
			const room = (await roommanager.getRoom(roomName)).unwrap();
			await room.queue.enqueue({ service: "direct", id: "video" });
			await room.sync();
			await room.saveStateToRedisDebounced.flush();

			expect(await redisClient.exists(`room:${roomName}`)).toEqual(1);

			await roommanager.unloadRoom(roomName, UnloadReason.Commanded);

			expect(await redisClient.exists(`room:${roomName}`)).toEqual(1);

			const loaded = (await roommanager.getRoom(roomName)).unwrap();
			expect(loaded.queue.items).toEqual([{ service: "direct", id: "video" }]);
		});
	});

	it("should not load the room if it is not already loaded in memory", async () => {
		const getRoomByNameSpy = vi.spyOn(storage, "getRoomByName").mockResolvedValue(null);
		const result = await roommanager.getRoom("test", {
			mustAlreadyBeLoaded: true,
		});
		expect(result.ok).toEqual(false);
		expect(result.value).toBeInstanceOf(RoomNotFoundException);
		expect(getRoomByNameSpy).not.toHaveBeenCalled();
		await roommanager.createRoom({ name: "test", isTemporary: true });
		const result2 = await roommanager.getRoom("test", {
			mustAlreadyBeLoaded: true,
		});
		expect(result2.ok).toEqual(true);
		expect(getRoomByNameSpy).not.toHaveBeenCalled();
		getRoomByNameSpy.mockRestore();
	});

	it("deletes subtitle uploads when a temporary room unloads", async () => {
		const roomName = "test-temp-subtitle-unload";
		await roommanager.createRoom({ name: roomName, isTemporary: true });
		await storage.addSubtitleUpload(roomName, "vtt", "WEBVTT\n");

		await roommanager.unloadRoom(roomName, UnloadReason.Admin);

		expect(await storage.countSubtitleUploads(roomName)).toBe(0);
	});

	it("keeps subtitle uploads when a permanent room unloads", async () => {
		const roomName = "test-permanent-subtitle-unload";
		try {
			await roommanager.createRoom({ name: roomName, isTemporary: false });
			await storage.addSubtitleUpload(roomName, "vtt", "WEBVTT\n");

			await roommanager.unloadRoom(roomName, UnloadReason.Admin);

			expect(await storage.countSubtitleUploads(roomName)).toBe(1);
		} finally {
			await storage.deleteSubtitleUploadsForRoom(roomName);
			await DbRoom.destroy({ where: { name: roomName } });
		}
	});

	it("refuses keepalive unload when viewers are still present in the room", async () => {
		const roomName = "test-active-keepalive-guard";
		await roommanager.createRoom({ name: roomName, isTemporary: true });
		const room = (await roommanager.getRoom(roomName)).unwrap();
		await room.saveStateToRedisDebounced.flush();
		room.realusers.push(new RoomUser("active-viewer", "viewer-token"));
		room._keepAlivePing = dayjs().subtract(1, "day");
		expect(room.isStale).toBe(true);

		await roommanager.unloadRoom(room, UnloadReason.Keepalive);

		expect(roommanager.rooms).toContain(room);
		expect(room.isStale).toBe(false);
		expect(await redisClient.exists(`room:${roomName}`)).toBe(1);
	});
});
