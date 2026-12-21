import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { register } from "prom-client";
import playback, { isRateLimited } from "../../../api/playback.js";

const app = express();
// Behind the real deployment the tunnel would hide every viewer behind one address, so the
// tests exercise the same header-based address Express sees when TRUST_PROXY is on.
app.set("trust proxy", true);
app.use(express.json());
app.use("/api/playback", playback);

const report = {
	service: "hls",
	startup: 1.5,
	rebuffers: 2,
	rebufferSeconds: 8.5,
	playSeconds: 600,
	seeks: 3,
	errors: 1,
	rateWrites: 240,
	deadlineSeeks: 2,
	maxDriftSeconds: 0.9,
	bendSeconds: 12.5,
	driftBucketSeconds: [30.5, 12, 2.5, 0, 0, 0],
	totalFrames: 10_000,
	droppedFrames: 37,
};

describe("playback quality reports", () => {
	it("records an accepted report in the metrics registry", async () => {
		const service = "hls";
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", "10.1.0.1")
			.send({ ...report, service })
			.expect(204);
		const metrics = await register.metrics();
		expect(metrics).toContain(`ott_playback_play_seconds{service="${service}"} 600`);
		expect(metrics).toContain(`ott_playback_rebuffers{service="${service}"} 2`);
		expect(metrics).toContain(`ott_playback_rebuffer_seconds{service="${service}"} 8.5`);
		expect(metrics).toContain(`ott_playback_startup_samples{service="${service}"} 1`);
		expect(metrics).toContain(`ott_playback_startup_seconds_count{service="${service}"} 1`);
		expect(metrics).toContain(`ott_playback_seeks{service="${service}"} 3`);
		expect(metrics).toContain(`ott_playback_errors{service="${service}"} 1`);
		expect(metrics).toContain(`ott_playback_rate_writes{service="${service}"} 240`);
		expect(metrics).toContain(`ott_playback_deadline_seeks{service="${service}"} 2`);
		expect(metrics).toContain(`ott_playback_max_drift_seconds_count{service="${service}"} 1`);
		expect(metrics).toContain(`ott_playback_max_drift_seconds_sum{service="${service}"} 0.9`);
		expect(metrics).toContain(`ott_playback_bend_seconds{service="${service}"} 12.5`);
		// One series per fixed bucket label, and none for a bucket the session never sat in.
		expect(metrics).toContain(
			`ott_playback_drift_seconds{service="${service}",bucket="0.04"} 30.5`,
		);
		expect(metrics).toContain(
			`ott_playback_drift_seconds{service="${service}",bucket="0.08"} 12`,
		);
		expect(metrics).toContain(
			`ott_playback_drift_seconds{service="${service}",bucket="0.15"} 2.5`,
		);
		expect(metrics).not.toContain(
			`ott_playback_drift_seconds{service="${service}",bucket="0.3"}`,
		);
		expect(metrics).toContain(`ott_playback_total_frames{service="${service}"} 10000`);
		expect(metrics).toContain(`ott_playback_dropped_frames{service="${service}"} 37`);
	});

	it("accepts a legacy report without the new counters", async () => {
		// A cached older client must keep validating; the new counters simply stay empty.
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", "10.1.0.9")
			.send({
				service: "vimeo",
				startup: 1,
				rebuffers: 0,
				rebufferSeconds: 0,
				playSeconds: 30,
				seeks: 0,
				errors: 0,
			})
			.expect(204);
		const metrics = await register.metrics();
		expect(metrics).not.toContain('ott_playback_rate_writes{service="vimeo"}');
		expect(metrics).not.toContain('ott_playback_max_drift_seconds_count{service="vimeo"}');
		expect(metrics).not.toContain('ott_playback_bend_seconds{service="vimeo"}');
		expect(metrics).not.toContain('ott_playback_drift_seconds{service="vimeo"');
	});

	it("accumulates bend and drift seconds across reports", async () => {
		for (const address of ["10.1.2.1", "10.1.2.2"]) {
			await request(app)
				.post("/api/playback/quality")
				.set("X-Forwarded-For", address)
				.send({ ...report, service: "tubi" })
				.expect(204);
		}
		const metrics = await register.metrics();
		expect(metrics).toContain('ott_playback_bend_seconds{service="tubi"} 25');
		expect(metrics).toContain('ott_playback_drift_seconds{service="tubi",bucket="0.04"} 61');
		// A quiet bucket has no series at all, not a zero one.
		expect(metrics).not.toContain('ott_playback_drift_seconds{service="tubi",bucket="inf"}');
	});

	it("collapses unknown service labels into other (cardinality safety)", async () => {
		const before: string[] =
			(await register.metrics()).match(/ott_playback_play_seconds\{service="[^"]*"\}/g) ?? [];
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", "10.1.0.4")
			.send({ ...report, service: "hls-accepted", playSeconds: 1 })
			.expect(204);
		const after: string[] =
			(await register.metrics()).match(/ott_playback_play_seconds\{service="[^"]*"\}/g) ?? [];
		// No new series for the arbitrary label; a series for "other" appears.
		expect(after.filter(entry => !before.includes(entry))).toEqual([
			'ott_playback_play_seconds{service="other"}',
		]);
	});

	it("accepts a report that never reached a first frame", async () => {
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", "10.1.0.2")
			.send({ ...report, service: "direct", startup: null, rebuffers: 0 })
			.expect(204);
		const metrics = await register.metrics();
		expect(metrics).not.toContain('ott_playback_startup_seconds_count{service="direct"}');
	});

	const rejected: Array<[string, object, string]> = [
		["an empty service", { ...report, service: "" }, "10.1.1.1"],
		["a negative play time", { ...report, playSeconds: -1 }, "10.1.1.2"],
		["a startup beyond a day", { ...report, startup: 24 * 60 * 60 + 1 }, "10.1.1.3"],
		["a fractional rebuffer count", { ...report, rebuffers: 1.5 }, "10.1.1.4"],
		["an unknown field type", { ...report, seeks: "3" }, "10.1.1.5"],
		[
			"a five-element drift bucket array",
			{ ...report, driftBucketSeconds: [1, 2, 3, 4, 5] },
			"10.1.1.7",
		],
		["a negative bend time", { ...report, bendSeconds: -1 }, "10.1.1.8"],
		[
			"a negative drift bucket",
			{ ...report, driftBucketSeconds: [0, 0, -1, 0, 0, 0] },
			"10.1.1.9",
		],
		["an empty body", {}, "10.1.1.6"],
	];
	it.each(rejected)("rejects %s", async (_name, body, address) => {
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.send(body)
			.expect(400);
	});

	it("rate limits repeat reports from one address", async () => {
		const address = "10.1.0.3";
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.send(report)
			.expect(204);
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.send(report)
			.expect(429);
	});

	it("allows co-watching viewers on the same IP with distinct Bearer tokens while throttling repeats", async () => {
		const address = "10.3.0.1";
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Authorization", "Bearer viewer-token-alpha")
			.send(report)
			.expect(204);
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Authorization", "Bearer viewer-token-beta")
			.send(report)
			.expect(204);
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Authorization", "Bearer viewer-token-alpha")
			.send(report)
			.expect(429);
	});

	it("scopes cookie-authenticated viewers on the same IP independently", async () => {
		const address = "10.3.0.2";
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Cookie", "other=1; token=cookie-viewer-one")
			.send(report)
			.expect(204);
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Cookie", "token=cookie-viewer-two")
			.send(report)
			.expect(204);
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Cookie", "token=cookie-viewer-one")
			.send(report)
			.expect(429);
	});

	it("enforces the per-IP burst cap when rotating distinct tokens within the window", async () => {
		const address = "10.3.0.3";
		for (let i = 0; i < 8; i++) {
			await request(app)
				.post("/api/playback/quality")
				.set("X-Forwarded-For", address)
				.set("Authorization", `Bearer burst-token-${i}`)
				.send(report)
				.expect(204);
		}
		await request(app)
			.post("/api/playback/quality")
			.set("X-Forwarded-For", address)
			.set("Authorization", "Bearer burst-token-overflow")
			.send(report)
			.expect(429);
	});
});

describe("playback report rate limiter", () => {
	it("allows one report per interval per address", () => {
		const address = "10.2.0.1";
		const now = Date.now();
		expect(isRateLimited(address, now)).toBe(false);
		expect(isRateLimited(address, now + 4999)).toBe(true);
		expect(isRateLimited(address, now + 5000)).toBe(false);
		expect(isRateLimited("10.2.0.2", now + 5000)).toBe(false);
	});
});
