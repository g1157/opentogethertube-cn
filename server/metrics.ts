import { collectDefaultMetrics, Counter, Histogram } from "prom-client";
import type { Request, Response, NextFunction } from "express";
import { getLogger } from "./logger.js";
// biome-ignore lint/correctness/noUnusedVariables: biome migration
const log = getLogger("metrics");

collectDefaultMetrics();

const counterHttpRequestsReceived = new Counter({
	name: "ott_http_requests_received",
	help: "The number of HTTP requests received",
	labelNames: ["http_method"],
});

const counterHttpRequestsHandled = new Counter({
	name: "ott_http_requests_handled",
	help: "The number of HTTP requests that have been handled and responded to",
	labelNames: ["http_method", "http_status"],
});

const histHttpRequestDuration = new Histogram({
	name: "ott_http_request_duration_seconds",
	help: "How long the server takes to respond to http requests",
	buckets: [0.0005, 0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 10],
	labelNames: ["http_method", "http_status"],
});

export const counterHttpErrors = new Counter({
	name: "ott_http_errors",
	help: "Errors thrown by handling API requests",
	labelNames: ["error"],
});

export function metricsMiddleware(req: Request, res: Response, next: NextFunction) {
	counterHttpRequestsReceived.labels({ http_method: req.method }).inc();
	const start = process.hrtime();
	next();
	res.on("finish", () => {
		const end = process.hrtime(start);
		histHttpRequestDuration
			.labels({ http_method: req.method, http_status: res.statusCode })
			.observe((end[0] * 1e9 + end[1]) / 1e9);
		counterHttpRequestsHandled
			.labels({ http_method: req.method, http_status: res.statusCode })
			.inc();
	});
}

/**
 * Product-facing counters kept deliberately low-cardinality: no room names, usernames,
 * user ids, or IP addresses. They are the baseline for judging whether retention work
 * (notifications, profiles) changes behaviour.
 */
export const counterRoomCreated = new Counter({
	name: "ott_room_created_total",
	help: "Rooms created, by kind",
	labelNames: ["kind"],
});

export const counterRoomJoined = new Counter({
	name: "ott_room_joined_total",
	help: "Room join requests handled, by login state and reconnect",
	labelNames: ["logged_in", "reconnect"],
});

export const counterRoomMultiViewerSeconds = new Counter({
	name: "ott_room_multi_viewer_seconds_total",
	help: "Seconds a playing room had at least two viewers present",
});

export const counterScreeningCreated = new Counter({
	name: "ott_screening_created_total",
	help: "Future screening times saved in room notes",
});

export const counterNotificationSent = new Counter({
	name: "ott_notification_sent_total",
	help: "Notifications delivered, by type and channel",
	labelNames: ["type", "channel"],
});

export const counterNotificationFailed = new Counter({
	name: "ott_notification_failed_total",
	help: "Notification delivery failures, by type and reason",
	labelNames: ["type", "reason"],
});
