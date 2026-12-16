import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Visibility } from "ott-common/models/types.js";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import storage from "../../../storage.js";
import { Room } from "../../../room.js";
import { Room as DbRoom } from "../../../models/index.js";
import type { User } from "../../../models/user.js";

describe("Public user profile API", () => {
	let app;
	let user: User;
	let viewer: User;
	let sessionSpy;
	const roomNames: string[] = [];
	let counter = 0;

	beforeAll(async () => {
		app = (await main()).app;
		user = await usermanager.registerUser({
			email: null,
			username: "profile owner",
			password: "test1234",
		});
		viewer = await usermanager.registerUser({
			email: null,
			username: "profile viewer",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: false, username: "guest" });
	});

	afterEach(async () => {
		for (const name of roomNames.splice(0)) {
			await DbRoom.destroy({ where: { name } });
		}
		user.profileHidden = false;
		user.bio = "Hello from the profile";
		await user.save();
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbRoom.destroy({ where: { ownerId: user.id } });
		await user.destroy();
		await viewer.destroy();
	});

	const auth = (req: request.Test) => req.set("Authorization", "Bearer token");

	async function addRoom(visibility: Visibility) {
		counter++;
		const name = `profile-room-${counter}`;
		roomNames.push(name);
		const room = new Room({
			name,
			title: `Profile Room ${counter}`,
			visibility,
			owner: user,
		});
		expect(await storage.saveRoom(room)).toBe(true);
		return name;
	}

	it("returns public profile data and only public owned rooms", async () => {
		user.bio = "Hello from the profile";
		await user.save();
		const publicName = await addRoom(Visibility.Public);
		await addRoom(Visibility.Unlisted);
		await addRoom(Visibility.Private);

		const resp = await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
		expect(resp.headers["cache-control"]).toBe("no-store");
		expect(resp.body).toMatchObject({
			success: true,
			username: "profile owner",
			bio: "Hello from the profile",
			profileHidden: false,
		});
		expect(resp.body.email).toBeUndefined();
		expect(resp.body.ownedRooms).toHaveLength(1);
		expect(resp.body.ownedRooms[0]).toMatchObject({
			name: publicName,
			owner: { username: "profile owner" },
		});
	});

	it("hides a private profile from others but lets the owner see it", async () => {
		user.profileHidden = true;
		await user.save();

		await auth(request(app).get("/api/user/profile/profile%20owner")).expect(404);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		const own = await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
		expect(own.body.profileHidden).toBe(true);
	});

	it("lets the owner toggle profile visibility through the account API", async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		const before = await auth(request(app).get("/api/user/account")).expect(200);
		expect(before.body.profileHidden).toBe(false);

		await auth(request(app).patch("/api/user/account"))
			.send({ profileHidden: true })
			.expect(200);
		const after = await auth(request(app).get("/api/user/account")).expect(200);
		expect(after.body.profileHidden).toBe(true);

		await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
		await auth(request(app).get("/api/user/profile/profile%20owner")).expect(404);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		await auth(request(app).patch("/api/user/account"))
			.send({ profileHidden: false })
			.expect(200);
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
		await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
	});

	it("returns 404 for unknown users", async () => {
		await auth(request(app).get("/api/user/profile/no-such-user")).expect(404);
		expect(viewer.id).toBeGreaterThan(0);
	});
});
