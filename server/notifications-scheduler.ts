import { mapConcurrent } from "./map-concurrent.js";
import { redisClient } from "./redisclient.js";
import { conf } from "./ott-config.js";
import { getLogger } from "./logger.js";
import storage from "./storage.js";
import { getPushConfig, sendPushNotification } from "./push.js";
import { counterNotificationFailed, counterNotificationSent } from "./metrics.js";
import { cleanupOldCoWatchMetrics } from "./co-watch-metrics.js";
import roommanager from "./roommanager.js";
import { Visibility, type RoomOptions } from "ott-common/models/types.js";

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

// Success receipts survive a partial retry. A crash between external delivery and
// writing the receipt can still duplicate a push, so keep the browser tag stable.
const PAGE_SIZE = 64;
export async function sweepScreeningReminders(now = Date.now()): Promise<ScreeningSweepResult> {
	const result: ScreeningSweepResult = { processed: 0, notified: 0, pushSent: 0 };
	const leadMs = conf.get("push.lead_minutes") * 60_000;
	let afterId = 0;
	const pushEnabled = getPushConfig().enabled;

	let more = true;
	while (more) {
		const pending = await storage.findPendingScreenings(afterId, PAGE_SIZE, now + leadMs);
		for (const note of pending) {
			afterId = note.id;
			try {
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
				const key = "screening:" + note.id + ":" + startsAt + ":";
				const retryKey = key + "retry";
				const retry = Number(await redisClient.get(retryKey));
				if (retry > now) {
					continue;
				}
				const ttl = Math.max(60, Math.ceil((startsAt + GRACE_MS - now) / 1000) + 60);
				let failed = false;
				result.processed++;

				let room: RoomOptions | null = null;
				try {
					room = await resolveRoom(note.roomName);
				} catch (error) {
					log.error(
						`Failed to resolve room ${note.roomName} for screening reminder: ${error}`,
					);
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
				let recipients = subscriberIds.filter(
					userId => preferences.get(userId)?.screeningReminders !== false,
				);
				const ownerId = room.owner?.id ?? null;
				if (ownerId !== null) {
					// Re-check blocks and access at delivery time: a follower may have been
					// blocked or the room may have become private/password-protected since
					// they subscribed.
					const blockedIds = new Set(await storage.listBlockedUserIds(ownerId));
					recipients = recipients.filter(userId => !blockedIds.has(userId));
				}
				if (room.visibility === Visibility.Private || room.passwordHash) {
					recipients =
						ownerId === null ? [] : recipients.filter(userId => userId === ownerId);
				}

				await mapConcurrent(recipients, 4, async userId => {
					const locale = preferences.get(userId)?.locale;
					const message = buildScreeningMessage(locale, roomTitle, note.text);
					const receipt = key + "inapp:" + userId;
					let claimed = false;
					try {
						const lock = await redisClient.set(receipt, "1", { NX: true, EX: ttl });
						if (lock === null) {
							return;
						}
						claimed = true;
						await storage.createNotification(userId, {
							type: "screening",
							title: message.title,
							body: message.body,
							url: path,
						});
						counterNotificationSent.inc({ type: "screening", channel: "inapp" });
						result.notified++;
					} catch (error) {
						if (claimed) {
							await redisClient.del(receipt).catch(() => undefined);
						}
						failed = true;
						log.error(`Failed to store notification for user ${userId}: ${error}`);
						counterNotificationFailed.inc({ type: "screening", reason: "inapp-error" });
					}
				});
				if (pushEnabled && recipients.length > 0) {
					try {
						const subscriptions =
							await storage.listPushSubscriptionsForUsers(recipients);
						await mapConcurrent(subscriptions, 4, async subscription => {
							const receipt =
								key + "push:" + subscription.userId + ":" + subscription.id;
							let claimed = false;
							try {
								const lock = await redisClient.set(receipt, "1", {
									NX: true,
									EX: ttl,
								});
								if (lock === null) {
									return;
								}
								claimed = true;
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
								if (delivery === "failed") {
									await redisClient.del(receipt).catch(() => undefined);
									failed = true;
								}
							} catch (error) {
								if (claimed) {
									await redisClient.del(receipt).catch(() => undefined);
								}
								failed = true;
								log.error(`Push delivery failed: ${error}`);
							}
						});
					} catch (error) {
						failed = true;
						log.error(`Failed to send screening push notifications: ${error}`);
						counterNotificationFailed.inc({ type: "screening", reason: "push-error" });
					}
				}

				if (failed) {
					const attempts = await redisClient.incr(key + "attempts");
					await redisClient.expire(key + "attempts", ttl);
					await redisClient.setEx(
						retryKey,
						ttl,
						String(now + TICK_MS * 2 ** Math.min(3, attempts - 1)),
					);
				} else {
					await storage.markNoteReminderSent(note.id);
				}
			} catch (error) {
				log.error(`Screening reminder ${note.id} failed: ${error}`);
			}
		}
		more = pending.length === PAGE_SIZE;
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
	try {
		const cleaned = await storage.cleanupOrphanSubtitleUploads(
			roommanager.rooms.map(room => room.name),
		);
		if (cleaned > 0) {
			log.info(`Cleaned up ${cleaned} orphaned subtitle uploads`);
		}
	} catch (error) {
		log.error(`Failed to clean up orphaned subtitle uploads: ${error}`);
	}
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
