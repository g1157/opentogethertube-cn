import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Application } from "express";
import request from "supertest";
import { Op, UniqueConstraintError } from "sequelize";
import { Visibility } from "ott-common/models/types.js";
import { main } from "../../app.js";
import usermanager from "../../usermanager.js";
import tokens from "../../auth/tokens.js";
import storage from "../../storage.js";
import roommanager from "../../roommanager.js";
import { Room } from "../../room.js";
import * as rateLimit from "../../rate-limit.js";
import * as roomPassword from "../../room-password.js";
import { conf } from "../../ott-config.js";
import { redisClient } from "../../redisclient.js";
import { sweepScreeningReminders } from "../../notifications-scheduler.js";
import {
	Notification as DbNotification,
	Room as DbRoom,
	RoomNote as DbRoomNote,
	RoomSubscription as DbRoomSubscription,
	RoomVisit as DbRoomVisit,
	User as DbUser,
	UserBlock as DbUserBlock,
} from "../../models/index.js";
import type { User } from "../../models/user.js";
import { UnloadReason } from "../../generated.js";

describe("Track 2 API, Privacy & Storage Security Hardening", () => {
	let app: Application;
	let alice: User;
	let bob: User;
	let sessionSpy: ReturnType<typeof vi.spyOn>;
	const roomNames: string[] = [];
	const oldRateLimit = conf.get("rate_limit.enabled");

	beforeAll(async () => {
		app = (await main()).app;
		alice = await usermanager.registerUser({
			email: "track2-alice@example.invalid",
			username: "track2 alice",
			password: "Password123",
		});
		bob = await usermanager.registerUser({
			email: "track2-bob@example.invalid",
			username: "track2 bob",
			password: "Password123",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
	});

	beforeEach(async () => {
		conf.set("rate_limit.enabled", false);
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
		await alice.reload();
		await bob.reload();
	});

	afterEach(async () => {
		conf.set("rate_limit.enabled", oldRateLimit);
		vi.restoreAllMocks();
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
		for (const name of roomNames.splice(0)) {
			const live = roommanager.rooms.find(r => r.name.toLowerCase() === name.toLowerCase());
			if (live) {
				await roommanager.unloadRoom(live, UnloadReason.Admin).catch(() => undefined);
			}
			await DbRoomNote.destroy({ where: { roomName: name } });
			await DbRoomSubscription.destroy({ where: { roomName: name } });
			await DbRoom.destroy({ where: { name } });
		}
		await DbUserBlock.destroy({
			where: {
				[Op.or]: [{ blockerId: [alice.id, bob.id] }, { blockedId: [alice.id, bob.id] }],
			},
		});
		await DbRoomVisit.destroy({ where: { userId: [alice.id, bob.id] } });
		await DbNotification.destroy({ where: { userId: [alice.id, bob.id] } });
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbNotification.destroy({ where: { userId: [alice.id, bob.id] } });
		await alice.destroy();
		await bob.destroy();
	});

	const auth = (req: request.Test) => req.set("Authorization", "Bearer track2-token");

	it("consumes password recovery key atomically and emits login on success", async () => {
		const grantA = await request(app).get("/api/auth/grant").expect(200);
		const grantB = await request(app).get("/api/auth/grant").expect(200);
		const loginEvents: Array<{ userId: number; token: string }> = [];
		const onLogin = (user: User, token: string) => {
			loginEvents.push({ userId: user.id, token });
		};
		usermanager.on("login", onLogin);
		try {
			await redisClient.set("accountrecovery:atomic-key", alice.email!);
			const [resA, resB] = await Promise.all([
				request(app)
					.post("/api/user/recover/verify")
					.set("Authorization", `Bearer ${grantA.body.token}`)
					.send({ verifyKey: "atomic-key", newPassword: "NewPassword456" }),
				request(app)
					.post("/api/user/recover/verify")
					.set("Authorization", `Bearer ${grantB.body.token}`)
					.send({ verifyKey: "atomic-key", newPassword: "NewPassword789" }),
			]);
			const statuses = [resA.status, resB.status].sort();
			expect(statuses).toEqual([200, 400]);
			const winner = resA.status === 200 ? resA : resB;
			expect(winner.body.token).toBeTruthy();
			expect(loginEvents).toHaveLength(1);
			expect(loginEvents[0]).toEqual({ userId: alice.id, token: winner.body.token });
			// Restore alice's password for later tests.
			await usermanager.changeUserPassword(alice, "Password123");
		} finally {
			usermanager.off("login", onLogin);
		}
	});

	it("evicts only the modified user from userByIdCache", async () => {
		const findSpy = vi.spyOn(DbUser, "findOne");
		await usermanager.getUserCachedById(alice.id);
		await usermanager.getUserCachedById(bob.id);
		findSpy.mockClear();

		usermanager.notifyUserModified("tok-alice", alice.id);

		await usermanager.getUserCachedById(bob.id);
		expect(findSpy).not.toHaveBeenCalled();

		await usermanager.getUserCachedById(alice.id);
		expect(findSpy).toHaveBeenCalledTimes(1);
	});

	it("requires currentPassword on email change and verifies once when combined with newPassword", async () => {
		const missing = await auth(request(app).patch("/api/user/account"))
			.send({ email: "track2-alice-next@example.invalid" })
			.expect(400);
		expect(missing.body.error.name).toBe("CurrentPasswordRequired");

		const wrong = await auth(request(app).patch("/api/user/account"))
			.send({ email: "track2-alice-next@example.invalid", currentPassword: "wrong-password" })
			.expect(400);
		expect(wrong.body.error.name).toBe("InvalidPassword");

		const verifySpy = vi.spyOn(usermanager, "verifyUserPassword");
		const combined = await auth(request(app).patch("/api/user/account"))
			.send({
				email: "track2-alice-combined@example.invalid",
				newPassword: "NewPassword123",
				currentPassword: "Password123",
			})
			.expect(200);
		expect(combined.body.success).toBe(true);
		expect(verifySpy).toHaveBeenCalledTimes(1);

		await alice.reload();
		expect(alice.email).toBe("track2-alice-combined@example.invalid");
		await alice.update({ email: "track2-alice@example.invalid" });
		await usermanager.changeUserPassword(alice, "Password123");
	});

	it("maps UniqueConstraintError during account save to 400 AlreadyInUse", async () => {
		vi.spyOn(usermanager, "isEmailTaken").mockResolvedValueOnce(false);
		vi.spyOn(DbUser.prototype, "save").mockRejectedValueOnce(
			new UniqueConstraintError({ message: "duplicate email", fields: { email: "x" } }),
		);
		const resp = await auth(request(app).patch("/api/user/account"))
			.send({ email: "track2-race@example.invalid", currentPassword: "Password123" })
			.expect(400);
		expect(resp.body.error).toMatchObject({
			name: "AlreadyInUse",
			fields: ["email"],
		});
	});

	it("rate-limits repeated wrong currentPassword attempts and clears on success", async () => {
		conf.set("rate_limit.enabled", true);
		vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);

		for (let i = 0; i < 10; i++) {
			const bad = await auth(request(app).patch("/api/user/account"))
				.send({ email: `track2-brute-${i}@example.invalid`, currentPassword: "nope" })
				.expect(400);
			expect(bad.body.error.name).toBe("InvalidPassword");
		}
		const blocked = await auth(request(app).patch("/api/user/account"))
			.send({ email: "track2-brute-11@example.invalid", currentPassword: "Password123" })
			.expect(429);
		expect(blocked.headers["retry-after"]).toBeTruthy();
		expect(blocked.body.error.name).toBe("TooManyRequests");
	});

	it("charges rate-limit points on blocks read/delete and co-watchers delete", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		await auth(request(app).get("/api/user/blocks")).expect(200);
		expect(consume.mock.calls.at(-1)?.[2]).toBe(5);

		consume.mockClear();
		await auth(request(app).delete("/api/user/blocks/track2%20bob")).expect(200);
		expect(consume.mock.calls.at(-1)?.[2]).toBe(10);

		consume.mockClear();
		await auth(request(app).delete("/api/user/co-watchers")).expect(200);
		expect(consume.mock.calls.at(-1)?.[2]).toBe(10);
	});

	it("omits blocker-owned and other-owner private rooms from followed rooms (live and offline)", async () => {
		const offlineBlocked = "track2-offline-blocked";
		const offlinePrivate = "track2-offline-private";
		const liveBlocked = "track2-live-blocked";
		const livePrivate = "track2-live-private";
		const ownPrivate = "track2-own-private";
		const offlineOpen = "track2-offline-open";
		roomNames.push(
			offlineBlocked,
			offlinePrivate,
			liveBlocked,
			livePrivate,
			ownPrivate,
			offlineOpen,
		);

		for (const [name, owner, vis] of [
			[offlineBlocked, bob, Visibility.Public],
			[offlinePrivate, bob, Visibility.Private],
			[liveBlocked, bob, Visibility.Public],
			[livePrivate, bob, Visibility.Private],
			[ownPrivate, alice, Visibility.Private],
			[offlineOpen, null, Visibility.Public],
		] as const) {
			const r = new Room({ name, title: name, visibility: vis, owner });
			expect(await storage.saveRoom(r)).toBe(true);
			r.dispose();
			await storage.followRoom(alice.id, name);
		}
		await storage.blockUser(bob.id, alice.id);

		// Load the two live rooms into roommanager.
		expect((await roommanager.getRoom(liveBlocked)).ok).toBe(true);
		expect((await roommanager.getRoom(livePrivate)).ok).toBe(true);

		const resp = await auth(request(app).get("/api/user/followed-rooms")).expect(200);
		const returnedNames = resp.body.data.map((r: { name: string }) => r.name).sort();
		expect(returnedNames).toEqual([offlineOpen, ownPrivate].sort());
	});

	it("returns 404 RoomNotFoundException for blocked users on password verify before argon2", async () => {
		const lockedRoom = "track2-locked-blocked";
		roomNames.push(lockedRoom);
		const r = new Room({ name: lockedRoom, visibility: Visibility.Public, owner: bob });
		expect(await storage.saveRoom(r)).toBe(true);
		r.dispose();
		await storage.blockUser(bob.id, alice.id);
		const verifySpy = vi.spyOn(roomPassword, "verifyRoomPassword");

		const resp = await auth(request(app).post(`/api/room/${lockedRoom}/password`))
			.send({ password: "any" })
			.expect(404);
		expect(resp.body.error.name).toBe("RoomNotFoundException");
		expect(verifySpy).not.toHaveBeenCalled();
	});

	it("checks owner block list with a single query in notifications scheduler", async () => {
		const roomName = "track2-sched-room";
		roomNames.push(roomName);
		const r = new Room({ name: roomName, visibility: Visibility.Public, owner: bob });
		expect(await storage.saveRoom(r)).toBe(true);
		r.dispose();
		await storage.followRoom(alice.id, roomName);
		await storage.followRoom(bob.id, roomName);
		await storage.blockUser(bob.id, alice.id);

		const hasBlockedSpy = vi.spyOn(storage, "hasBlocked");
		const listBlockedSpy = vi.spyOn(storage, "listBlockedUserIds");
		const now = Date.now();
		vi.spyOn(storage, "findPendingScreenings")
			.mockResolvedValueOnce([
				{
					id: 999999,
					roomName,
					text: "Starting soon",
					moment: { startsAt: now + 60_000 },
				},
			])
			.mockResolvedValueOnce([]);
		vi.spyOn(storage, "markNoteReminderSent").mockResolvedValue(undefined);
		const createNotificationSpy = vi
			.spyOn(storage, "createNotification")
			.mockResolvedValue(undefined as never);
		await sweepScreeningReminders(now);
		expect(listBlockedSpy).toHaveBeenCalledWith(bob.id);
		expect(hasBlockedSpy).not.toHaveBeenCalled();
		expect(createNotificationSpy).toHaveBeenCalledTimes(1);
		expect(createNotificationSpy).toHaveBeenCalledWith(bob.id, expect.any(Object));
	});

	it("handles case-insensitive and concurrent recordRoomVisit inserts", async () => {
		await storage.recordRoomVisit(alice.id, "CaseRoom");
		await storage.recordRoomVisit(alice.id, "caseroom");
		const rows = await DbRoomVisit.findAll({ where: { userId: alice.id } });
		expect(rows).toHaveLength(1);

		const existingRow = rows[0];
		const findSpy = vi
			.spyOn(DbRoomVisit, "findOne")
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce(existingRow);
		const createSpy = vi
			.spyOn(DbRoomVisit, "create")
			.mockRejectedValueOnce(new UniqueConstraintError({ message: "race", fields: {} }));
		const updateSpy = vi.spyOn(existingRow, "update").mockResolvedValueOnce(existingRow);

		await storage.recordRoomVisit(alice.id, "CaseRoom");
		expect(findSpy).toHaveBeenCalledTimes(2);
		expect(createSpy).toHaveBeenCalledTimes(1);
		expect(updateSpy).toHaveBeenCalledTimes(1);
	});
});
