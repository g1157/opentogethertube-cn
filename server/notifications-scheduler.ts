import { conf } from "./ott-config.js";
import { getLogger } from "./logger.js";
import storage from "./storage.js";
import { getPushConfig, sendPushNotification } from "./push.js";
import { counterNotificationFailed, counterNotificationSent } from "./metrics.js";
import { cleanupOldCoWatchMetrics } from "./co-watch-metrics.js";
import roommanager from "./roommanager.js";
import type { RoomOptions } from "ott-common/models/types.js";

const log = getLogger("notifications-scheduler");

const TICK_MS = 30_000;
/** Keep reminding for a while if the server was busy or restarted around the start time. */
const GRACE_MS = 30 * 60_000;
const NOTIFICATION_RETENTION_MS = 90 * 24 * 60 * 60_000;
const CLEANUP_INTERVAL_MS = 60 * 60_000;

let timer: NodeJS.Timeout | null = null;
let sweeping = false;
let lastCleanupAt = 0;

export interface ScreeningSweepResult {
	processed: number;
	notified: number;
	pushSent: number;
}

function buildScreeningMessage(
	locale: string | undefined,
	roomTitle: string,
	noteText: string,
): { title: string; body: string } {
	const isEnglish = (locale ?? "").toLowerCase().startsWith("en");
	if (isEnglish) {
		return {
			title: `Screening time in ${roomTitle}`,
			body: noteText || "Tap to join the room.",
		};
	}
	return {
		title: `「${roomTitle}」的放映时间到了`,
		body: noteText || "点击进入房间。",
	};
}

function roomPath(roomName: string): string {
	return `/room/${encodeURIComponent(roomName)}`;
}

/** Push notifications are opened by the service worker, so they need the deployment base URL. */
function roomUrl(roomName: string): string {
	return `${conf.get("base_url")}${roomPath(roomName)}`;
}

async function resolveRoom(roomName: string): Promise<RoomOptions | null> {
	const loaded = roommanager.rooms.find(
		room => room.name.toLowerCase() === roomName.toLowerCase(),
	);
	if (loaded) {
		return loaded;
	}
	return storage.getRoomByName(roomName);
}

/**
 * One pass over notes with an unhandled screening time. Idempotent: the note is marked
 * after fan-out so a crash may re-notify once, but a normal sweep never sends twice.
 */
export async function sweepScreeningReminders(now = Date.now()): Promise<ScreeningSweepResult> {
	const result: ScreeningSweepResult = { processed: 0, notified: 0, pushSent: 0 };
	const leadMs = conf.get("push.lead_minutes") * 60_000;
	const pending = await storage.findPendingScreenings();
	const pushEnabled = getPushConfig().enabled;

	for (const note of pending) {
		const startsAt = note.moment?.startsAt;
		if (typeof startsAt !== "number" || !Number.isFinite(startsAt)) {
			await storage.markNoteReminderSent(note.id);
			continue;
		}
		if (startsAt - leadMs > now) {
			continue;
		}
		if (startsAt + GRACE_MS < now) {
			// Too late to be useful; stop looking at this note.
			await storage.markNoteReminderSent(note.id);
			continue;
		}
		result.processed++;

		let room: RoomOptions | null = null;
		try {
			room = await resolveRoom(note.roomName);
		} catch (error) {
			log.error(`Failed to resolve room ${note.roomName} for screening reminder: ${error}`);
			continue;
		}
		if (!room) {
			await storage.markNoteReminderSent(note.id);
			continue;
		}
		const roomTitle = room.title || room.name;
		const path = roomPath(room.name);
		const subscriberIds = await storage.listRoomSubscriberIds(room.name);
		const preferences = await storage.getNotificationPreferencesForUsers(subscriberIds);
		const recipients = subscriberIds.filter(
			userId => preferences.get(userId)?.screeningReminders !== false,
		);

		for (const userId of recipients) {
			const locale = preferences.get(userId)?.locale;
			const message = buildScreeningMessage(locale, roomTitle, note.text);
			try {
				await storage.createNotification(userId, {
					type: "screening",
					title: message.title,
					body: message.body,
					url: path,
				});
				counterNotificationSent.inc({ type: "screening", channel: "inapp" });
				result.notified++;
			} catch (error) {
				log.error(`Failed to store notification for user ${userId}: ${error}`);
				counterNotificationFailed.inc({ type: "screening", reason: "inapp-error" });
			}
		}

		if (pushEnabled && recipients.length > 0) {
			try {
				const subscriptions = await storage.listPushSubscriptionsForUsers(recipients);
				for (const subscription of subscriptions) {
					const locale = preferences.get(subscription.userId)?.locale;
					const message = buildScreeningMessage(locale, roomTitle, note.text);
					const delivery = await sendPushNotification(subscription, {
						...message,
						url: roomUrl(room.name),
						tag: `screening-${note.id}`,
						type: "screening",
					});
					if (delivery === "sent") {
						result.pushSent++;
					}
				}
			} catch (error) {
				log.error(`Failed to send screening push notifications: ${error}`);
				counterNotificationFailed.inc({ type: "screening", reason: "push-error" });
			}
		}

		await storage.markNoteReminderSent(note.id);
	}

	await maybeCleanup(now);
	return result;
}

async function maybeCleanup(now: number): Promise<void> {
	if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) {
		return;
	}
	lastCleanupAt = now;
	try {
		await storage.cleanupOldNotifications(new Date(now - NOTIFICATION_RETENTION_MS));
	} catch (error) {
		log.error(`Failed to clean up old notifications: ${error}`);
	}
	await cleanupOldCoWatchMetrics(now);
}

export function startNotificationScheduler(): void {
	if (timer) {
		return;
	}
	timer = setInterval(() => {
		if (sweeping) {
			return;
		}
		void (async () => {
			sweeping = true;
			try {
				await sweepScreeningReminders();
			} catch (error) {
				log.error(`Screening reminder sweep failed: ${error}`);
			} finally {
				sweeping = false;
			}
		})();
	}, TICK_MS);
	timer.unref?.();
}

export function stopNotificationScheduler(): void {
	if (timer) {
		clearInterval(timer);
		timer = null;
	}
}
