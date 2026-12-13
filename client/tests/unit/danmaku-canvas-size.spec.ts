import { describe, expect, it } from "vitest";
import {
	danmakuCanvasDpr,
	MAX_DANMAKU_CANVAS_PIXELS,
	MAX_DANMAKU_DPR,
	MIN_DANMAKU_DPR,
} from "@/util/danmaku/canvas-size";

/** Pixels the canvas would allocate at the returned ratio. */
function pixels(dpr: number, width: number, height: number): number {
	return Math.round(width * dpr) * Math.round(height * dpr);
}

describe("danmaku canvas backing-store size", () => {
	it("keeps two device pixels per CSS pixel on a 1080p retina box", () => {
		expect(danmakuCanvasDpr(2, 1920, 1080)).toBe(2);
		expect(pixels(2, 1920, 1080)).toBe(3840 * 2160);
	});

	it("never exceeds the two-pixel cap on a 3x display", () => {
		expect(danmakuCanvasDpr(3, 1280, 720)).toBe(MAX_DANMAKU_DPR);
	});

	it("trades the ratio for pixels on a 4K box instead of a 33-megapixel store", () => {
		// 3840x2160 @ dpr 2 would be 7680x4320 = 33.2M pixels, 132 MB per frame upload.
		const dpr = danmakuCanvasDpr(2, 3840, 2160);
		expect(dpr).toBe(1);
		expect(pixels(dpr, 3840, 2160)).toBe(MAX_DANMAKU_CANVAS_PIXELS);
	});

	it("holds the budget on a 1440p retina box", () => {
		const dpr = danmakuCanvasDpr(2, 2560, 1440);
		expect(dpr).toBeCloseTo(1.5, 5);
		expect(pixels(dpr, 2560, 1440)).toBeLessThanOrEqual(MAX_DANMAKU_CANVAS_PIXELS);
	});

	it("stops at the floor for an 8K box rather than shrinking text into mush", () => {
		expect(danmakuCanvasDpr(2, 7680, 4320)).toBe(MIN_DANMAKU_DPR);
	});

	it.each([
		[10240, 4320],
		[5120, 2160],
		[4097, 2161],
		[10000, 3333],
	])("caps the rounded backing store at %i x %i", (width, height) => {
		const dpr = danmakuCanvasDpr(2, width, height);
		expect(dpr).toBeGreaterThan(0);
		expect(pixels(dpr, width, height)).toBeLessThanOrEqual(MAX_DANMAKU_CANVAS_PIXELS);
	});

	it("keeps a plain 1080p desktop box at one device pixel per CSS pixel", () => {
		expect(danmakuCanvasDpr(1, 1920, 1080)).toBe(1);
	});
});
