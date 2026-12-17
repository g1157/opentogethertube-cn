import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestPinia, useUsersStore, waitForToken } from "@/store";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/common-http", () => ({ API }));

const TOKEN_TIMEOUT_MESSAGE = /Timed out waiting for an auth token/;

describe("waiting for the current stored auth token", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		createTestPinia();
		const saved = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => saved.get(key) ?? null,
			setItem: (key: string, value: string) => saved.set(key, String(value)),
			removeItem: (key: string) => saved.delete(key),
		});
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it("bounds a hung grant and lets one waiter leave without cancelling the other", async () => {
		vi.useFakeTimers();
		API.get.mockImplementation(() => new Promise(() => undefined));
		const first = expect(waitForToken(250)).rejects.toThrow(TOKEN_TIMEOUT_MESSAGE);
		const second = expect(waitForToken()).rejects.toThrow(TOKEN_TIMEOUT_MESSAGE);
		await vi.advanceTimersByTimeAsync(250);
		await first;
		expect(API.get.mock.calls[0][1].signal.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(14750);
		await second;
		expect(API.get.mock.calls[0][1].signal.aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(10000);
		expect(API.get).toHaveBeenCalledTimes(2);
	});
	it("cancels a room waiter without starting further grants", async () => {
		vi.useFakeTimers();
		API.get.mockRejectedValue(new Error("offline"));
		const c = new AbortController();
		const result = expect(waitForToken(15000, c.signal)).rejects.toThrow("Room closed");
		await vi.advanceTimersByTimeAsync(10);
		c.abort();
		await result;
		await vi.advanceTimersByTimeAsync(16000);
		expect(API.get).toHaveBeenCalledOnce();
	});
	it("returns immediately when a token is already stored", async () => {
		localStorage.setItem("token", "stored-token");
		await waitForToken();
		expect(API.get).not.toHaveBeenCalled();
	});

	it("waits for an in-flight grant instead of connecting with a stale stored token", async () => {
		localStorage.setItem("token", "stale-token");
		let resolveGrant!: (value: { data: { token: string } }) => void;
		API.get.mockReturnValueOnce(
			new Promise(resolve => {
				resolveGrant = resolve;
			}),
		);
		const usersStore = useUsersStore();
		const grant = usersStore.getNewToken();
		let settled = false;
		const waiting = waitForToken(5000).then(() => {
			settled = true;
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(settled).toBe(false);
		resolveGrant({ data: { token: "fresh-token" } });
		await grant;
		await waiting;
		expect(localStorage.getItem("token")).toBe("fresh-token");
	});

	it("requests a token and resolves once the grant stores one", async () => {
		API.get.mockResolvedValueOnce({ data: { token: "fresh-token" } });
		await waitForToken();
		expect(API.get).toHaveBeenCalledWith("/auth/grant", expect.anything());
		expect(localStorage.getItem("token")).toBe("fresh-token");
	});

	it("keeps waiting when a blank token is already stored and asks for a usable one", async () => {
		vi.useFakeTimers();
		localStorage.setItem("token", "   ");
		API.get.mockResolvedValueOnce({ data: { token: "usable-token" } });
		const waiting = waitForToken(60_000);
		await vi.advanceTimersByTimeAsync(20_000);
		await expect(waiting).resolves.toBeUndefined();
		expect(API.get).toHaveBeenCalledTimes(1);
		expect(localStorage.getItem("token")).toBe("usable-token");
	});

	it("keeps retrying after failed grants and resolves after a later success", async () => {
		vi.useFakeTimers();
		API.get
			.mockRejectedValueOnce(new Error("rate limited"))
			.mockRejectedValueOnce(new Error("tunnel blip"))
			.mockResolvedValueOnce({ data: { token: "eventual-token" } });
		const waiting = waitForToken(60_000);
		await vi.advanceTimersByTimeAsync(20_000);
		await expect(waiting).resolves.toBeUndefined();
		expect(API.get).toHaveBeenCalledTimes(3);
		expect(localStorage.getItem("token")).toBe("eventual-token");
	});

	it("rejects with a timeout instead of waiting forever when every grant fails", async () => {
		vi.useFakeTimers();
		API.get.mockRejectedValue(new Error("no network"));
		const waiting = waitForToken(8_000);
		const rejection = expect(waiting).rejects.toThrow(TOKEN_TIMEOUT_MESSAGE);
		await vi.advanceTimersByTimeAsync(60_000);
		await rejection;
		expect(API.get.mock.calls.length).toBeGreaterThan(1);
		expect(localStorage.getItem("token")).toBeNull();
	});
});
