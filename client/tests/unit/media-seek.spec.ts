import { describe, expect, it, vi } from "vitest";
import { createMediaSeek } from "@/util/media-seek";

function mediaWith(currentTime: number, paused = false) {
	return {
		currentTime,
		paused,
		pause: vi.fn(),
		seeking: false,
		readyState: 4,
		error: null,
	};
}

describe("media seek tolerance", () => {
	it("does not pause or seek for a difference below the audio-flush threshold", () => {
		const media = mediaWith(0.1);
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		seek.seek(0);

		expect(media.pause).not.toHaveBeenCalled();
		expect(media.currentTime).toBe(0.1);
		expect(seek.pending()).toBe(false);
	});

	it("places a paused element on the exact frame", () => {
		const media = mediaWith(100, true);
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		// A paused element has no audio pipeline to flush, so a tenth of a second is real
		// drift: every viewer has to freeze on the same frame.
		seek.seek(100.1);

		expect(media.pause).toHaveBeenCalledOnce();
		expect(media.currentTime).toBe(100.1);
		expect(seek.pending()).toBe(true);
	});

	it("holds a reachable position when asked to seek past the end", () => {
		const media = { ...mediaWith(60), duration: 120 };
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		// A predicted target can overshoot the media. The element clamps it, so the hold has
		// to wait for the clamped position or it is never released.
		seek.seek(120.8);

		expect(media.currentTime).toBe(120);
		expect(seek.pending()).toBe(true);
		expect(seek.ready()).toBe(true);
		expect(seek.pending()).toBe(false);
	});

	it("still seeks a real jump and tracks the pending target", () => {
		const media = mediaWith(10);
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		seek.seek(50.25);

		expect(media.pause).toHaveBeenCalledOnce();
		expect(media.currentTime).toBe(50.25);
		expect(seek.pending()).toBe(true);
		expect(seek.ready()).toBe(true);
		expect(seek.pending()).toBe(false);
	});

	it("waits for seeked before accepting a keyframe-snapped position far from target", () => {
		const listeners = new Map<string, Set<() => void>>();
		const media = {
			...mediaWith(10),
			addEventListener: vi.fn((event: string, cb: () => void) => {
				let set = listeners.get(event);
				if (!set) {
					set = new Set();
					listeners.set(event, set);
				}
				set.add(cb);
			}),
			removeEventListener: vi.fn((event: string, cb: () => void) => {
				listeners.get(event)?.delete(cb);
			}),
		};
		const emitSeeked = () => {
			for (const cb of [...(listeners.get("seeked") ?? [])]) {
				listeners.get("seeked")?.delete(cb);
				cb();
			}
		};
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		seek.seek(50);
		// Stale pre-seek canplay while currentTime is still at 10s.
		media.currentTime = 10;
		expect(seek.ready()).toBe(false);
		expect(seek.pending()).toBe(true);

		// Browser finishes seeking to the nearest keyframe 2s earlier than requested.
		media.currentTime = 48;
		emitSeeked();
		expect(seek.ready()).toBe(true);
		expect(seek.pending()).toBe(false);
	});

	it("detaches the previous seeked listener on re-seek and reset", () => {
		const listeners = new Map<string, () => void>();
		const media = {
			...mediaWith(10),
			addEventListener: vi.fn((event: string, cb: () => void) => {
				listeners.set(event, cb);
			}),
			removeEventListener: vi.fn((event: string, cb: () => void) => {
				if (listeners.get(event) === cb) {
					listeners.delete(event);
				}
			}),
		};
		const seek = createMediaSeek(() => media as unknown as HTMLVideoElement);

		seek.seek(50);
		const first = listeners.get("seeked");
		expect(first).toBeTypeOf("function");

		seek.seek(90);
		expect(media.removeEventListener).toHaveBeenCalledWith("seeked", first);
		const second = listeners.get("seeked");
		expect(second).not.toBe(first);

		seek.reset();
		expect(media.removeEventListener).toHaveBeenCalledWith("seeked", second);
		expect(seek.pending()).toBe(false);
	});
});
