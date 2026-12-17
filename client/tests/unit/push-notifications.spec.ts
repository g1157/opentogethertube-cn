import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/common-http", () => ({
	API: {
		get: vi.fn(),
		post: vi.fn(),
		delete: vi.fn(),
	},
}));

import { API } from "@/common-http";
import { enablePushNotifications } from "@/util/push-notifications";

const mockedGet = vi.mocked(API.get);
const mockedPost = vi.mocked(API.post);

describe("push notification setup", () => {
	beforeEach(() => {
		mockedGet.mockReset();
		mockedPost.mockReset();
		vi.stubGlobal("PushManager", class {});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		Reflect.deleteProperty(navigator, "serviceWorker");
	});

	it("checks for a service worker before requesting notification permission", async () => {
		mockedGet.mockResolvedValue({
			data: { success: true, enabled: true, publicKey: "AQID", leadMinutes: 10 },
		});
		const requestPermission = vi.fn().mockResolvedValue("granted");
		vi.stubGlobal("Notification", { permission: "default", requestPermission });
		const getRegistration = vi.fn().mockResolvedValue(null);
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: {
				getRegistration,
				register: vi.fn(),
				ready: new Promise(() => undefined),
			},
		});

		await expect(enablePushNotifications()).resolves.toBe("unsupported");
		expect(getRegistration).toHaveBeenCalled();
		expect(requestPermission).not.toHaveBeenCalled();
		expect(mockedPost).not.toHaveBeenCalled();
	});

	it("requests permission only after finding an active registration", async () => {
		mockedGet.mockResolvedValue({
			data: { success: true, enabled: true, publicKey: "AQID", leadMinutes: 10 },
		});
		const requestPermission = vi.fn().mockResolvedValue("granted");
		vi.stubGlobal("Notification", { permission: "default", requestPermission });
		const subscription = {
			endpoint: "https://push.example/subscription",
			toJSON: () => ({
				endpoint: "https://push.example/subscription",
				keys: { p256dh: "p256dh-key", auth: "auth-key" },
			}),
			unsubscribe: vi.fn(),
		};
		const pushManager = {
			getSubscription: vi.fn().mockResolvedValue(null),
			subscribe: vi.fn().mockResolvedValue(subscription),
		};
		const registration = { pushManager } as unknown as ServiceWorkerRegistration;
		const getRegistration = vi.fn().mockResolvedValue(registration);
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: {
				getRegistration,
				register: vi.fn(),
				ready: Promise.resolve(registration),
			},
		});
		mockedPost.mockResolvedValue({ data: { success: true } });

		await expect(enablePushNotifications()).resolves.toBe("enabled");
		expect(getRegistration.mock.invocationCallOrder[0]).toBeLessThan(
			requestPermission.mock.invocationCallOrder[0],
		);
		expect(pushManager.subscribe).toHaveBeenCalledWith({
			userVisibleOnly: true,
			applicationServerKey: expect.any(Uint8Array),
		});
		expect(mockedPost).toHaveBeenCalledWith("/notifications/subscriptions", {
			endpoint: "https://push.example/subscription",
			keys: { p256dh: "p256dh-key", auth: "auth-key" },
		});
	});
});
