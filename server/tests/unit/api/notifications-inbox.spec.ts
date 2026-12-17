import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import storage from "../../../storage.js";
import * as rateLimit from "../../../rate-limit.js";
import { Notification as DbNotification } from "../../../models/index.js";
import type { User } from "../../../models/user.js";

describe("Notification preferences and inbox API", () => {
	let app;
	let user: User;
	let otherUser: User;
	let sessionSpy;

	beforeAll(async () => {
		app = (await main()).app;
		user = await usermanager.registerUser({
			email: null,
			username: "inbox user",
			password: "test1234",
		});
		otherUser = await usermanager.registerUser({
			email: null,
			username: "inbox other",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
	});

	beforeEach(async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		await DbNotification.destroy({ where: { userId: [user.id, otherUser.id] } });
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbNotification.destroy({ where: { userId: [user.id, otherUser.id] } });
		await user.destroy();
		await otherUser.destroy();
	});

	const auth = (req: request.Test) => req.set("Authorization", "Bearer token");

	it("returns defaults and updates preferences partially", async () => {
		const initial = await auth(request(app).get("/api/notifications/preferences")).expect(200);
		expect(initial.body).toMatchObject({
			success: true,
			screeningReminders: true,
			roomActivity: true,
		});

		const updated = await auth(request(app).put("/api/notifications/preferences"))
			.send({ screeningReminders: false, locale: "en" })
			.expect(200);
		expect(updated.body).toMatchObject({
			success: true,
			screeningReminders: false,
			roomActivity: true,
			locale: "en",
		});

		const stored = await storage.getNotificationPreferences(user.id);
		expect(stored).toMatchObject({
			screeningReminders: false,
			roomActivity: true,
			locale: "en",
		});

		const invalid = await auth(request(app).put("/api/notifications/preferences"))
			.send({ screeningReminders: "yes" })
			.expect(400);
		expect(invalid.body.success).toBe(false);
	});

	it("lists notifications newest first with unread count and pagination", async () => {
		const first = await storage.createNotification(user.id, {
			type: "screening",
			title: "First",
			body: "one",
			url: "/room/a",
		});
		const second = await storage.createNotification(user.id, {
			type: "screening",
			title: "Second",
			body: "two",
			url: "/room/b",
		});
		await storage.createNotification(otherUser.id, {
			type: "screening",
			title: "Not mine",
			body: "other",
			url: "/room/c",
		});

		const list = await auth(request(app).get("/api/notifications")).expect(200);
		expect(list.body.unreadCount).toBe(2);
		expect(list.body.notifications.map((n: { id: number }) => n.id)).toEqual([
			second.id,
			first.id,
		]);
		expect(list.body.notifications[0]).toMatchObject({
			title: "Second",
			body: "two",
			url: "/room/b",
			readAt: null,
		});

		const page = await auth(
			request(app).get(`/api/notifications?before=${second.id}&limit=1`),
		).expect(200);
		expect(page.body.notifications.map((n: { id: number }) => n.id)).toEqual([first.id]);

		const badLimit = await auth(request(app).get("/api/notifications?limit=0")).expect(400);
		expect(badLimit.body.success).toBe(false);
	});

	it("marks selected or all notifications read without touching other users", async () => {
		const a = await storage.createNotification(user.id, {
			type: "screening",
			title: "A",
			body: "",
			url: "/room/a",
		});
		const b = await storage.createNotification(user.id, {
			type: "screening",
			title: "B",
			body: "",
			url: "/room/b",
		});
		const other = await storage.createNotification(otherUser.id, {
			type: "screening",
			title: "Other",
			body: "",
			url: "/room/c",
		});

		const marked = await auth(request(app).post("/api/notifications/read"))
			.send({ ids: [a.id] })
			.expect(200);
		expect(marked.body.updated).toBe(1);
		expect(
			(await storage.listNotifications(user.id)).find(n => n.id === a.id)?.readAt,
		).not.toBeNull();
		expect(
			(await storage.listNotifications(user.id)).find(n => n.id === b.id)?.readAt,
		).toBeNull();

		const markedAll = await auth(request(app).post("/api/notifications/read"))
			.send({ all: true })
			.expect(200);
		expect(markedAll.body.updated).toBe(1);
		expect(await storage.countUnreadNotifications(user.id)).toBe(0);
		expect(await storage.countUnreadNotifications(otherUser.id)).toBe(1);
		expect(other.id).toBeGreaterThan(0);

		const bad = await auth(request(app).post("/api/notifications/read"))
			.send({ ids: [] })
			.expect(400);
		expect(bad.body.success).toBe(false);
	});

	it("charges low rate-limit points for inbox reads and writes", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		try {
			await auth(request(app).get("/api/notifications")).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(1);

			consume.mockClear();
			await auth(request(app).get("/api/notifications/preferences")).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(2);

			consume.mockClear();
			await auth(request(app).put("/api/notifications/preferences"))
				.send({ screeningReminders: true })
				.expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(10);

			consume.mockClear();
			await auth(request(app).post("/api/notifications/read"))
				.send({ all: true })
				.expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(5);
		} finally {
			consume.mockRestore();
		}
	});
});
