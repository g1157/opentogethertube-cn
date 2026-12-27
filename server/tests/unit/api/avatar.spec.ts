import { describe, expect, it, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { main } from "../../../app.js";
import usermanager from "../../../usermanager.js";
import tokens from "../../../auth/tokens.js";
import { UserAvatar as DbUserAvatar } from "../../../models/index.js";
import type { User } from "../../../models/user.js";
import { Room, RoomUser } from "../../../room.js";
import type { AuthToken } from "ott-common/models/types.js";

// Minimal valid 1x1 PNG and 1x1 baseline JPEG images for end-to-end Rust avatar sanitization tests.
const PNG_BYTES = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
	"base64",
);
const JPEG_BYTES = Buffer.from(
	"/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
	"base64",
);
const TRUNCATED_PNG_BYTES = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function binaryParser(res: any, callback: (err: Error | null, body?: Buffer) => void) {
	const chunks: Buffer[] = [];
	res.on("data", (chunk: Buffer) => chunks.push(chunk));
	res.on("end", () => callback(null, Buffer.concat(chunks)));
}

describe("Avatar API", () => {
	let app;
	let user: User;
	let sessionSpy;

	beforeAll(async () => {
		app = (await main()).app;
		user = await usermanager.registerUser({
			email: null,
			username: "avatar user",
			password: "test1234",
		});
		sessionSpy = vi
			.spyOn(tokens, "getSessionInfo")
			.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
	});

	beforeEach(async () => {
		sessionSpy.mockResolvedValue({ isLoggedIn: true, user_id: user.id });
		await DbUserAvatar.destroy({ where: { userId: user.id } });
		await user.update({ avatarVersion: null, bio: null });
	});

	afterAll(async () => {
		sessionSpy.mockRestore();
		await DbUserAvatar.destroy({ where: { userId: user.id } });
		await user.destroy();
	});

	it("uploads, sanitizes polyglot trailers, serves with versioned caching, and exposes the avatar in rooms", async () => {
		const polyglotTrailer = Buffer.from("POLYGLOT_EXIF_PAYLOAD");
		const uploaded = await request(app)
			.put("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.set("Content-Type", "image/png")
			.send(Buffer.concat([PNG_BYTES, polyglotTrailer]))
			.expect(200);
		expect(uploaded.body).toMatchObject({ success: true });
		expect(uploaded.body.avatarUrl).toMatch(
			new RegExp(`^/api/user/avatar/${user.id}\\?v=[0-9a-f]+$`),
		);
		const avatarUrl: string = uploaded.body.avatarUrl;

		const image = await request(app)
			.get(avatarUrl)
			.buffer(true)
			.parse(binaryParser)
			.expect(200);
		expect(image.headers["content-type"]).toContain("image/png");
		expect(image.headers["cache-control"]).toContain("immutable");
		expect(image.headers["x-content-type-options"]).toBe("nosniff");
		expect(image.body.subarray(0, 8).equals(PNG_BYTES.subarray(0, 8))).toBe(true);
		expect(image.body.includes(polyglotTrailer)).toBe(false);

		const unversioned = await request(app).get(`/api/user/avatar/${user.id}`).expect(200);
		expect(unversioned.headers["cache-control"]).toContain("max-age=60");

		const room = new Room({ name: "AvatarRoom", isTemporary: true });
		const member = new RoomUser("member-1", "member-token" as AuthToken);
		await member.updateInfo({ id: "member-1", user_id: user.id });
		room.realusers.push(member);
		expect(room.users[0]?.avatarUrl).toBe(avatarUrl);
		expect(room.users[0]?.joinedAt).toEqual(expect.any(Number));
		expect(room.users[0]?.memberSince).toEqual(expect.any(Number));
		room.cancelPendingPersistence();

		const account = await request(app)
			.get("/api/user/account")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(account.body.avatarUrl).toBe(avatarUrl);
	});

	it("rejects mismatched, truncated, or unsupported image payloads", async () => {
		const mismatched = await request(app)
			.put("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.set("Content-Type", "image/png")
			.send(JPEG_BYTES);
		expect(mismatched.status).toBe(400);
		expect(mismatched.body.error.name).toBe("InvalidAvatar");
		const truncated = await request(app)
			.put("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.set("Content-Type", "image/png")
			.send(TRUNCATED_PNG_BYTES);
		expect(truncated.status).toBe(400);
		expect(truncated.body.error.name).toBe("InvalidAvatar");
		const unsupported = await request(app)
			.put("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.set("Content-Type", "text/plain")
			.send("not an image");
		expect(unsupported.status).toBe(415);
	});

	it("removes the avatar and stops serving it", async () => {
		const uploaded = await request(app)
			.put("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.set("Content-Type", "image/jpeg")
			.send(JPEG_BYTES)
			.expect(200);
		const avatarUrl: string = uploaded.body.avatarUrl;

		const removed = await request(app)
			.delete("/api/user/account/avatar")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(removed.body.avatarUrl).toBeNull();

		await request(app).get(avatarUrl).expect(404);
		const account = await request(app)
			.get("/api/user/account")
			.set("Authorization", "Bearer token")
			.expect(200);
		expect(account.body.avatarUrl).toBeNull();
	});
});
