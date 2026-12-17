import type { OttApiResponsePushConfig, OttResponseBody } from "ott-common/models/rest-api";
import { API } from "@/common-http";
import { installServiceWorker } from "@/util/service-worker";

export interface PushConfig extends OttApiResponsePushConfig {}

export type PushSupportState = "unsupported" | "prompt" | "granted" | "denied";

export type PushEnableResult = "enabled" | "denied" | "unsupported" | "failed";

export function getPushSupportState(): PushSupportState {
	if (
		typeof window === "undefined" ||
		!("serviceWorker" in navigator) ||
		!("PushManager" in window) ||
		!("Notification" in window)
	) {
		return "unsupported";
	}
	if (Notification.permission === "granted") {
		return "granted";
	}
	if (Notification.permission === "denied") {
		return "denied";
	}
	return "prompt";
}

/** The VAPID key arrives as base64url; PushManager wants the raw bytes. */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
	const raw = atob(base64);
	const bytes = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) {
		bytes[i] = raw.charCodeAt(i);
	}
	return bytes;
}

export async function getPushConfig(): Promise<PushConfig> {
	const resp = await API.get<OttResponseBody<PushConfig>>("/notifications/config");
	const body = resp.data;
	if (!body.success) {
		throw new Error("Failed to load push config");
	}
	return { enabled: body.enabled, publicKey: body.publicKey, leadMinutes: body.leadMinutes };
}

const REGISTRATION_TIMEOUT_MS = 5000;

async function getRegistration(
	registerIfMissing = false,
): Promise<ServiceWorkerRegistration | null> {
	if (getPushSupportState() === "unsupported") {
		return null;
	}
	const existing = await navigator.serviceWorker.getRegistration();
	if (existing) {
		return navigator.serviceWorker.ready;
	}
	if (!registerIfMissing || !import.meta.env.PROD) {
		return null;
	}
	installServiceWorker();
	let timeout: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			navigator.serviceWorker.ready,
			new Promise<null>(resolve => {
				timeout = setTimeout(() => resolve(null), REGISTRATION_TIMEOUT_MS);
			}),
		]);
	} finally {
		if (timeout !== undefined) {
			clearTimeout(timeout);
		}
	}
}

async function postSubscription(subscription: PushSubscription): Promise<void> {
	const json = subscription.toJSON();
	const p256dh = json.keys?.p256dh;
	const auth = json.keys?.auth;
	if (!json.endpoint || !p256dh || !auth) {
		throw new Error("Push subscription is missing keys");
	}
	await API.post<OttResponseBody<unknown>>("/notifications/subscriptions", {
		endpoint: json.endpoint,
		keys: { p256dh, auth },
	});
}

export async function isPushEnabled(): Promise<boolean> {
	if (getPushSupportState() !== "granted") {
		return false;
	}
	try {
		const registration = await getRegistration();
		if (!registration) {
			return false;
		}
		return (await registration.pushManager.getSubscription()) !== null;
	} catch {
		return false;
	}
}

export async function enablePushNotifications(): Promise<PushEnableResult> {
	const support = getPushSupportState();
	if (support === "unsupported") {
		return "unsupported";
	}
	try {
		const config = await getPushConfig();
		if (!config.enabled || !config.publicKey) {
			return "unsupported";
		}
		// Check (or in production lazily register) the worker before prompting for permission:
		// a missing service worker cannot be fixed by granting notification permission, and
		// asking first only to report "unsupported" is confusing.
		const registration = await getRegistration(true);
		if (!registration) {
			return "unsupported";
		}
		const permission = await Notification.requestPermission();
		if (permission !== "granted") {
			return "denied";
		}
		const subscription =
			(await registration.pushManager.getSubscription()) ??
			(await registration.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: urlBase64ToUint8Array(config.publicKey),
			}));
		await postSubscription(subscription);
		return "enabled";
	} catch (error) {
		console.warn("Could not enable push notifications", error);
		return "failed";
	}
}

export async function disablePushNotifications(): Promise<void> {
	const registration = await getRegistration();
	if (!registration) {
		return;
	}
	const subscription = await registration.pushManager.getSubscription();
	if (!subscription) {
		return;
	}
	try {
		await API.delete<OttResponseBody<unknown>>("/notifications/subscriptions", {
			data: { endpoint: subscription.endpoint },
		});
	} catch (error) {
		console.warn("Could not remove push subscription on the server", error);
	}
	await subscription.unsubscribe();
}

/**
 * After login the auth token changes, so a browser subscription created for a guest or another
 * account must be re-bound to the new account. The subscription itself is reused.
 */
export async function syncPushSubscriptionOnLogin(): Promise<void> {
	if (getPushSupportState() !== "granted") {
		return;
	}
	try {
		const config = await getPushConfig();
		if (!config.enabled) {
			return;
		}
		const registration = await getRegistration();
		if (!registration) {
			return;
		}
		const subscription = await registration.pushManager.getSubscription();
		if (subscription) {
			await postSubscription(subscription);
		}
	} catch (error) {
		console.warn("Could not sync push subscription", error);
	}
}

/** Stop deliveries to the logged-out account without discarding the browser subscription. */
export async function clearPushBindingOnLogout(): Promise<void> {
	try {
		const registration = await getRegistration();
		if (!registration) {
			return;
		}
		const subscription = await registration.pushManager.getSubscription();
		if (!subscription) {
			return;
		}
		await API.delete<OttResponseBody<unknown>>("/notifications/subscriptions", {
			data: { endpoint: subscription.endpoint },
		});
	} catch (error) {
		console.warn("Could not clear push subscription binding", error);
	}
}
