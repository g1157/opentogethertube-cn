import express from "express";
import request from "supertest";
import { RateLimiterRes } from "rate-limiter-flexible";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
	buildRateLimiter,
	handleRateLimit,
	previewAddRateLimitPoints,
	queueAddRateLimitPoints,
	setRateLimitHeaders,
} from "../../rate-limit.js";

describe("rate limit response headers", () => {
	beforeAll(() => {
		buildRateLimiter();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	function localizeDate() {
		vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T00:00:00Z"));
		vi.spyOn(Date.prototype, "toString").mockReturnValue(
			"Thu Nov 19 2026 08:00:30 GMT+0800 (China Standard Time / \u4e2d\u56fd\u6807\u51c6\u65f6\u95f4)",
		);
	}

	it("sends an ASCII HTTP date even with a non-ASCII local timezone name", async () => {
		localizeDate();
		const app = express();
		app.get("/", (_req, res) => {
			setRateLimitHeaders(res, new RateLimiterRes(9, 30_000, 1, true));
			res.sendStatus(204);
		});

		const response = await request(app).get("/").expect(204);
		expect(response.headers["x-ratelimit-reset"]).toBe("Thu, 19 Nov 2026 00:00:30 GMT");
		expect(response.headers["x-ratelimit-remaining"]).toBe("9");
	});

	it("sends a complete 429 response instead of throwing while writing headers", async () => {
		localizeDate();
		const app = express();
		app.get("/", (_req, res) => {
			handleRateLimit(res, new RateLimiterRes(0, 30_000, 10, false));
		});

		const response = await request(app).get("/").expect(429);
		expect(response.headers["retry-after"]).toBe("30");
		expect(response.headers["x-ratelimit-reset"]).toBe("Thu, 19 Nov 2026 00:00:30 GMT");
		expect(response.body.error.name).toBe("TooManyRequests");
	});
});

describe("add preview and queue rate limit formulas", () => {
	const lines = (count: number) =>
		Array.from(
			{ length: count },
			(_, index) => `https://example.com/episode-${index}.mp4`,
		).join("\n");

	it("keeps single URL and keyword preview costs unchanged", () => {
		expect(previewAddRateLimitPoints("https://example.com/a.mp4")).toBe(5);
		expect(previewAddRateLimitPoints("  https://www.youtube.com/watch?v=abc  ")).toBe(5);
		expect(previewAddRateLimitPoints("some search keywords")).toBe(75);
	});

	it.each([
		[10, 6],
		[11, 7],
		[50, 10],
		[200, 25],
		[1000, 50],
	])("bills a %i-line preview at %i points", (lineCount, expected) => {
		expect(previewAddRateLimitPoints(lines(lineCount))).toBe(expected);
	});

	it("ignores blank lines when counting a preview batch", () => {
		expect(previewAddRateLimitPoints(`${lines(10)}\n\n  \n`)).toBe(6);
	});

	it("caps a very large preview batch at 50 points", () => {
		expect(previewAddRateLimitPoints(lines(5000))).toBe(50);
	});

	it.each([
		[1, 5],
		[10, 7],
		[11, 8],
		[50, 15],
		[200, 45],
		[1000, 60],
	])("bills a %i-item queue add at %i points", (itemCount, expected) => {
		expect(queueAddRateLimitPoints(itemCount)).toBe(expected);
	});

	it("caps a very large queue add at 60 points and treats an empty batch as single", () => {
		expect(queueAddRateLimitPoints(5000)).toBe(60);
		expect(queueAddRateLimitPoints(0)).toBe(5);
	});

	it("keeps a full 200-line and 1000-item import within the hourly budget", () => {
		// 4 preview chunks of 50 lines + 20 queue batches of 50 items.
		const previewCost = 4 * previewAddRateLimitPoints(lines(50));
		const queueCost = 20 * queueAddRateLimitPoints(50);
		expect(previewCost + queueCost).toBeLessThanOrEqual(1000);
	});
});
