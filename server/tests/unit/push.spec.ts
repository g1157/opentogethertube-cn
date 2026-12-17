import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const webpush = vi.hoisted(() => ({
	setVapidDetails: vi.fn(),
	sendNotification: vi.fn(),
}));

vi.mock("web-push", () => ({
	setVapidDetails: webpush.setVapidDetails,
	sendNotification: webpush.sendNotification,
}));

const storageMocks = vi.hoisted(() => ({
	deletePushSubscriptionById: vi.fn(),
	incrementPushSubscriptionFailure: vi.fn(),
	resetPushSubscriptionFailure: vi.fn(),
}));

vi.mock("../../storage/notifications.js", () => storageMocks);

import {
	assertSafePushEndpoint,
	getPushConfig,
	isAllowedPushEndpoint,
	sendPushNotification,
} from "../../push.js";
import { conf } from "../../ott-config.js";

const subscription = {
	id: 7,
	userId: 3,
	endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
	p256dh: "p256dh-key",
	auth: "auth-secret",
};

const payload = {
	title: "Movie Night is starting",
	body: "See you there",
	url: "/ott/room/movie",
	tag: "screening-1",
	type: "screening" as const,
};

describe("push delivery", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		storageMocks.deletePushSubscriptionById.mockResolvedValue(undefined);
		storageMocks.incrementPushSubscriptionFailure.mockResolvedValue(1);
		storageMocks.resetPushSubscriptionFailure.mockResolvedValue(undefined);
		conf.set("push.enabled", true);
		conf.set("push.vapid_public_key", "public-key");
		conf.set("push.vapid_private_key", "private-key");
		conf.set("push.subject", "mailto:admin@example.test");
	});

	afterEach(() => {
		conf.set("push.enabled", false);
		conf.set("push.vapid_public_key", "");
		conf.set("push.vapid_private_key", "");
	});

	it("reports disabled until both VAPID keys are configured", () => {
		conf.set("push.vapid_private_key", "");
		expect(getPushConfig()).toEqual({ enabled: false, publicKey: null, leadMinutes: 10 });
	});

	it("sends the JSON payload through web-push", async () => {
		webpush.sendNotification.mockResolvedValue({ statusCode: 201 });
		const result = await sendPushNotification(subscription, payload);
		expect(result).toBe("sent");
		expect(webpush.setVapidDetails).toHaveBeenCalledWith(
			"mailto:admin@example.test",
			"public-key",
			"private-key",
		);
		expect(webpush.sendNotification).toHaveBeenCalledWith(
			{
				endpoint: subscription.endpoint,
				keys: { p256dh: subscription.p256dh, auth: subscription.auth },
			},
			JSON.stringify(payload),
			{ TTL: 3600, urgency: "normal", timeout: 8000 },
		);
		expect(storageMocks.deletePushSubscriptionById).not.toHaveBeenCalled();
		expect(storageMocks.resetPushSubscriptionFailure).toHaveBeenCalledWith(7);
	});

	it("deletes subscriptions that the browser reports as gone", async () => {
		webpush.sendNotification.mockRejectedValue({ statusCode: 410 });
		expect(await sendPushNotification(subscription, payload)).toBe("gone");
		expect(storageMocks.deletePushSubscriptionById).toHaveBeenCalledWith(7);
		expect(storageMocks.incrementPushSubscriptionFailure).not.toHaveBeenCalled();
	});

	it("counts other failures without deleting the subscription below the threshold", async () => {
		webpush.sendNotification.mockRejectedValue(new Error("network down"));
		storageMocks.incrementPushSubscriptionFailure.mockResolvedValue(4);
		expect(await sendPushNotification(subscription, payload)).toBe("failed");
		expect(storageMocks.incrementPushSubscriptionFailure).toHaveBeenCalledWith(7);
		expect(storageMocks.deletePushSubscriptionById).not.toHaveBeenCalled();
	});

	it("automatically deletes a subscription after five consecutive failures", async () => {
		webpush.sendNotification.mockRejectedValue(new Error("network down"));
		storageMocks.incrementPushSubscriptionFailure.mockResolvedValue(5);
		expect(await sendPushNotification(subscription, payload)).toBe("failed");
		expect(storageMocks.deletePushSubscriptionById).toHaveBeenCalledWith(7);
	});

	it("deletes stale subscriptions whose endpoint is outside the provider allowlist", async () => {
		webpush.sendNotification.mockResolvedValue({ statusCode: 201 });
		expect(
			await sendPushNotification(
				{ ...subscription, endpoint: "https://evil.example.test/abc" },
				payload,
			),
		).toBe("gone");
		expect(webpush.sendNotification).not.toHaveBeenCalled();
		expect(storageMocks.deletePushSubscriptionById).toHaveBeenCalledWith(7);
		expect(storageMocks.incrementPushSubscriptionFailure).not.toHaveBeenCalled();
		expect(storageMocks.resetPushSubscriptionFailure).not.toHaveBeenCalled();
	});

	it.each([
		"https://fcm.googleapis.com/fcm/send/abc123",
		"https://android.googleapis.com/gcm/send/abc",
		"https://updates.push.services.mozilla.com/wpush/v2/abc",
		"https://abc.push.apple.com/xyz",
		"https://wns2-abc.notify.windows.com/xyz",
		"https://abc.wns.windows.com/xyz",
		"https://abc.webpush.opera.com/xyz",
	])("allows push endpoint %s", endpoint => {
		expect(isAllowedPushEndpoint(endpoint)).toBe(true);
		expect(() => assertSafePushEndpoint(endpoint)).not.toThrow();
	});

	it.each([
		"http://fcm.googleapis.com/fcm/send/abc",
		"https://user:pass@fcm.googleapis.com/fcm/send/abc",
		"https://fcm.googleapis.com:8443/fcm/send/abc",
		"https://127.0.0.1/fcm/send/abc",
		"https://[::1]/fcm/send/abc",
		"https://localhost/fcm/send/abc",
		"https://evil.example.test/fcm/send/abc",
		"https://fcm.googleapis.com.evil.test/fcm/send/abc",
		"https://evilfcm.googleapis.com/fcm/send/abc",
		"https://evilpush.apple.com/fcm/send/abc",
	])("rejects push endpoint %s", endpoint => {
		expect(isAllowedPushEndpoint(endpoint)).toBe(false);
		expect(() => assertSafePushEndpoint(endpoint)).toThrow();
	});
});
