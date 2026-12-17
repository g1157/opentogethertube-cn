import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { Visibility } from "ott-common/models/types.js";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import storage from "../../../storage.js";
import * as rateLimit from "../../../rate-limit.js";
import { Room } from "../../../room.js";
import roommanager from "../../../roommanager.js";
import { UnloadReason } from "../../../generated.js";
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

	it("charges low rate-limit points for public profile reads", async () => {
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		try {
			await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(5);
		} finally {
			consume.mockRestore();
		}
	});

	it("redacts public owned room sources and hides locked room sources", async () => {
		const openName = await addRoom(Visibility.Public);
		const lockedName = await addRoom(Visibility.Public);
		const sensitiveSource = {
			service: "direct" as const,
			id: "https://emby.example.test/Videos/42/stream.mp4?Static=true&api_key=super-secret",
			title: "Episode 1",
			thumbnail: "https://emby.example.test/Items/42/Images/Primary?api_key=super-secret",
			subtitleUrl:
				"https://emby.example.test/Videos/42/Subtitles/1/Stream.ass?api_key=super-secret",
		};
		await DbRoom.update({ prevQueue: [sensitiveSource] }, { where: { name: openName } });
		await DbRoom.update(
			{ prevQueue: [sensitiveSource], passwordHash: "locked-hash" },
			{ where: { name: lockedName } },
		);

		const resp = await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
		const open = resp.body.ownedRooms.find((room: { name: string }) => room.name === openName);
		const locked = resp.body.ownedRooms.find(
			(room: { name: string }) => room.name === lockedName,
		);
		expect(open.currentSource).toMatchObject({ service: "direct", title: "Episode 1" });
		expect(open.currentSource.id).not.toContain("api_key");
		expect(open.currentSource.id).toContain("Static=true");
		expect(open.currentSource.thumbnail).not.toContain("api_key");
		expect(open.currentSource.subtitleUrl).not.toContain("api_key");
		expect(locked.hasPassword).toBe(true);
		expect(locked.currentSource).toBeNull();
		expect(JSON.stringify(resp.body)).not.toContain("super-secret");
	});

	it("does not hide a profile from the account viewing itself", async () => {
		const { UserBlock } = await import("../../../models/index.js");
		sessionSpy.mockResolvedValue({
			isLoggedIn: true,
			user_id: user.id,
			username: user.username,
		});
		await UserBlock.create({ blockerId: user.id, blockedId: user.id }).catch(() => undefined);
		const resp = await auth(request(app).get("/api/user/profile/profile%20owner")).expect(200);
		expect(resp.body.username).toBe(user.username);
		await UserBlock.destroy({ where: { blockerId: user.id, blockedId: user.id } });
	});

	it("rejects blocked viewers on room REST reads and follows", async () => {
		const name = await addRoom(Visibility.Public);
		try {
			sessionSpy.mockResolvedValue({
				isLoggedIn: true,
				user_id: viewer.id,
				username: viewer.username,
			});
			await storage.blockUser(user.id, viewer.id);
			const roomResp = await auth(request(app).get(`/api/room/${name}`));
			expect(roomResp.status).toBe(403);
			expect(roomResp.body.error.name).toBe("RoomAccessDeniedException");
			const followResp = await auth(request(app).put(`/api/room/${name}/follow`));
			expect(followResp.status).toBe(403);
			expect(followResp.body.error.name).toBe("RoomAccessDeniedException");
		} finally {
			await storage.unblockUser(user.id, viewer.id);
			const loaded = await roommanager.getRoom(name, { mustAlreadyBeLoaded: true });
			if (loaded.ok) {
				await roommanager.unloadRoom(name, UnloadReason.Admin);
			}
		}
	});

	it("returns 404 for unknown users", async () => {
		await auth(request(app).get("/api/user/profile/no-such-user")).expect(404);
		expect(viewer.id).toBeGreaterThan(0);
	});
});
