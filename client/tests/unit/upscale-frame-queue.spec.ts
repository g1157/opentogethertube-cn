import { describe, expect, it, vi } from "vitest";
import { frameErrorTracker, webGlFrameQueue, webGpuFrameQueue } from "@/util/upscale/frame-queue";

describe("enhancement frame limits", () => {
	it("backs off without waiting, keeps explicit redraws and frees even rejected work", async () => {
		const work = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
		let index = 0;
		const queue = webGpuFrameQueue({ onSubmittedWorkDone: () => work[index++].promise });
		for (let i = 0; i < 2; i++) {
			expect(queue.allow(false)).toBe(true);
			queue.submitted();
		}
		expect(queue.allow(false)).toBe(false);
		expect(queue.allow(true)).toBe(true);
		queue.submitted();
		work[0].resolve();
		await Promise.resolve();
		expect(queue.allow(false)).toBe(false);
		work[1].reject(new Error("device lost"));
		await Promise.resolve();
		expect(queue.allow(false)).toBe(true);
		expect(queue.skipped()).toBe(2);
		work[2].resolve();
	});

	it("measures completion latency from existing promises and discards previous windows", async () => {
		let time = 0;
		const clock = vi.spyOn(performance, "now").mockImplementation(() => time);
		try {
			const complete = vi.fn(async () => undefined);
			const queue = webGpuFrameQueue({ onSubmittedWorkDone: complete });
			queue.submitted();
			queue.timing.reset();
			time += 600;
			await Promise.resolve();
			queue.submitted(true);
			time += 700;
			await Promise.resolve();
			expect(queue.timing.completionP95()).toBeUndefined();
			for (let i = 1; i <= 20; i++) {
				queue.submitted();
				time += i;
				await Promise.resolve();
			}
			expect(complete).toHaveBeenCalledTimes(22);
			expect(queue.timing.completionP95()).toBe(19);
			queue.timing.reset();
			expect(queue.timing.completionP95()).toBeUndefined();
		} finally {
			clock.mockRestore();
		}
	});

	it("polls the oldest WebGL fence with zero timeout and releases all fences", () => {
		const gl = {
			fenceSync: vi.fn(() => ({})),
			deleteSync: vi.fn(),
			clientWaitSync: vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(0),
			TIMEOUT_EXPIRED: 1,
			WAIT_FAILED: 2,
		};
		const queue = webGlFrameQueue(gl as unknown as WebGL2RenderingContext);
		queue.submitted();
		queue.submitted();
		expect(queue.allow(false)).toBe(false);
		expect(gl.clientWaitSync).toHaveBeenCalledWith(gl.fenceSync.mock.results[0].value, 0, 0);
		expect(queue.allow(false)).toBe(true);
		queue.submitted();
		expect(queue.allow(true)).toBe(true);
		queue.submitted();
		queue.clear();
		expect(gl.deleteSync).toHaveBeenCalledTimes(4);
		expect(queue.skipped()).toBe(1);
	});

	it("reverts to normal rendering when the driver rejects a fence poll", () => {
		const gl = {
			fenceSync: vi.fn(() => ({})),
			deleteSync: vi.fn(),
			clientWaitSync: () => 2,
			WAIT_FAILED: 2,
		};
		const queue = webGlFrameQueue(gl as unknown as WebGL2RenderingContext);
		queue.submitted();
		queue.submitted();
		expect(queue.allow(false)).toBe(true);
		queue.submitted();
		expect(gl.deleteSync).toHaveBeenCalledTimes(2);
		expect(gl.fenceSync).toHaveBeenCalledTimes(2);
	});

	it("groups cascading errors and distinguishes isolated bad uploads from a broken pipeline", () => {
		const track = frameErrorTracker();
		expect([1, 1, 1, 8, 9, 10].map(track)).toEqual([
			"transient",
			"duplicate",
			"duplicate",
			"transient",
			"transient",
			"fatal",
		]);
	});
});
