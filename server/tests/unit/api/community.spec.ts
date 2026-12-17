import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Op } from "sequelize";
import request from "supertest";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import storage from "../../../storage.js";
import * as rateLimit from "../../../rate-limit.js";
import { conf } from "../../../ott-config.js";
import {
	Report as DbReport,
	RoomVisit as DbRoomVisit,
	UserBlock as DbUserBlock,
} from "../../../models/index.js";
import type { User } from "../../../models/user.js";

describe("Community API: blocks, reports, co-watchers", () => {
	let app;
	let alice: User;
	let bob: User;
	let carol: User;
	let sessionSpy;

	beforeAll(async () => {
		app = (await main()).app;
		alice = await usermanager.registerUser({
			email: null,
			username: "community alice",
			password: "test1234",
		});
		bob = await usermanager.registerUser({
			email: null,
			username: "community bob",
			password: "test1234",
		});
		carol = await usermanager.registerUser({
			email: null,
			username: "community carol",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
	});

	const cleanupCommunityRows = async () => {
		const userIds = [alice.id, bob.id, carol.id];
		await DbUserBlock.destroy({
			where: {
				[Op.or]: [{ blockerId: userIds }, { blockedId: userIds }],
			},
		});
		await DbReport.destroy({ where: { reporterId: userIds } });
		await DbRoomVisit.destroy({ where: { userId: userIds } });
	};

	afterEach(async () => {
		conf.set("api_key", "");
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
		await cleanupCommunityRows();
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await cleanupCommunityRows();
		await alice.destroy();
		await bob.destroy();
		await carol.destroy();
	});

	const auth = (req: request.Test) => req.set("Authorization", "Bearer token");

	it("blocks and unblocks a user, hiding profiles in both directions", async () => {
		await auth(request(app).get("/api/user/profile/community%20bob")).expect(200);

		await auth(request(app).post("/api/user/blocks/community%20bob")).expect(200);
		const blocks = await auth(request(app).get("/api/user/blocks")).expect(200);
		expect(blocks.body.data).toEqual(["community bob"]);

		await auth(request(app).get("/api/user/profile/community%20bob")).expect(404);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: bob.id });
		await auth(request(app).get("/api/user/profile/community%20alice")).expect(404);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: alice.id });
		await auth(request(app).delete("/api/user/blocks/community%20bob")).expect(200);
		await auth(request(app).get("/api/user/profile/community%20bob")).expect(200);

		const selfBlock = await auth(
			request(app).post("/api/user/blocks/community%20alice"),
		).expect(400);
		expect(selfBlock.body.success).toBe(false);
		await auth(request(app).post("/api/user/blocks/no%20such%20user")).expect(404);
	});

	it("accepts reports and exposes them only to an admin apikey", async () => {
		await auth(request(app).post("/api/reports"))
			.send({
				targetType: "user",
				targetId: "community bob",
				reason: "harassment",
				details: "mean comments",
			})
			.expect(200);

		const invalid = await auth(request(app).post("/api/reports"))
			.send({ targetType: "user", targetId: "community bob", reason: "bogus" })
			.expect(400);
		expect(invalid.body.success).toBe(false);

		await auth(request(app).post("/api/reports"))
			.send({ targetType: "user", targetId: "missing user", reason: "spam" })
			.expect(404);

		await auth(request(app).get("/api/admin/reports")).expect(401);

		conf.set("api_key", "test-admin-key");
		const list = await auth(request(app).get("/api/admin/reports?status=open"))
			.set("apikey", "test-admin-key")
			.expect(200);
		expect(list.body.reports).toHaveLength(1);
		expect(list.body.reports[0]).toMatchObject({
			targetType: "user",
			targetId: "community bob",
			reason: "harassment",
			status: "open",
		});

		const id = list.body.reports[0].id;
		const updated = await auth(request(app).patch(`/api/admin/reports/${id}`))
			.set("apikey", "test-admin-key")
			.send({ status: "resolved" })
			.expect(200);
		expect(updated.body.report.status).toBe("resolved");
		expect(updated.body.report.resolvedAt).not.toBeNull();

		await auth(request(app).get("/api/admin/reports?status=open"))
			.set("apikey", "test-admin-key")
			.expect(200)
			.then(resp => expect(resp.body.reports).toHaveLength(0));
	});

	it("lists co-watchers with privacy and block filtering, and clears own history", async () => {
		await storage.recordRoomVisit(alice.id, "movie-room");
		await storage.recordRoomVisit(bob.id, "movie-room");
		await storage.recordRoomVisit(carol.id, "movie-room");
		await storage.recordRoomVisit(alice.id, "other-room");

		let resp = await auth(request(app).get("/api/user/co-watchers")).expect(200);
		expect(resp.body.data.map((item: { username: string }) => item.username).sort()).toEqual([
			"community bob",
			"community carol",
		]);

		carol.profileHidden = true;
		await carol.save();
		resp = await auth(request(app).get("/api/user/co-watchers")).expect(200);
		expect(resp.body.data.map((item: { username: string }) => item.username)).toEqual([
			"community bob",
		]);
		carol.profileHidden = false;
		await carol.save();

		await storage.blockUser(alice.id, bob.id);
		resp = await auth(request(app).get("/api/user/co-watchers")).expect(200);
		expect(resp.body.data.map((item: { username: string }) => item.username)).toEqual([
			"community carol",
		]);

		await auth(request(app).delete("/api/user/co-watchers")).expect(200);
		resp = await auth(request(app).get("/api/user/co-watchers")).expect(200);
		expect(resp.body.data).toEqual([]);
	});

	it("charges low rate-limit points for co-watcher reads", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		try {
			await auth(request(app).get("/api/user/co-watchers")).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(5);
		} finally {
			consume.mockRestore();
		}
	});
});
