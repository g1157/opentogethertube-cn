import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { main } from "../../../app.js";

describe("Discord OAuth state", () => {
	let app;

	beforeAll(async () => {
		app = (await main()).app;
	});

	it("sends a session-bound state parameter when starting OAuth", async () => {
		const resp = await request(app).get("/api/auth/discord").expect(302);
		const location = new URL(resp.headers.location);
		expect(location.hostname).toBe("discord.com");
		expect(location.searchParams.get("state")).toBeTruthy();
		expect(resp.headers["set-cookie"]).toBeDefined();
	});

	it.each(["?code=fake", "?code=fake&state=wrong"])(
		"rejects a callback with a missing or mismatched state (%s)",
		async query => {
			const start = await request(app).get("/api/auth/discord").expect(302);
			const cookies = start.headers["set-cookie"];
			const resp = await request(app)
				.get(`/api/auth/discord/callback${query}`)
				.set("Cookie", cookies)
				.expect(302);
			expect(resp.headers.location).toBe("/");
		},
	);
});
