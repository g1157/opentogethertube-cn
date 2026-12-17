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
}));

vi.mock("../../storage/notifications.js", () => storageMocks);

import { getPushConfig, sendPushNotification } from "../../push.js";
import { conf } from "../../ott-config.js";

const subscription = {
	id: 7,
	userId: 3,
	endpoint: "https://push.example.test/abc",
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
		storageMocks.incrementPushSubscriptionFailure.mockResolvedValue(undefined);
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
	});

	it("deletes subscriptions that the browser reports as gone", async () => {
		webpush.sendNotification.mockRejectedValue({ statusCode: 410 });
		expect(await sendPushNotification(subscription, payload)).toBe("gone");
		expect(storageMocks.deletePushSubscriptionById).toHaveBeenCalledWith(7);
		expect(storageMocks.incrementPushSubscriptionFailure).not.toHaveBeenCalled();
	});

	it("counts other failures without deleting the subscription", async () => {
		webpush.sendNotification.mockRejectedValue(new Error("network down"));
		expect(await sendPushNotification(subscription, payload)).toBe("failed");
		expect(storageMocks.incrementPushSubscriptionFailure).toHaveBeenCalledWith(7);
		expect(storageMocks.deletePushSubscriptionById).not.toHaveBeenCalled();
	});
});
