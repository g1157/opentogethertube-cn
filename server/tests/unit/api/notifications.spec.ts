import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import { conf } from "../../../ott-config.js";
import storage from "../../../storage.js";
import * as rateLimit from "../../../rate-limit.js";
import { PushSubscription as DbPushSubscription } from "../../../models/index.js";
import type { User } from "../../../models/user.js";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const KEYS = { p256dh: "p256dh-key", auth: "auth-secret" };

describe("Notifications API", () => {
	let app;
	let user: User;
	let otherUser: User;
	let sessionSpy;

	beforeAll(async () => {
		app = (await main()).app;
		user = await usermanager.registerUser({
			email: null,
			username: "push user",
			password: "test1234",
		});
		otherUser = await usermanager.registerUser({
			email: null,
			username: "push other",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
	});

	beforeEach(async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		await DbPushSubscription.destroy({ where: { userId: [user.id, otherUser.id] } });
	});

	afterEach(() => {
		conf.set("push.enabled", false);
		conf.set("push.vapid_public_key", "");
		conf.set("push.vapid_private_key", "");
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbPushSubscription.destroy({ where: { userId: [user.id, otherUser.id] } });
		await user.destroy();
		await otherUser.destroy();
	});

	it("reports push as disabled until VAPID keys are configured", async () => {
		const resp = await request(app)
			.get("/api/notifications/config")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(resp.body).toEqual({
			success: true,
			enabled: false,
			publicKey: null,
			leadMinutes: 10,
		});
	});

	it("exposes the public key only when push is fully configured", async () => {
		conf.set("push.enabled", true);
		conf.set("push.vapid_public_key", "public-key");
		const withoutPrivate = await request(app)
			.get("/api/notifications/config")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(withoutPrivate.body.enabled).toBe(false);
		expect(withoutPrivate.body.publicKey).toBeNull();

		conf.set("push.vapid_private_key", "private-key");
		const configured = await request(app)
			.get("/api/notifications/config")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(configured.body).toMatchObject({
			enabled: true,
			publicKey: "public-key",
			leadMinutes: 10,
		});
	});

	it("requires login to change subscriptions", async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
		await request(app)
			.post("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT, keys: KEYS })
			.expect(401);
		await request(app)
			.delete("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT })
			.expect(401);
	});

	it("stores, rebinds, and removes a browser subscription", async () => {
		await request(app)
			.post("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT, keys: KEYS })
			.expect(200, { success: true });

		const stored = await storage.listPushSubscriptionsForUsers([user.id]);
		expect(stored).toHaveLength(1);
		expect(stored[0]).toMatchObject({
			endpoint: ENDPOINT,
			p256dh: KEYS.p256dh,
			auth: KEYS.auth,
		});

		// Signing in with another account on the same browser takes over the endpoint.
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: otherUser.id });
		await request(app)
			.post("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT, keys: { p256dh: "new-key", auth: "new-auth" } })
			.expect(200);
		expect(await storage.listPushSubscriptionsForUsers([user.id])).toHaveLength(0);
		const rebound = await storage.listPushSubscriptionsForUsers([otherUser.id]);
		expect(rebound).toHaveLength(1);
		expect(rebound[0].p256dh).toBe("new-key");

		// A different account cannot delete someone else's binding.
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		await request(app)
			.delete("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT })
			.expect(200);
		expect(await storage.listPushSubscriptionsForUsers([otherUser.id])).toHaveLength(1);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: otherUser.id });
		await request(app)
			.delete("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint: ENDPOINT })
			.expect(200);
		expect(await storage.listPushSubscriptionsForUsers([otherUser.id])).toHaveLength(0);
	});

	it("caps accounts at ten push subscriptions without blocking updates or takeover checks", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		const auth = (req: request.Test) => req.set("Authorization", "Bearer token");
		const endpoints = Array.from(
			{ length: 11 },
			(_, index) => `https://fcm.googleapis.com/fcm/send/limit-${index}`,
		);
		try {
			for (const endpoint of endpoints.slice(0, 10)) {
				await auth(request(app).post("/api/notifications/subscriptions"))
					.send({ endpoint, keys: KEYS })
					.expect(200);
			}
			expect(await storage.countPushSubscriptionsForUser(user.id)).toBe(10);

			const rejected = await auth(request(app).post("/api/notifications/subscriptions")).send(
				{ endpoint: endpoints[10], keys: KEYS },
			);
			expect(rejected.status).toBe(400);
			expect(rejected.body).toMatchObject({
				success: false,
				error: {
					name: "ValidationError",
					message: "Too many push subscriptions for this account",
				},
			});
			expect(await storage.countPushSubscriptionsForUser(user.id)).toBe(10);

			// Refreshing an endpoint already owned by the same account is still allowed.
			await auth(request(app).post("/api/notifications/subscriptions"))
				.send({ endpoint: endpoints[0], keys: { p256dh: "refreshed", auth: "refreshed" } })
				.expect(200);

			// Another account at its own limit cannot take over an existing endpoint.
			for (const endpoint of endpoints.slice(0, 10)) {
				await storage.savePushSubscription(otherUser.id, `${endpoint}-other`, "p", "a");
			}
			sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: otherUser.id });
			const takeover = await auth(request(app).post("/api/notifications/subscriptions")).send(
				{ endpoint: endpoints[0], keys: KEYS },
			);
			expect(takeover.status).toBe(400);
			expect(takeover.body.error.message).toBe(
				"Too many push subscriptions for this account",
			);
			const ownedByUser = await storage.listPushSubscriptionsForUsers([user.id]);
			expect(ownedByUser.some(item => item.endpoint === endpoints[0])).toBe(true);
		} finally {
			consume.mockRestore();
		}
	});

	it("charges low rate-limit points for config and subscription writes", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		try {
			await request(app)
				.get("/api/notifications/config")
				.set("Authorization", "Bearer token")
				.expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(2);

			consume.mockClear();
			await request(app)
				.post("/api/notifications/subscriptions")
				.set("Authorization", "Bearer token")
				.send({ endpoint: ENDPOINT, keys: KEYS })
				.expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(10);

			consume.mockClear();
			await request(app)
				.delete("/api/notifications/subscriptions")
				.set("Authorization", "Bearer token")
				.send({ endpoint: ENDPOINT })
				.expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(10);
		} finally {
			consume.mockRestore();
		}
	});

	it.each([
		"http://insecure.test/x",
		"https://localhost/fcm/send/abc123",
		"https://127.0.0.1/fcm/send/abc123",
		"https://[::1]/fcm/send/abc123",
		"https://evil.example.test/fcm/send/abc123",
		"https://fcm.googleapis.com.evil.test/fcm/send/abc123",
		"https://evilfcm.googleapis.com/fcm/send/abc123",
		"https://user:pass@fcm.googleapis.com/fcm/send/abc123",
		"https://fcm.googleapis.com:8443/fcm/send/abc123",
	])("rejects unsafe push endpoint %s", async endpoint => {
		const resp = await request(app)
			.post("/api/notifications/subscriptions")
			.set("Authorization", "Bearer token")
			.send({ endpoint, keys: KEYS });
		expect(resp.status).toBe(400);
		expect(resp.body.success).toBe(false);
		expect(await storage.listPushSubscriptionsForUsers([user.id])).toHaveLength(0);
	});

	it("rejects malformed subscriptions", async () => {
		const responses = await Promise.all([
			request(app)
				.post("/api/notifications/subscriptions")
				.set("Authorization", "Bearer token")
				.send({ endpoint: ENDPOINT, keys: { p256dh: "", auth: "x" } }),
			request(app)
				.post("/api/notifications/subscriptions")
				.set("Authorization", "Bearer token")
				.send({}),
		]);
		for (const resp of responses) {
			expect(resp.status).toBe(400);
			expect(resp.body.success).toBe(false);
		}
	});
});
