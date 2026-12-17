import { isIP } from "node:net";
import { sendNotification, setVapidDetails } from "web-push";
import { isAllowedPushEndpoint } from "ott-common/push-endpoint.js";
import { conf } from "./ott-config.js";
import { isPrivateAddress } from "./ffprobe.js";
import { counterNotificationFailed, counterNotificationSent } from "./metrics.js";
import {
	deletePushSubscriptionById,
	incrementPushSubscriptionFailure,
	resetPushSubscriptionFailure,
	type StoredPushSubscription,
} from "./storage/notifications.js";

export { isAllowedPushEndpoint };

/** Server-side guard shared by registration and delivery. */
export function assertSafePushEndpoint(endpoint: string): void {
	if (!isAllowedPushEndpoint(endpoint)) {
		throw new Error("Push endpoint is not allowed");
	}
	try {
		const hostname = new URL(endpoint).hostname.toLowerCase().replace(/^\[|\]$/g, "");
		if (isIP(hostname) && isPrivateAddress(hostname)) {
			throw new Error("Push endpoint is not allowed");
		}
	} catch (error) {
		if (error instanceof Error && error.message === "Push endpoint is not allowed") {
			throw error;
		}
		throw new Error("Push endpoint is not allowed");
	}
}

export interface PushConfig {
	enabled: boolean;
	publicKey: string | null;
	leadMinutes: number;
}

export function getPushConfig(): PushConfig {
	const publicKey = conf.get("push.vapid_public_key");
	const privateKey = conf.get("push.vapid_private_key");
	const enabled = conf.get("push.enabled") && publicKey.length > 0 && privateKey.length > 0;
	return {
		enabled,
		publicKey: enabled ? publicKey : null,
		leadMinutes: conf.get("push.lead_minutes"),
	};
}

let vapidConfigured = false;
function ensureVapidDetails(): void {
	if (vapidConfigured) {
		return;
	}
	const config = getPushConfig();
	if (!config.enabled || !config.publicKey) {
		throw new Error("Push notifications are not configured");
	}
	setVapidDetails(conf.get("push.subject"), config.publicKey, conf.get("push.vapid_private_key"));
	vapidConfigured = true;
}

export interface PushPayload {
	title: string;
	body: string;
	url: string;
	tag?: string;
	type: "screening" | "room";
}

export type PushDeliveryResult = "sent" | "gone" | "failed";

export async function sendPushNotification(
	subscription: StoredPushSubscription,
	payload: PushPayload,
): Promise<PushDeliveryResult> {
	try {
		assertSafePushEndpoint(subscription.endpoint);
	} catch {
		// A stale row with an endpoint outside the allowlist can never succeed; drop it
		// immediately instead of retrying five times in the failure counter.
		await deletePushSubscriptionById(subscription.id).catch(() => undefined);
		counterNotificationFailed.inc({ type: payload.type, reason: "gone" });
		return "gone";
	}
	try {
		ensureVapidDetails();
		await sendNotification(
			{
				endpoint: subscription.endpoint,
				keys: { p256dh: subscription.p256dh, auth: subscription.auth },
			},
			JSON.stringify(payload),
			{ TTL: 3600, urgency: "normal", timeout: 8000 },
		);
		await resetPushSubscriptionFailure(subscription.id).catch(() => undefined);
		counterNotificationSent.inc({ type: payload.type, channel: "push" });
		return "sent";
	} catch (error) {
		const statusCode = (error as { statusCode?: number } | undefined)?.statusCode;
		if (statusCode === 404 || statusCode === 410) {
			// The browser dropped this subscription; keep it out of future fan-out.
			await deletePushSubscriptionById(subscription.id).catch(() => undefined);
			counterNotificationFailed.inc({ type: payload.type, reason: "gone" });
			return "gone";
		}
		const failureCount = await incrementPushSubscriptionFailure(subscription.id).catch(
			() => undefined,
		);
		if (typeof failureCount === "number" && failureCount >= 5) {
			await deletePushSubscriptionById(subscription.id).catch(() => undefined);
		}
		counterNotificationFailed.inc({ type: payload.type, reason: "error" });
		return "failed";
	}
}
