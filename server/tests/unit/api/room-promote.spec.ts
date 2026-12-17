import crypto from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { AuthToken } from "ott-common/models/types.js";
import tokens from "../../../../server/auth/tokens.js";
import roommanager from "../../../../server/roommanager.js";
import { FeatureDisabledException, RoomNotFoundException } from "../../../../server/exceptions.js";
import { main } from "../../../app.js";
import { Room as RoomModel } from "../../../models/index.js";
import usermanager from "../../../usermanager.js";
import type { User } from "../../../models/user.js";
import { UnloadReason } from "../../../generated.js";
import { redisClient } from "../../../redisclient.js";
import { Room } from "../../../room.js";
import { VideoQueue } from "../../../videoqueue.js";
import type { AddNoteRequest } from "ott-common/models/messages.js";
import { Role } from "ott-common/models/types.js";

const JSON_CONTENT_TYPE_REGEX = /json/;

describe("POST /room/:name/promote", () => {
	let app: Express;
	let token: AuthToken;
	let owner: User;
	let other: User;
	let roomName: string;
	let sessionSpy: ReturnType<typeof vi.spyOn>;
	let validateSpy: ReturnType<typeof vi.spyOn>;

	beforeAll(async () => {
		// Drive playback ticks explicitly so the one-second interval cannot dequeue
		// the fixture mid-request on a slow runner.
		const start = vi.spyOn(roommanager, "start").mockResolvedValue(undefined);
		try {
			app = (await main()).app;
		} finally {
			start.mockRestore();
		}
		const auth = await request(app).get("/api/auth/grant");
		token = auth.body.token;
		owner = await usermanager.registerUser({
			email: "promote-owner@localhost",
			username: "promote-owner",
			password: "password1234",
		});
		other = await usermanager.registerUser({
			email: "promote-other@localhost",
			username: "promote-other",
			password: "password1234",
		});
		validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
	});

	afterAll(async () => {
		validateSpy.mockRestore();
		await other?.destroy();
		await owner?.destroy();
	});

	beforeEach(async () => {
		// The real thing: rooms created from the home page are named by uuidv4, which is 36
		// characters. A shorter name here once hid that the row validator rejected them.
		roomName = crypto.randomUUID();
		sessionSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			isLoggedIn: true,
			user_id: owner.id,
		});
	});

	afterEach(async () => {
		sessionSpy.mockRestore();
		try {
			await roommanager.unloadRoom(roomName, UnloadReason.Admin);
		} catch (e) {
			if (!(e instanceof RoomNotFoundException)) {
				throw e;
			}
		}
		await RoomModel.destroy({ where: { name: roomName } });
	});

	async function createTemporaryRoom(options: { owner?: User } = {}): Promise<Room> {
		await roommanager.createRoom({
			name: roomName,
			isTemporary: true,
			owner: options.owner,
		});
		return (await roommanager.getRoom(roomName)).unwrap();
	}

	function promote() {
		return request(app)
			.post(`/api/room/${roomName}/promote`)
			.auth(token, { type: "bearer" })
			.expect("Content-Type", JSON_CONTENT_TYPE_REGEX);
	}

	it("keeps the room under the same name and writes the queue checkpoint", async () => {
		const room = await createTemporaryRoom({ owner });
		room.queue = new VideoQueue([{ service: "direct", id: "episode.mp4", length: 1400 }]);

		const resp = await promote().expect(200);
		expect(resp.body).toMatchObject({ success: true, room: roomName });

		// The invite link everybody already has must keep working, so the name cannot change.
		expect(room.name).toBe(roomName);
		expect(room.isTemporary).toBe(false);

		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row).toBeTruthy();
		expect(row?.ownerId).toBe(owner.id);
		// A saved room that remembers nothing is worse than an unsaved one.
		expect(row?.prevQueue).toHaveLength(1);
		expect(row?.prevQueue?.[0]).toMatchObject({ service: "direct", id: "episode.mp4" });
	});

	it("comes back from storage as a permanent room that still has the queue", async () => {
		const room = await createTemporaryRoom({ owner });
		room.queue = new VideoQueue([{ service: "direct", id: "episode.mp4", length: 1400 }]);
		await promote().expect(200);

		// Everybody leaves: the room is dropped from memory and rebuilt from the database.
		await roommanager.unloadRoom(roomName, UnloadReason.Admin);
		const reloaded = (await roommanager.getRoom(roomName)).unwrap();

		expect(reloaded.isTemporary).toBe(false);
		// A restored queue is loaded back as the live queue, which is what "continue where we
		// stopped" actually needs; prevQueue is then cleared by the constructor.
		expect(reloaded.queue.items).toHaveLength(1);
		expect(reloaded.queue.items[0]).toMatchObject({ service: "direct", id: "episode.mp4" });
	});

	async function promoteAndRestart(tick: boolean) {
		const room = await createTemporaryRoom({ owner });
		room.queue = new VideoQueue([{ service: "direct", id: "episode.mp4", length: 1400 }]);
		if (tick) {
			await room.update();
		}
		// A room that has been running for a while has already checkpointed itself to Redis.
		room.title = "周五夜间影院";
		await room.sync();
		await room.saveStateToRedisDebounced.flush();

		await promote().expect(200);

		// A restart drops memory but keeps the Redis snapshot, and the snapshot outranks the
		// row. A promote that only reached Postgres would come back temporary here.
		const snapshot = JSON.parse(
			(await redisClient.get(`room:${roomName.toLowerCase()}`)) ?? "null",
		);
		expect(snapshot).toMatchObject({ isTemporary: false });
		expect(snapshot.prevQueue).toHaveLength(1);

		roommanager.clearRooms();
		const reloaded = (await roommanager.getRoom(roomName)).unwrap();

		expect(reloaded.isTemporary).toBe(false);
		return reloaded;
	}

	it("survives a restart instead of only a clean unload", async () => {
		const reloaded = await promoteAndRestart(false);
		expect(reloaded.queue.items).toHaveLength(1);
		expect(reloaded.queue.items[0]).toMatchObject({ service: "direct", id: "episode.mp4" });
	});

	it("restores the current source if the first playback tick already dequeued it", async () => {
		const reloaded = await promoteAndRestart(true);
		expect(reloaded.queue.items).toHaveLength(0);
		expect(reloaded.currentSource).toMatchObject({ service: "direct", id: "episode.mp4" });
	});

	it("starts persisting room changes after the promote", async () => {
		const room = await createTemporaryRoom({ owner });
		await promote().expect(200);

		// Before the promote this change never reached the database: persistentChanges()
		// returns an empty object for temporary rooms.
		room.title = "周五夜间影院";
		await room.sync();

		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row?.title).toBe("周五夜间影院");
	});

	it("lifts the notes gate that temporary rooms carry", async () => {
		const room = await createTemporaryRoom({ owner });
		const note = { text: "周五晚上继续看" } as AddNoteRequest;
		// A guest-shaped context: notes only need a client id to look the author up, and the
		// point here is which gate rejects the call, not who wrote the note.
		const context = {
			username: "promote-test",
			role: Role.UnregisteredUser,
			clientId: "promote-test-client",
		};

		await expect(room.addNote(note, context)).rejects.toBeInstanceOf(FeatureDisabledException);

		await promote().expect(200);

		// No longer blocked by the permanent-room rule; the remaining failure is only the
		// missing client identity this unit-level call never registered.
		const error = await room.addNote(note, context).catch((e: unknown) => e);
		expect(error).not.toBeInstanceOf(FeatureDisabledException);
	});

	it("is idempotent so a retried request cannot create a second row", async () => {
		await createTemporaryRoom({ owner });
		await promote().expect(200);
		const resp = await promote().expect(200);
		expect(resp.body).toMatchObject({ success: true, room: roomName });
		expect(await RoomModel.count({ where: { name: roomName } })).toBe(1);
	});

	it("claims a room that has no owner yet", async () => {
		const room = await createTemporaryRoom();
		expect(room.owner ?? null).toBeNull();

		await promote().expect(200);

		expect(room.owner?.id).toBe(owner.id);
		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row?.ownerId).toBe(owner.id);
	});

	it("refuses a viewer who is not the owner", async () => {
		await createTemporaryRoom({ owner });
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: other.id });

		const resp = await promote().expect(400);
		expect(resp.body.error.name).toBe("PermissionDeniedException");

		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row).toBeNull();
	});

	it("refuses an anonymous caller and asks for a login", async () => {
		await createTemporaryRoom({ owner });
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });

		const resp = await promote().expect(401);
		expect(resp.body.success).toBe(false);
		expect(await RoomModel.findOne({ where: { name: roomName } })).toBeNull();
	});
});
