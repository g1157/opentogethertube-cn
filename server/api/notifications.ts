import express, { type RequestHandler, type Response } from "express";
import type { NotificationPreferences } from "ott-common/models/types.js";
import type {
	NotificationItem,
	OttApiResponseMarkNotificationsRead,
	OttApiResponseNotificationsList,
	OttApiResponseNotificationPreferences,
	OttApiResponsePushConfig,
	OttResponseBody,
} from "ott-common/models/rest-api.js";
import {
	MarkNotificationsReadSchema,
	NotificationPreferencesSchema,
	PushSubscriptionDeleteSchema,
	PushSubscriptionSchema,
} from "ott-common/models/zod-schemas.js";
import { assertSafePushEndpoint, getPushConfig } from "../push.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import storage from "../storage.js";
import { asyncHandler } from "../util/async-handler.js";

const router = express.Router();
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;
const CONFIG_RATE_LIMIT_POINTS = 2;
const SUBSCRIPTION_RATE_LIMIT_POINTS = 10;
const INBOX_RATE_LIMIT_POINTS = 1;
const MARK_READ_RATE_LIMIT_POINTS = 5;
const PREFERENCE_READ_RATE_LIMIT_POINTS = 2;
const PREFERENCE_WRITE_RATE_LIMIT_POINTS = 10;

function unauthorized(res: Response) {
	res.status(401).json({
		success: false,
		error: {
			name: "Unauthorized",
			message: "Not logged in.",
		},
	});
}

function validationError(res: Response, message: string) {
	res.status(400).json({
		success: false,
		error: {
			name: "ValidationError",
			message,
		},
	});
}

const getConfig: RequestHandler<never, OttResponseBody<OttApiResponsePushConfig>> = async (
	req,
	res,
) => {
	if (!(await consumeRateLimitPoints(res, req.ip, CONFIG_RATE_LIMIT_POINTS))) {
		return;
	}
	res.json({
		success: true,
		...getPushConfig(),
	});
};

const subscribe: RequestHandler<never, OttResponseBody<unknown>, unknown> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, SUBSCRIPTION_RATE_LIMIT_POINTS))) {
		return;
	}
	const parsed = PushSubscriptionSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(
			res,
			parsed.error.issues[0]?.message ?? "Invalid push subscription request.",
		);
		return;
	}
	const { endpoint, keys } = parsed.data;
	try {
		assertSafePushEndpoint(endpoint);
	} catch {
		validationError(res, "endpoint must be an allowed Web Push URL");
		return;
	}
	const existingOwner = await storage.getPushSubscriptionOwner(endpoint);
	if (existingOwner !== req.user.id) {
		const count = await storage.countPushSubscriptionsForUser(req.user.id);
		if (count >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) {
			validationError(res, "Too many push subscriptions for this account");
			return;
		}
	}
	await storage.savePushSubscription(req.user.id, endpoint, keys.p256dh, keys.auth);
	res.json({ success: true });
};

const unsubscribe: RequestHandler<never, OttResponseBody<unknown>, unknown> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, SUBSCRIPTION_RATE_LIMIT_POINTS))) {
		return;
	}
	const parsed = PushSubscriptionDeleteSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(res, parsed.error.issues[0]?.message ?? "Invalid request.");
		return;
	}
	await storage.deletePushSubscription(req.user.id, parsed.data.endpoint);
	res.json({ success: true });
};

const getPreferences: RequestHandler<
	never,
	OttResponseBody<OttApiResponseNotificationPreferences>
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, PREFERENCE_READ_RATE_LIMIT_POINTS))) {
		return;
	}
	const preferences = await storage.getNotificationPreferences(req.user.id);
	res.json({ success: true, ...preferences });
};

const updatePreferences: RequestHandler<
	never,
	OttResponseBody<OttApiResponseNotificationPreferences>,
	unknown
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, PREFERENCE_WRITE_RATE_LIMIT_POINTS))) {
		return;
	}
	const parsed = NotificationPreferencesSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(res, parsed.error.issues[0]?.message ?? "Invalid preferences.");
		return;
	}
	const current = await storage.getNotificationPreferences(req.user.id);
	const next: NotificationPreferences = {
		...current,
		...parsed.data,
	};
	await storage.setNotificationPreferences(req.user.id, next);
	res.json({ success: true, ...next });
};

const listInbox: RequestHandler<never, OttResponseBody<OttApiResponseNotificationsList>> = async (
	req,
	res,
) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, INBOX_RATE_LIMIT_POINTS))) {
		return;
	}
	let before: number | undefined;
	if (req.query.before !== undefined) {
		const parsed = Number(req.query.before);
		if (!Number.isSafeInteger(parsed) || parsed <= 0) {
			validationError(res, "before must be a positive integer");
			return;
		}
		before = parsed;
	}
	let limit = 20;
	if (req.query.limit !== undefined) {
		const parsed = Number(req.query.limit);
		if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
			validationError(res, "limit must be an integer between 1 and 50");
			return;
		}
		limit = parsed;
	}
	const [rows, unreadCount] = await Promise.all([
		storage.listNotifications(req.user.id, before, limit),
		storage.countUnreadNotifications(req.user.id),
	]);
	const notifications: NotificationItem[] = rows.map(row => ({
		id: row.id,
		type: row.type,
		title: row.title,
		body: row.body,
		url: row.url,
		readAt: row.readAt ? row.readAt.toISOString() : null,
		createdAt: row.createdAt.toISOString(),
	}));
	res.json({ success: true, notifications, unreadCount });
};

const markRead: RequestHandler<
	never,
	OttResponseBody<OttApiResponseMarkNotificationsRead>,
	unknown
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, MARK_READ_RATE_LIMIT_POINTS))) {
		return;
	}
	const parsed = MarkNotificationsReadSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(res, parsed.error.issues[0]?.message ?? "Invalid request.");
		return;
	}
	const updated =
		"all" in parsed.data
			? await storage.markNotificationsRead(req.user.id)
			: await storage.markNotificationsRead(req.user.id, parsed.data.ids);
	res.json({ success: true, updated });
};

router.get("/config", asyncHandler(getConfig));
router.post("/subscriptions", asyncHandler(subscribe));
router.delete("/subscriptions", asyncHandler(unsubscribe));
router.get("/preferences", asyncHandler(getPreferences));
router.put("/preferences", asyncHandler(updatePreferences));
router.get("/", asyncHandler(listInbox));
router.post("/read", asyncHandler(markRead));

export default router;
