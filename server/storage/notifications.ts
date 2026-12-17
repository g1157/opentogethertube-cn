import { Op, Sequelize } from "sequelize";
import {
	Notification as DbNotificationModel,
	PushSubscription as DbPushSubscriptionModel,
	RoomNote as DbRoomNoteModel,
	RoomSubscription as DbRoomSubscriptionModel,
	User as DbUserModel,
} from "../models/index.js";
import type { Notification as NotificationRow } from "../models/notification.js";
import type { PushSubscription as PushSubscriptionRow } from "../models/pushsubscription.js";
import type { NotificationPreferences, NotificationType } from "ott-common/models/types.js";
import type { RoomMoment } from "ott-common/models/messages.js";

const LOCALE_PATTERN = /^[a-zA-Z-]{2,16}$/;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
	screeningReminders: true,
	roomActivity: true,
	locale: "zh-CN",
};

export interface StoredPushSubscription {
	id: number;
	userId: number;
	endpoint: string;
	p256dh: string;
	auth: string;
}

export interface StoredNotification {
	id: number;
	userId: number;
	type: string;
	title: string;
	body: string;
	url: string;
	readAt: Date | null;
	createdAt: Date;
}

export interface PendingScreeningNote {
	id: number;
	roomName: string;
	text: string;
	moment: RoomMoment | null;
}

function toStoredPushSubscription(row: PushSubscriptionRow): StoredPushSubscription {
	return {
		id: row.id,
		userId: row.userId,
		endpoint: row.endpoint,
		p256dh: row.p256dh,
		auth: row.auth,
	};
}

function toStoredNotification(row: NotificationRow): StoredNotification {
	return {
		id: row.id,
		userId: row.userId,
		type: row.type,
		title: row.title,
		body: row.body,
		url: row.url,
		readAt: row.readAt,
		createdAt: row.createdAt,
	};
}

/**
 * Registers a browser endpoint for the given account. An endpoint is owned by one browser,
 * so a different account signing in on the same browser takes over the binding instead of
 * leaving the previous account's notifications going to the wrong person.
 */
export async function savePushSubscription(
	userId: number,
	endpoint: string,
	p256dh: string,
	auth: string,
): Promise<void> {
	const existing = await DbPushSubscriptionModel.findOne({ where: { endpoint } });
	if (existing) {
		await existing.update({ userId, p256dh, auth, failureCount: 0 });
		return;
	}
	await DbPushSubscriptionModel.create({ userId, endpoint, p256dh, auth, failureCount: 0 });
}

export async function deletePushSubscription(userId: number, endpoint: string): Promise<boolean> {
	const deleted = await DbPushSubscriptionModel.destroy({ where: { userId, endpoint } });
	return deleted > 0;
}

export async function deletePushSubscriptionById(id: number): Promise<void> {
	await DbPushSubscriptionModel.destroy({ where: { id } });
}

export async function incrementPushSubscriptionFailure(id: number): Promise<number> {
	return await DbPushSubscriptionModel.sequelize!.transaction(async transaction => {
		const row = await DbPushSubscriptionModel.findByPk(id, {
			transaction,
			lock: transaction.LOCK.UPDATE,
		});
		if (!row) {
			return 0;
		}
		row.failureCount = (row.failureCount ?? 0) + 1;
		await row.save({ transaction });
		return row.failureCount;
	});
}

export async function resetPushSubscriptionFailure(id: number): Promise<void> {
	await DbPushSubscriptionModel.update({ failureCount: 0 }, { where: { id } });
}

export async function listPushSubscriptionsForUsers(
	userIds: number[],
): Promise<StoredPushSubscription[]> {
	if (userIds.length === 0) {
		return [];
	}
	const rows = await DbPushSubscriptionModel.findAll({
		where: { userId: { [Op.in]: userIds } },
	});
	return rows.map(toStoredPushSubscription);
}

export async function countPushSubscriptionsForUser(userId: number): Promise<number> {
	return DbPushSubscriptionModel.count({ where: { userId } });
}

export async function getPushSubscriptionOwner(endpoint: string): Promise<number | null> {
	const row = await DbPushSubscriptionModel.findOne({
		where: { endpoint },
		attributes: ["userId"],
	});
	return row?.userId ?? null;
}

export function normalizeNotificationPreferences(raw: unknown): NotificationPreferences {
	const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	const locale =
		typeof source.locale === "string" && LOCALE_PATTERN.test(source.locale)
			? source.locale
			: DEFAULT_NOTIFICATION_PREFERENCES.locale;
	return {
		screeningReminders:
			typeof source.screeningReminders === "boolean"
				? source.screeningReminders
				: DEFAULT_NOTIFICATION_PREFERENCES.screeningReminders,
		roomActivity:
			typeof source.roomActivity === "boolean"
				? source.roomActivity
				: DEFAULT_NOTIFICATION_PREFERENCES.roomActivity,
		locale,
	};
}

export async function getNotificationPreferences(userId: number): Promise<NotificationPreferences> {
	const user = await DbUserModel.findByPk(userId, {
		attributes: ["id", "notificationPreferences"],
	});
	return normalizeNotificationPreferences(user?.notificationPreferences);
}

export async function setNotificationPreferences(
	userId: number,
	preferences: NotificationPreferences,
): Promise<void> {
	await DbUserModel.update(
		{ notificationPreferences: preferences },
		{ where: { id: userId }, validate: false },
	);
}

export async function getNotificationPreferencesForUsers(
	userIds: number[],
): Promise<Map<number, NotificationPreferences>> {
	const result = new Map<number, NotificationPreferences>();
	if (userIds.length === 0) {
		return result;
	}
	const users = await DbUserModel.findAll({
		where: { id: { [Op.in]: userIds } },
		attributes: ["id", "notificationPreferences"],
	});
	for (const user of users) {
		result.set(user.id, normalizeNotificationPreferences(user.notificationPreferences));
	}
	return result;
}

export async function followRoom(userId: number, roomName: string): Promise<void> {
	// `findOrCreate` opens a transaction on SQLite, which collides badly with concurrent
	// requests; the unique index makes a plain insert-ignore idempotent instead.
	await DbRoomSubscriptionModel.bulkCreate([{ userId, roomName }], {
		ignoreDuplicates: true,
	});
}

function roomSubscriptionNameWhere(roomName: string) {
	return Sequelize.where(
		Sequelize.fn("lower", Sequelize.col("roomName")),
		roomName.toLowerCase(),
	);
}

export async function deleteRoomSubscriptionsForRoom(roomName: string): Promise<void> {
	await DbRoomSubscriptionModel.destroy({
		where: roomSubscriptionNameWhere(roomName),
	});
}

export async function unfollowRoom(userId: number, roomName: string): Promise<boolean> {
	const deleted = await DbRoomSubscriptionModel.destroy({
		where: Sequelize.and({ userId }, roomSubscriptionNameWhere(roomName)),
	});
	return deleted > 0;
}

export async function isFollowingRoom(userId: number, roomName: string): Promise<boolean> {
	const count = await DbRoomSubscriptionModel.count({
		where: Sequelize.and({ userId }, roomSubscriptionNameWhere(roomName)),
	});
	return count > 0;
}

export async function listFollowedRoomNames(userId: number): Promise<string[]> {
	const rows = await DbRoomSubscriptionModel.findAll({
		where: { userId },
		attributes: ["roomName"],
		order: [["createdAt", "DESC"]],
		limit: 100,
	});
	return rows.map(row => row.roomName);
}

export async function listRoomSubscriberIds(roomName: string): Promise<number[]> {
	const rows = await DbRoomSubscriptionModel.findAll({
		where: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("roomName")),
			roomName.toLowerCase(),
		),
		attributes: ["userId"],
	});
	return [...new Set(rows.map(row => row.userId))];
}

/** Notes with a future moment that have not had their reminder sweep yet. */
export async function findPendingScreenings(
	afterId = 0,
	limit?: number,
	until?: number,
): Promise<PendingScreeningNote[]> {
	// Missing/invalid timestamps must still reach the cleanup path.
	const startsAt =
		DbRoomNoteModel.sequelize?.getDialect() === "postgres"
			? `CASE WHEN json_typeof("moment"->'startsAt')='number' THEN ("moment"->>'startsAt')::numeric ELSE 0 END`
			: `CASE WHEN json_type("moment",'$.startsAt') IN ('integer','real') THEN json_extract("moment",'$.startsAt') ELSE 0 END`;
	const rows = await DbRoomNoteModel.findAll({
		attributes: ["id", "roomName", "text", "moment"],
		limit,
		where: {
			id: { [Op.gt]: afterId },
			...(until === undefined
				? {}
				: { [Op.and]: Sequelize.where(Sequelize.literal(startsAt), Op.lte, until) }),
			reminderSentAt: null,
			moment: { [Op.ne]: null },
		},
		order: [["id", "ASC"]],
	});
	return rows.map(row => ({
		id: row.id,
		roomName: row.roomName,
		text: row.text,
		moment: row.moment,
	}));
}

export async function markNoteReminderSent(noteId: number): Promise<void> {
	await DbRoomNoteModel.update({ reminderSentAt: new Date() }, { where: { id: noteId } });
}

export async function createNotification(
	userId: number,
	input: { type: NotificationType; title: string; body: string; url: string },
): Promise<StoredNotification> {
	const row = await DbNotificationModel.create({
		userId,
		type: input.type,
		title: input.title,
		body: input.body,
		url: input.url,
		readAt: null,
	});
	return toStoredNotification(row);
}

export async function listNotifications(
	userId: number,
	before?: number,
	limit = 20,
): Promise<StoredNotification[]> {
	const safeLimit = Math.min(Math.max(limit, 1), 50);
	const rows = await DbNotificationModel.findAll({
		where: {
			userId,
			...(before !== undefined ? { id: { [Op.lt]: before } } : {}),
		},
		order: [["id", "DESC"]],
		limit: safeLimit,
	});
	return rows.map(toStoredNotification);
}

export async function countUnreadNotifications(userId: number): Promise<number> {
	return DbNotificationModel.count({ where: { userId, readAt: null } });
}

/** With no ids, marks every unread notification of this user as read. */
export async function markNotificationsRead(userId: number, ids?: number[]): Promise<number> {
	const where = {
		userId,
		readAt: null,
		...(ids !== undefined ? { id: { [Op.in]: ids } } : {}),
	};
	const [updated] = await DbNotificationModel.update({ readAt: new Date() }, { where });
	return updated;
}

export async function cleanupOldNotifications(olderThan: Date): Promise<number> {
	return DbNotificationModel.destroy({
		where: Sequelize.where(Sequelize.col("createdAt"), { [Op.lt]: olderThan }),
	});
}
