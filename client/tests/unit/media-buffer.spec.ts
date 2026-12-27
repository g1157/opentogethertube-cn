import { describe, expect, it } from "vitest";
import {
	HIDDEN_TAB_BUFFER_SECONDS,
	mediaBufferWindow,
	readBufferWindow,
	sameTimeRanges,
	snapshotTimeRanges,
	visibleBufferSeconds,
} from "@/util/media-buffer";

describe("visible media buffer budget", () => {
	it("keeps the configured window while the tab is visible", () => {
		expect(visibleBufferSeconds(300, false)).toBe(300);
	});

	it("caps a hidden tab without raising a smaller preference", () => {
		expect(visibleBufferSeconds(300, true)).toBe(HIDDEN_TAB_BUFFER_SECONDS);
		expect(visibleBufferSeconds(20, true)).toBe(20);
	});
});

describe("live media buffer", () => {
	const spans = [
		[0, 10],
		[10, 16],
		[14, 18],
		[20, 33],
	];
	const ranges = {
		length: spans.length,
		start: (i: number) => spans[i][0],
		end: (i: number) => spans[i][1],
	};

	it("measures both directions across adjacent ranges but stops at a real gap", () => {
		expect(readBufferWindow(ranges, 15)).toEqual({
			ahead: 3,
			behind: 15,
			gap: 2,
			nextStart: 20,
		});
		expect(readBufferWindow(ranges, 19)).toEqual({
			ahead: 0,
			behind: null,
			gap: 1,
			nextStart: 20,
		});
		expect(readBufferWindow(ranges, 35)).toEqual({
			ahead: 0,
			behind: null,
			gap: null,
			nextStart: null,
		});
	});

	it("snapshots TimeRanges immutably and compares within epsilon", () => {
		const live = [[0, 12]];
		const liveRanges: TimeRanges = {
			get length() {
				return live.length;
			},
			start: (i: number) => live[i][0],
			end: (i: number) => live[i][1],
		};
		const snap1 = snapshotTimeRanges(liveRanges);
		live.push([15, 40]);
		const snap2 = snapshotTimeRanges(liveRanges);
		expect(snap1.length).toBe(1);
		expect(snap2.length).toBe(2);
		expect(sameTimeRanges(snap1, snap2)).toBe(false);
		expect(sameTimeRanges(snap2, snapshotTimeRanges(liveRanges))).toBe(true);
	});

	it("accounts for playback without a progress event and tolerates a detached source", () => {
		const video = document.createElement("video");
		Object.defineProperty(video, "buffered", { value: ranges, configurable: true });
		video.currentTime = 10;
		expect(mediaBufferWindow(video).ahead).toBe(8);
		video.currentTime = 17.5;
		expect(mediaBufferWindow(video).ahead).toBe(0.5);
		Object.defineProperty(video, "buffered", {
			get: () => {
				throw new DOMException("detached");
			},
		});
		expect(mediaBufferWindow(video).ahead).toBeNull();
	});
});
