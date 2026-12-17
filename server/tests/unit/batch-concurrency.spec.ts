import { describe, it, expect, vi } from "vitest";
import Direct from "../../services/direct.js";
import { mapConcurrent } from "../../map-concurrent.js";

describe("bulk extraction", () => {
	it("finishes 50 one-second lookups in 25 seconds in input order", async () => {
		const adapter = new Direct();
		vi.useFakeTimers();
		try {
			let active = 0,
				peak = 0;
			vi.spyOn(adapter, "fetchVideoInfo").mockImplementation(async id => {
				peak = Math.max(peak, ++active);
				await new Promise(resolve => setTimeout(resolve, 1000));
				active--;
				return { id, service: "direct", title: "example", description: "", length: 1 };
			});
			const requests = Array.from({ length: 50 }, (_, i) => ({
				id: "https://example.org/" + i + ".mp4",
				missingInfo: [],
			}));
			const pending = adapter.fetchManyVideoInfo(requests);
			await vi.advanceTimersByTimeAsync(25000);
			expect(active).toBe(0);
			expect(peak).toBe(2);
			expect((await pending).map(item => item.id)).toEqual(requests.map(item => item.id));
		} finally {
			vi.useRealTimers();
			vi.restoreAllMocks();
		}
	});
	it("stops scheduling when the client leaves", async () => {
		const controller = new AbortController();
		const run = vi.fn(async (id: number) => {
			await Promise.resolve();
			controller.abort();
			return id;
		});
		await expect(mapConcurrent([1, 2, 3, 4], 2, run, controller.signal)).rejects.toMatchObject({
			name: "AbortError",
		});
		expect(run).toHaveBeenCalledTimes(2);
	});
});
