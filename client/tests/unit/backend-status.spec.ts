import { afterEach, describe, expect, it, vi } from "vitest";

async function loadBackendStatus() {
	vi.resetModules();
	return import("@/util/backend-status");
}

function jsonResponse(body: unknown, ok = true) {
	return { ok, json: async () => body } as Response;
}

describe("backend status capabilities", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("shares one status request and reads search and queue limits", async () => {
		const fetchMock = vi.fn(async () =>
			jsonResponse({ searchEnabled: false, maxQueueItems: 350, maxQueueImportLines: 120 }),
		);
		vi.stubGlobal("fetch", fetchMock);
		const status = await loadBackendStatus();

		const [searchEnabled, caps] = await Promise.all([
			status.getSearchEnabled(),
			status.getQueueCapabilities(),
		]);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(searchEnabled).toBe(false);
		expect(caps).toEqual({ maxQueueItems: 350, maxQueueImportLines: 120 });
	});

	it("clamps malformed queue limits to the shared bounds", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => jsonResponse({ maxQueueItems: 5000, maxQueueImportLines: "nope" })),
		);
		const status = await loadBackendStatus();
		expect(await status.getQueueCapabilities()).toEqual({
			maxQueueItems: 1000,
			maxQueueImportLines: 200,
		});
	});

	it("falls back to defaults on failure and retries on the next call", async () => {
		const fetchMock = vi
			.fn()
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce(
				jsonResponse({ searchEnabled: false, maxQueueItems: 50, maxQueueImportLines: 40 }),
			);
		vi.stubGlobal("fetch", fetchMock);
		const status = await loadBackendStatus();

		expect(await status.getQueueCapabilities()).toEqual({
			maxQueueItems: 200,
			maxQueueImportLines: 200,
		});
		expect(await status.getSearchEnabled()).toBe(false);
		expect(await status.getQueueCapabilities()).toEqual({
			maxQueueItems: 50,
			maxQueueImportLines: 40,
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("does not cache a degraded status response", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(jsonResponse({ error: "degraded" }, false))
			.mockResolvedValueOnce(jsonResponse({ maxQueueItems: 25, maxQueueImportLines: 15 }));
		vi.stubGlobal("fetch", fetchMock);
		const status = await loadBackendStatus();

		expect(await status.getQueueCapabilities()).toEqual({
			maxQueueItems: 200,
			maxQueueImportLines: 200,
		});
		expect(await status.getQueueCapabilities()).toEqual({
			maxQueueItems: 25,
			maxQueueImportLines: 15,
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
