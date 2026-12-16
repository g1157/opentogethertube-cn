import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CoWatchDaily as DbCoWatchDaily, loadModels } from "../../models/index.js";
import {
	cleanupOldCoWatchMetrics,
	flushCoWatchMetrics,
	recordCoWatchTick,
	resetCoWatchAccumulatorForTests,
} from "../../co-watch-metrics.js";
import type { Room } from "../../room.js";

function fakeRoom(options: {
	playing?: boolean;
	temporary?: boolean;
	viewers?: Array<{ isLoggedIn: boolean; user_id?: number }>;
}): Room {
	return {
		name: "Metrics Room",
		isTemporary: options.temporary ?? false,
		isPlaying: options.playing ?? true,
		realusers: options.viewers ?? [
			{ isLoggedIn: true, user_id: 11 },
			{ isLoggedIn: true, user_id: 12 },
		],
	} as unknown as Room;
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

describe("co-watch daily metrics", () => {
	beforeAll(async () => {
		loadModels();
		await DbCoWatchDaily.destroy({ where: {} });
	});

	afterEach(async () => {
		resetCoWatchAccumulatorForTests();
		await DbCoWatchDaily.destroy({ where: {} });
	});

	afterAll(async () => {
		await DbCoWatchDaily.destroy({ where: {} });
	});

	it("accumulates seconds per signed-in viewer and flushes digests only", async () => {
		recordCoWatchTick(fakeRoom({}));
		recordCoWatchTick(fakeRoom({}));
		await flushCoWatchMetrics();

		const rows = await DbCoWatchDaily.findAll();
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.day).toMatch(DAY_PATTERN);
			expect(row.roomHash).toHaveLength(64);
			expect(row.userHash).toHaveLength(64);
			expect(row.roomHash).not.toContain("Metrics Room");
			expect(row.playSeconds).toBe(2);
		}
		expect(new Set(rows.map(row => row.userHash)).size).toBe(2);

		recordCoWatchTick(fakeRoom({}));
		await flushCoWatchMetrics();
		const total = (await DbCoWatchDaily.findAll()).reduce(
			(sum, row) => sum + row.playSeconds,
			0,
		);
		expect(total).toBe(6);
	});

	it("ignores rooms that are not playing, temporary, or have fewer than two signed-in viewers", async () => {
		recordCoWatchTick(fakeRoom({ playing: false }));
		recordCoWatchTick(fakeRoom({ temporary: true }));
		recordCoWatchTick(
			fakeRoom({
				viewers: [{ isLoggedIn: true, user_id: 11 }, { isLoggedIn: false }],
			}),
		);
		await flushCoWatchMetrics();
		expect(await DbCoWatchDaily.count()).toBe(0);
	});

	it("removes rows older than the retention window", async () => {
		await DbCoWatchDaily.create({
			day: "2020-01-01",
			roomHash: "a".repeat(64),
			userHash: "b".repeat(64),
			playSeconds: 30,
		});
		const today = new Date().toISOString().slice(0, 10);
		await DbCoWatchDaily.create({
			day: today,
			roomHash: "a".repeat(64),
			userHash: "c".repeat(64),
			playSeconds: 30,
		});

		await cleanupOldCoWatchMetrics();
		const rows = await DbCoWatchDaily.findAll();
		expect(rows).toHaveLength(1);
		expect(rows[0].day).toBe(today);
	});
});
