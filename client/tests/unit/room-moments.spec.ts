import { describe, expect, it } from "vitest";
import type { RoomNote } from "ott-common/models/messages";
import {
	canBookmark,
	latestBookmark,
	nextScreening,
	parseScreeningTime,
} from "@/util/room-moments";

function note(id: number, source: string, startsAt?: number): RoomNote {
	return {
		id,
		text: "Film club",
		authorName: "Guest",
		createdAt: "2026-12-01T00:00:00Z",
		moment: { bookmark: { source, position: id * 10 }, startsAt },
	};
}

describe("room moments", () => {
	it("keeps per-source marks in insertion order and reveals the previous one after deletion", () => {
		const notes = [note(1, "a"), note(2, "a"), note(3, "b")];
		expect(latestBookmark(notes, "a")?.position).toBe(20);
		expect(latestBookmark(notes, "b")?.position).toBe(30);
		expect(latestBookmark(notes, null)).toBeUndefined();
		expect(latestBookmark(notes, "c")).toBeUndefined();
		expect(
			latestBookmark(
				notes.filter(n => n.id !== 2),
				"a",
			)?.position,
		).toBe(10);
	});

	it("pins the soonest upcoming screening without changing the timeline", () => {
		const notes = [note(1, "a", 200), note(2, "b", 10), note(3, "a", 300)];
		expect(nextScreening(notes, 10)?.id).toBe(1);
		expect(nextScreening(notes, 200)?.id).toBe(3);
		expect(nextScreening(notes, 300)).toBeUndefined();
		expect(notes.map(n => n.id)).toEqual([1, 2, 3]);
	});

	it("converts local input to an instant without accepting overflow or past dates", () => {
		const date = new Date(2030, 2, 17, 19, 30).getTime();
		expect(parseScreeningTime("2030-03-17T19:30", date - 1)).toBe(date);
		expect(parseScreeningTime("2030-03-17T19:30", date)).toBeNull();
		for (const value of ["", "2030-02-30T19:00", "2030-03-17T19:30Z", "invalid"]) {
			expect(parseScreeningTime(value, 0)).toBeNull();
		}
	});

	it("rejects live, out-of-range, nonfinite and missing sources but accepts a zero mark", () => {
		const video = { service: "direct", id: "a", length: 60 } as const;
		expect(canBookmark(null, 0)).toBe(false);
		expect(canBookmark({ ...video, isLive: true }, 1)).toBe(false);
		expect(canBookmark({ ...video, endAt: 10 }, 10)).toBe(false);
		expect(canBookmark(video, 0)).toBe(true);
		for (const position of [60, -1, NaN, Infinity]) {
			expect(canBookmark(video, position)).toBe(false);
		}
	});
});
