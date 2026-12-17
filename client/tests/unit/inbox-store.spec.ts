import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/common-http", () => ({
	API: {
		get: vi.fn(),
		post: vi.fn(),
	},
}));

import { API } from "@/common-http";
import { createTestPinia, useAppStore } from "@/store";
import { useInboxStore } from "@/stores/inbox";
import { flush } from "./component-test-utils";

const mockedGet = vi.mocked(API.get);
const originalVisibilityState = Object.getOwnPropertyDescriptor(document, "visibilityState");

function setVisibilityState(state: DocumentVisibilityState) {
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		get: () => state,
	});
}

function startInbox(username = "alice") {
	const pinia = createTestPinia();
	const appStore = useAppStore(pinia);
	const store = useInboxStore(pinia);
	const stop = store.subscribe();
	appStore.user = { username, discordLinked: false };
	return { store, appStore, stop };
}

async function stopInbox(ctx: ReturnType<typeof startInbox>) {
	ctx.appStore.user = null;
	await flush();
	ctx.stop();
	ctx.store.$dispose();
}

describe("inbox store polling", () => {
	let now = 0;

	beforeEach(() => {
		now = 1_000_000;
		vi.spyOn(Date, "now").mockImplementation(() => now);
		setVisibilityState("visible");
		mockedGet.mockReset();
	});

	afterEach(() => {
		vi.restoreAllMocks();
		if (originalVisibilityState) {
			Object.defineProperty(document, "visibilityState", originalVisibilityState);
		} else {
			Reflect.deleteProperty(document, "visibilityState");
		}
	});

	it("throttles foreground refreshes after a recent successful fetch", async () => {
		mockedGet.mockResolvedValue({
			data: { success: true, notifications: [], unreadCount: 0 },
		});
		const ctx = startInbox();
		try {
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 10_000;
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 25_000;
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(2);
		} finally {
			await stopInbox(ctx);
		}
	});

	it("backs off after a 429 response and resumes once Retry-After passes", async () => {
		mockedGet.mockRejectedValueOnce({
			response: { status: 429, headers: { "retry-after": "120" } },
		});
		const ctx = startInbox();
		try {
			await flush();
			expect(ctx.store.failed).toBe(true);
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 40_000;
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 81_000;
			mockedGet.mockResolvedValue({
				data: { success: true, notifications: [], unreadCount: 0 },
			});
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(2);
			expect(ctx.store.failed).toBe(false);
		} finally {
			await stopInbox(ctx);
		}
	});

	it("uses a fallback backoff when Retry-After is missing", async () => {
		mockedGet.mockRejectedValueOnce({ response: { status: 429, headers: {} } });
		const ctx = startInbox();
		try {
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 45_000;
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);

			now += 20_000;
			mockedGet.mockResolvedValue({
				data: { success: true, notifications: [], unreadCount: 0 },
			});
			document.dispatchEvent(new Event("visibilitychange"));
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(2);
		} finally {
			await stopInbox(ctx);
		}
	});
});
