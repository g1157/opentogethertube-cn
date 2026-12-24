import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { Room as DbRoom, RoomSubscription as DbRoomSubscription } from "../../../models/index.js";
import type { User } from "../../../models/user.js";

const ROOM_PREFIX = "follow-api-";

describe("Room follow API", () => {
	let app;
	let owner: User;
	let follower: User;
	let sessionSpy;
	const roomNames: string[] = [];
	let counter = 0;

	beforeAll(async () => {
		app = (await main()).app;
		owner = await usermanager.registerUser({
			email: null,
			username: "follow owner",
			password: "test1234",
		});
		follower = await usermanager.registerUser({
			email: null,
			username: "follow follower",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: follower.id });
	});

	beforeEach(() => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: follower.id });
	});

	afterEach(async () => {
		for (const name of roomNames.splice(0)) {
			await DbRoomSubscription.destroy({ where: { roomName: name } });
			await DbRoom.destroy({ where: { name } });
		}
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbRoomSubscription.destroy({ where: { userId: [owner.id, follower.id] } });
		await owner.destroy();
		await follower.destroy();
	});

	const auth = (req: request.Test) => req.set("Authorization", "Bearer token");

	async function createSavedRoom(visibility = Visibility.Public, roomOwner: User | null = owner) {
		counter++;
		const name = `${ROOM_PREFIX}${counter}`;
		roomNames.push(name);
		const room = new Room({
			name,
			title: `Follow Room ${counter}`,
			visibility,
			owner: roomOwner ?? undefined,
		});
		expect(await storage.saveRoom(room)).toBe(true);
		return name;
	}

	it("paginates owned rooms without loading their queues", async () => {
		const name = await createSavedRoom(Visibility.Public, follower);
		const find = vi.spyOn(DbRoom, "findAll");
		try {
			const page = await auth(request(app).get("/api/user/owned-rooms?after=0")).expect(200);
			expect(page.body.data.map(r => r.name)).toEqual([name]);
			expect(page.body.nextCursor).toBeNull();
			expect(find.mock.calls[0][0]?.attributes).not.toContain("prevQueue");
			expect(find.mock.calls[0][0]?.limit).toBe(25);
			await auth(request(app).get("/api/user/owned-rooms?after=bad")).expect(400);
		} finally {
			find.mockRestore();
		}
	});
	it("follows and unfollows a public permanent room", async () => {
		const name = await createSavedRoom();
		const before = await auth(request(app).get(`/api/room/${name}/follow`)).expect(200);
		expect(before.body).toEqual({ success: true, following: false });

		const put = await auth(request(app).put(`/api/room/${name}/follow`));
		expect(put.status, put.text).toBe(200);
		expect(put.body).toEqual({ success: true, following: true });
		expect(await storage.isFollowingRoom(follower.id, name)).toBe(true);

		const status = await auth(request(app).get(`/api/room/${name}/follow`)).expect(200);
		expect(status.body.following).toBe(true);

		const followed = await auth(request(app).get("/api/user/followed-rooms")).expect(200);
		expect(followed.body.data).toContainEqual(
			expect.objectContaining({ name, title: `Follow Room ${counter}` }),
		);

		const del = await auth(request(app).delete(`/api/room/${name}/follow`)).expect(200);
		expect(del.body).toEqual({ success: true, following: false });
		expect(await storage.isFollowingRoom(follower.id, name)).toBe(false);
	});

	it("rejects following an unlisted room the user cannot access, but allows the owner", async () => {
		const name = await createSavedRoom(Visibility.Unlisted, owner);
		const denied = await auth(request(app).put(`/api/room/${name}/follow`)).expect(403);
		expect(denied.body.error.name).toBe("PermissionDeniedException");
		expect(await storage.isFollowingRoom(follower.id, name)).toBe(false);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: owner.id });
		const ownerPut = await auth(request(app).put(`/api/room/${name}/follow`));
		expect(ownerPut.status, ownerPut.text).toBe(200);
		expect(await storage.isFollowingRoom(owner.id, name)).toBe(true);
	});

	it("rejects following temporary rooms and requires login", async () => {
		const name = await createSavedRoom();
		sessionSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
		await auth(request(app).put(`/api/room/${name}/follow`)).expect(401);

		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: follower.id });
		const tempName = `${ROOM_PREFIX}temp`;
		await roommanager.createRoom({ name: tempName, isTemporary: true });
		try {
			const denied = await auth(request(app).put(`/api/room/${tempName}/follow`)).expect(403);
			expect(denied.body.error.name).toBe("FeatureDisabledException");
		} finally {
			await roommanager.unloadRoom(tempName, UnloadReason.Admin);
		}
	});

	it("charges low rate-limit points for follow status reads and writes", async () => {
		const name = await createSavedRoom();
		const consume = vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		try {
			await auth(request(app).get(`/api/room/${name}/follow`)).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(2);

			consume.mockClear();
			await auth(request(app).put(`/api/room/${name}/follow`)).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(10);

			consume.mockClear();
			await auth(request(app).delete(`/api/room/${name}/follow`)).expect(200);
			expect(consume.mock.calls.at(-1)?.[2]).toBe(10);
		} finally {
			consume.mockRestore();
		}
	});

	it("redacts saved followed room sources and hides locked room sources", async () => {
		const openName = await createSavedRoom();
		const lockedName = await createSavedRoom();
		await auth(request(app).put(`/api/room/${openName}/follow`)).expect(200);
		await auth(request(app).put(`/api/room/${lockedName}/follow`)).expect(200);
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

		const followed = await auth(request(app).get("/api/user/followed-rooms")).expect(200);
		const open = followed.body.data.find((room: { name: string }) => room.name === openName);
		const locked = followed.body.data.find(
			(room: { name: string }) => room.name === lockedName,
		);
		expect(open.currentSource).toMatchObject({ service: "direct", title: "Episode 1" });
		expect(open.currentSource.id).toBe(
			"https://emby.example.test/Videos/42/stream.mp4?Static=true",
		);
		expect(open.currentSource.thumbnail).toBe(
			"https://emby.example.test/Items/42/Images/Primary",
		);
		expect(open.currentSource.subtitleUrl).toBe(
			"https://emby.example.test/Videos/42/Subtitles/1/Stream.ass",
		);
		expect(locked.hasPassword).toBe(true);
		expect(locked.currentSource).toBeNull();
		expect(JSON.stringify(followed.body)).not.toContain("super-secret");
	});

	it("returns 404 when following a room that does not exist", async () => {
		await auth(request(app).put(`/api/room/${ROOM_PREFIX}missing/follow`)).expect(404);
	});
});
