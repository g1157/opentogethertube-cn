import crypto from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { AuthToken } from "ott-common/models/types.js";
import tokens from "../../../../server/auth/tokens.js";
import roommanager from "../../../../server/roommanager.js";
import { RoomNotFoundException } from "../../../../server/exceptions.js";
import { main } from "../../../app.js";
import { Room as RoomModel } from "../../../models/index.js";
import usermanager from "../../../usermanager.js";
import type { User } from "../../../models/user.js";
import { UnloadReason } from "../../../generated.js";
import { conf } from "../../../../server/ott-config.js";

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

describe("permanent room creation and claim", () => {
	let app: Express;
	let token: AuthToken;
	let creator: User;
	let claimer: User;
	let roomName: string;
	let sessionSpy: ReturnType<typeof vi.spyOn>;
	let validateSpy: ReturnType<typeof vi.spyOn>;

	beforeAll(async () => {
		const start = vi.spyOn(roommanager, "start").mockResolvedValue(undefined);
		try {
			app = (await main()).app;
		} finally {
			start.mockRestore();
		}
		const auth = await request(app).get("/api/auth/grant");
		token = auth.body.token;
		creator = await usermanager.registerUser({
			email: "claim-creator@localhost",
			username: "claim-creator",
			password: "password1234",
		});
		claimer = await usermanager.registerUser({
			email: "claim-claimer@localhost",
			username: "claim-claimer",
			password: "password1234",
		});
		validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
	});

	afterAll(async () => {
		validateSpy.mockRestore();
		await claimer?.destroy();
		await creator?.destroy();
	});

	beforeEach(() => {
		roomName = "claim" + crypto.randomBytes(8).toString("hex");
		sessionSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			isLoggedIn: false,
			username: "guest",
		});
	});

	afterEach(async () => {
		sessionSpy.mockRestore();
		conf.set("room.allow_anonymous_permanent_rooms", true);
		try {
			await roommanager.unloadRoom(roomName, UnloadReason.Admin);
		} catch (e) {
			if (!(e instanceof RoomNotFoundException)) {
				throw e;
			}
		}
		await RoomModel.destroy({ where: { name: roomName } });
	});

	it("rejects anonymous permanent room creation when disabled but still allows temporary rooms", async () => {
		conf.set("room.allow_anonymous_permanent_rooms", false);

		await request(app)
			.post("/api/room/create")
			.auth(token, { type: "bearer" })
			.send({ name: roomName, isTemporary: false })
			.expect(401);

		await request(app)
			.post("/api/room/create")
			.auth(token, { type: "bearer" })
			.send({ name: roomName, isTemporary: true })
			.expect(201);
	});

	it("returns a one-time claim secret for anonymous permanent rooms and stores only its hash", async () => {
		const resp = await request(app)
			.post("/api/room/create")
			.auth(token, { type: "bearer" })
			.send({ name: roomName, isTemporary: false })
			.expect(201);

		expect(resp.body.success).toBe(true);
		expect(typeof resp.body.claimSecret).toBe("string");
		const room = (await roommanager.getRoom(roomName)).unwrap();
		expect(room.owner).toBeNull();
		expect(room.claimSecretHash).toMatch(SHA256_HEX_RE);
		expect(room.claimSecretHash).not.toBe(resp.body.claimSecret);

		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row?.claimSecretHash).toBe(room.claimSecretHash);
		expect(JSON.stringify(resp.body)).not.toContain(room.claimSecretHash);
	});

	it("does not issue a claim secret when the logged-in creator is the owner", async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: creator.id });
		const resp = await request(app)
			.post("/api/room/create")
			.auth(token, { type: "bearer" })
			.send({ name: roomName, isTemporary: false })
			.expect(201);

		expect(resp.body.claimSecret).toBeUndefined();
		const room = (await roommanager.getRoom(roomName)).unwrap();
		expect(room.owner?.id).toBe(creator.id);
		expect(room.claimSecretHash).toBeNull();
		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row?.claimSecretHash).toBeNull();
	});

	it("requires the correct secret to claim, clears it after success, and survives a reload", async () => {
		const createResp = await request(app)
			.post("/api/room/create")
			.auth(token, { type: "bearer" })
			.send({ name: roomName, isTemporary: false })
			.expect(201);
		const claimSecret: string = createResp.body.claimSecret;

		// Reloading from the database proves the hash is durable, not just in memory.
		await roommanager.unloadRoom(roomName, UnloadReason.Admin);
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: claimer.id });

		await request(app)
			.patch(`/api/room/${roomName}`)
			.auth(token, { type: "bearer" })
			.send({ claim: true })
			.expect(403);
		await request(app)
			.patch(`/api/room/${roomName}`)
			.auth(token, { type: "bearer" })
			.send({ claim: true, claimSecret: "wrong-secret" })
			.expect(403);

		const stillUnowned = (await roommanager.getRoom(roomName)).unwrap();
		expect(stillUnowned.owner).toBeNull();
		expect(stillUnowned.claimSecretHash).toMatch(SHA256_HEX_RE);

		await request(app)
			.patch(`/api/room/${roomName}`)
			.auth(token, { type: "bearer" })
			.send({ claim: true, claimSecret })
			.expect(200);

		const claimed = (await roommanager.getRoom(roomName)).unwrap();
		expect(claimed.owner?.id).toBe(claimer.id);
		expect(claimed.claimSecretHash).toBeNull();
		const row = await RoomModel.findOne({ where: { name: roomName } });
		expect(row?.ownerId).toBe(claimer.id);
		expect(row?.claimSecretHash).toBeNull();

		await request(app)
			.patch(`/api/room/${roomName}`)
			.auth(token, { type: "bearer" })
			.send({ claim: true, claimSecret })
			.expect(400);
	});

	it("keeps legacy unowned rooms without a hash claimable by any logged-in user", async () => {
		await roommanager.createRoom({ name: roomName, isTemporary: false });
		const legacy = (await roommanager.getRoom(roomName)).unwrap();
		expect(legacy.claimSecretHash).toBeNull();

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: claimer.id });
		await request(app)
			.patch(`/api/room/${roomName}`)
			.auth(token, { type: "bearer" })
			.send({ claim: true })
			.expect(200);

		expect((await roommanager.getRoom(roomName)).unwrap().owner?.id).toBe(claimer.id);
	});
});
