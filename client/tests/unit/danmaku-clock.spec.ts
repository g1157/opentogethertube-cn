import { describe, expect, it } from "vitest";
import { DanmakuClock } from "@/util/danmaku/clock";

describe("danmaku display clock", () => {
	it.each([
		{ hz: 60, fps: 24, rate: 1 },
		{ hz: 120, fps: 30, rate: 0.5 },
		{ hz: 144, fps: 24000 / 1001, rate: 2 },
	])("runs steadily at $hz Hz with $fps fps samples and $rate× playback", ({ hz, fps, rate }) => {
		const clock = new DanmakuClock();
		let maxError = 0;
		for (let i = 0; i <= 10 * hz; i++) {
			const ideal = (i * rate) / hz;
			const media = Math.floor(ideal * fps) / fps;
			const actual = clock.tick((i * 1000) / hz, media, rate);
			maxError = Math.max(maxError, Math.abs(actual - ideal));
		}
		expect(maxError).toBeLessThan(1e-8);
	});

	it("does not stop or jump when a fresh sample trails the interpolated position", () => {
		const clock = new DanmakuClock();
		// A recorded Firefox sequence: the fourth display frame sees a new media
		// sample earlier than the third frame's extrapolated time.
		clock.tick(0, 0.5, 1);
		clock.tick(16, 0.5, 1);
		clock.tick(32, 0.5, 1);
		expect(clock.tick(48, 0.5, 1)).toBeCloseTo(0.548);
		expect(clock.tick(64, 0.541666, 1)).toBeCloseTo(0.564);
		expect(clock.tick(80, 0.558666, 1)).toBeCloseTo(0.58);
	});

	it("follows a rate bend even between samples, without adding fresh stall allowance", () => {
		const clock = new DanmakuClock();
		clock.tick(0, 5, 1);
		expect(clock.tick(16, 5, 1.08)).toBeCloseTo(5.01728, 6);
		expect(clock.tick(32, 5, 0.92)).toBeCloseTo(5.032, 6);
		for (let frame = 3; frame < 150; frame++) {
			clock.tick(frame * 16, 5, frame % 2 ? 1.08 : 0.92);
		}
		expect(clock.current).toBe(5.25);
	});

	it.each([-0.16, 0.16])("corrects sustained %s s drift gradually in either direction", drift => {
		const clock = new DanmakuClock();
		let position = clock.tick(0, 20, 1);
		let maxRateError = 0;
		for (let i = 1; i <= 600; i++) {
			const next = clock.tick((1000 * i) / 60, 20 + i / 60 + drift, 1);
			maxRateError = Math.max(maxRateError, Math.abs((next - position) * 60 - 1));
			position = next;
		}
		expect(maxRateError).toBeLessThanOrEqual(0.040001);
		expect(Math.abs(position - (30 + drift))).toBeLessThan(0.051);
	});

	it("reanchors after explicit resets, missed jumps in either direction and long gaps", () => {
		const clock = new DanmakuClock();
		expect(clock.tick(0, 8, 1)).toBe(8);
		expect(clock.tick(16, 40, 1)).toBe(40);
		expect(clock.tick(32, 1, 1)).toBe(1);
		expect(clock.tick(4032, 4.98, 1)).toBe(4.98);
		clock.reset();
		expect(clock.current).toBeNull();
		expect(clock.tick(4048, 4.94, 1)).toBe(4.94);
	});
});
