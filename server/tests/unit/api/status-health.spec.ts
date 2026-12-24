import express from "express";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import status, { resetHealthCacheForTests } from "../../../api/status.js";
import { conf } from "../../../ott-config.js";

const mocks = vi.hoisted(() => ({
	redis: {
		ping: vi.fn(),
	},
	db: {
		authenticate: vi.fn(),
	},
}));

vi.mock("../../../redisclient.js", () => ({
	get redisClient() {
		return mocks.redis;
	},
}));

vi.mock("../../../models/index.js", () => ({
	get sequelize() {
		return mocks.db;
	},
}));

describe("GET /api/status dependency health", () => {
	const app = express();
	app.use("/api/status", status);
	const originalDbMode = conf.get("db.mode");

	beforeEach(() => {
		resetHealthCacheForTests();
		conf.set("db.mode", "postgres");
		mocks.redis.ping.mockReset();
		mocks.db.authenticate.mockReset();
	});

	afterAll(() => {
		conf.set("db.mode", originalDbMode);
		resetHealthCacheForTests();
	});

	it("returns 200 when Redis and the database are reachable", async () => {
		mocks.redis.ping.mockResolvedValue("PONG");
		mocks.db.authenticate.mockResolvedValue(undefined);

		const response = await request(app).get("/api/status").expect(200);
		expect(response.body).toMatchObject({
			status: "ok",
			dependencies: { database: "ok", redis: "ok" },
		});
		expect(response.body).toHaveProperty("searchEnabled");
		expect(response.body).toHaveProperty("discordEnabled");
		expect(response.body).toMatchObject({
			maxQueueItems: 200,
			maxQueueImportLines: 200,
		});
	});

	it("reports configured queue limits, capped by the queue capacity", async () => {
		const originalQueue = conf.get("room.max_queue_items");
		const originalImport = conf.get("room.max_queue_import_lines");
		try {
			mocks.redis.ping.mockResolvedValue("PONG");
			mocks.db.authenticate.mockResolvedValue(undefined);
			conf.set("room.max_queue_items", 30);
			conf.set("room.max_queue_import_lines", 80);
			resetHealthCacheForTests();

			const response = await request(app).get("/api/status").expect(200);
			expect(response.body).toMatchObject({
				maxQueueItems: 30,
				maxQueueImportLines: 30,
			});
		} finally {
			conf.set("room.max_queue_items", originalQueue);
			conf.set("room.max_queue_import_lines", originalImport);
			resetHealthCacheForTests();
		}
	});

	it("returns 503 when Redis is down without leaking connection details", async () => {
		mocks.redis.ping.mockRejectedValue(
			new Error("connect ECONNREFUSED redis://user:secret@10.0.0.4:6379"),
		);
		mocks.db.authenticate.mockResolvedValue(undefined);

		const response = await request(app).get("/api/status").expect(503);
		expect(response.body).toMatchObject({
			status: "degraded",
			dependencies: { database: "ok", redis: "down" },
		});
		expect(JSON.stringify(response.body)).not.toContain("10.0.0.4");
		expect(JSON.stringify(response.body)).not.toContain("ECONNREFUSED");
	});

	it("returns 503 when the database is down without leaking connection details", async () => {
		mocks.redis.ping.mockResolvedValue("PONG");
		mocks.db.authenticate.mockRejectedValue(
			new Error("password authentication failed for user postgres"),
		);

		const response = await request(app).get("/api/status").expect(503);
		expect(response.body).toMatchObject({
			status: "degraded",
			dependencies: { database: "down", redis: "ok" },
		});
		expect(JSON.stringify(response.body)).not.toContain("authentication failed");
		expect(JSON.stringify(response.body)).not.toContain("postgres");
	});

	it("skips the database probe for SQLite deployments", async () => {
		conf.set("db.mode", "sqlite");
		mocks.redis.ping.mockResolvedValue("PONG");

		const response = await request(app).get("/api/status").expect(200);
		expect(response.body).toMatchObject({
			status: "ok",
			dependencies: { database: "skipped", redis: "ok" },
		});
		expect(mocks.db.authenticate).not.toHaveBeenCalled();
	});

	it("turns green again after a dependency recovers", async () => {
		mocks.redis.ping.mockRejectedValueOnce(new Error("connection lost"));
		mocks.db.authenticate.mockResolvedValue(undefined);
		await request(app).get("/api/status").expect(503);

		// The failure is cached briefly so a burst of probes cannot hammer a sick dependency.
		mocks.redis.ping.mockResolvedValue("PONG");
		await request(app).get("/api/status").expect(503);
		expect(mocks.redis.ping).toHaveBeenCalledTimes(1);

		resetHealthCacheForTests();
		const response = await request(app).get("/api/status").expect(200);
		expect(response.body).toMatchObject({
			status: "ok",
			dependencies: { database: "ok", redis: "ok" },
		});
	});

	it("times out a hung probe and reports the dependency down", async () => {
		vi.useFakeTimers();
		try {
			mocks.redis.ping.mockImplementation(() => new Promise(() => undefined));
			mocks.db.authenticate.mockResolvedValue(undefined);

			const layer = (
				status as unknown as {
					stack: {
						route?: { path: string; stack: { handle: express.RequestHandler }[] };
					}[];
				}
			).stack.find(layer => layer.route?.path === "/");
			const handler = layer?.route?.stack[0].handle;
			expect(handler).toBeDefined();

			let statusCode = 200;
			let body: unknown;
			const res = {
				status(code: number) {
					statusCode = code;
					return this;
				},
				json(value: unknown) {
					body = value;
					return this;
				},
			} as unknown as express.Response;
			const pending = Promise.resolve(handler!({} as express.Request, res, () => undefined));
			await vi.advanceTimersByTimeAsync(1000);
			await pending;

			expect(statusCode).toBe(503);
			expect(body).toMatchObject({
				status: "degraded",
				dependencies: { database: "ok", redis: "down" },
			});
		} finally {
			vi.useRealTimers();
		}
	});
});
