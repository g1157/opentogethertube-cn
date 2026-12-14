import { describe, expect, it } from "vitest";
import {
	danmakuBandDpr,
	danmakuCanvasBand,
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

describe("visible danmaku surface", () => {
	it("preserves sparse detail and spends at most 1080p on supersampling a busy band", () => {
		expect(danmakuBandDpr(2, 1920, 135)).toBe(2);
		for (const [width, height] of [
			[1920, 405],
			[1919.5, 944.1],
			[1280, 720],
			[1920, 1080],
		]) {
			const dpr = danmakuBandDpr(2, width, height);
			expect(dpr).toBeGreaterThanOrEqual(1);
			expect(pixels(dpr, width, height)).toBeLessThanOrEqual(1920 * 1080);
		}
	});

	it("does not downsample a native display or undo the full-picture cap", () => {
		expect(danmakuBandDpr(1.5, 2560, 1440)).toBe(1);
		expect(danmakuBandDpr(1, 3840, 2160)).toBe(1);
		expect(danmakuBandDpr(0.5, 7680, 4320)).toBe(0.5);
	});

	it("holds the width steady as new rows fill the same resolution tier", () => {
		expect(danmakuBandDpr(1.25, 1280, 720)).toBe(1.25);
		expect(danmakuBandDpr(2, 1920, 405)).toBe(1.5);
		for (const height of [540, 675, 810, 945, 1080]) {
			expect(danmakuBandDpr(2, 1920, height)).toBe(1);
		}
	});

	it("keeps padded sprites inside the band, clamped only at the original picture edges", () => {
		for (const height of [9, 360, 539.75, 1080, 2160]) {
			for (const font of [12, 19, 36, 44]) {
				const pad = Math.ceil(Math.max(1, font * 0.06)) + 2;
				for (const y of [font * 1.1, height / 2, height - font * 1.1]) {
					const band = danmakuCanvasBand([{ y }], height, font);
					const start = Math.round(y - pad);
					const end = start + Math.ceil(font * 1.35) + 2 * pad;
					expect(band.top).toBeGreaterThanOrEqual(0);
					expect(band.height).toBeGreaterThan(0);
					expect(band.top + band.height).toBeLessThanOrEqual(height);
					expect(band.top).toBeLessThanOrEqual(Math.max(0, start));
					expect(band.top + band.height).toBeGreaterThanOrEqual(Math.min(height, end));
				}
			}
		}
	});
});
