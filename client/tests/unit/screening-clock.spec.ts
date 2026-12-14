import { effectScope, nextTick, watch } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useScreeningClock } from "@/components/composables/screening-clock";

describe("screening clock", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("shares one low-frequency timer, sleeps when hidden and refreshes immediately on return", async () => {
		vi.useFakeTimers();
		const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
		const frame = vi.spyOn(window, "requestAnimationFrame");
		const first = effectScope();
		const second = effectScope();
		try {
			const clock = first.run(useScreeningClock)!;
			expect(second.run(useScreeningClock)).toBe(clock);
			const update = vi.fn();
			second.run(() => watch(clock, update));
			await nextTick();
			expect(vi.getTimerCount()).toBe(1);
			await vi.advanceTimersByTimeAsync(29_999);
			expect(frame).not.toHaveBeenCalled();
			expect(update).not.toHaveBeenCalled();
			first.stop();
			await vi.advanceTimersByTimeAsync(1);
			expect(update).toHaveBeenCalledOnce();
			hidden.mockReturnValue(true);
			document.dispatchEvent(new Event("visibilitychange"));
			await vi.advanceTimersByTimeAsync(120_000);
			expect(update).toHaveBeenCalledOnce();
			hidden.mockReturnValue(false);
			document.dispatchEvent(new Event("visibilitychange"));
			await nextTick();
			expect(clock.value).toBe(Date.now());
			expect(update).toHaveBeenCalledTimes(2);
		} finally {
			first.stop();
			second.stop();
		}
		expect(vi.getTimerCount()).toBe(0);
	});
});
