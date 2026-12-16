import express, { type RequestHandler, type Response } from "express";
import { Sequelize } from "sequelize";
import type { OttResponseBody, ReportItem } from "ott-common/models/rest-api.js";
import type { ReportReason, ReportStatus, ReportTargetType } from "ott-common/models/types.js";
import { ReportSchema, UpdateReportStatusSchema } from "ott-common/models/zod-schemas.js";
import { safeCompareApiKey } from "../admin.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import storage from "../storage.js";
import roommanager from "../roommanager.js";
import { User as DbUserModel } from "../models/index.js";
import { asyncHandler } from "../util/async-handler.js";

const REPORT_RATE_LIMIT_POINTS = 10;

function unauthorized(res: Response, message = "Not logged in.") {
	res.status(401).json({
		success: false,
		error: { name: "Unauthorized", message },
	});
}

function validationError(res: Response, message: string) {
	res.status(400).json({
		success: false,
		error: { name: "ValidationError", message },
	});
}

function notFound(res: Response, name: string, message: string) {
	res.status(404).json({
		success: false,
		error: { name, message },
	});
}

function serializeReport(row: {
	id: number;
	reporterId: number;
	targetType: string;
	targetId: string;
	reason: string;
	details: string;
	status: string;
	createdAt: Date;
	resolvedAt: Date | null;
}): ReportItem {
	return {
		id: row.id,
		reporterId: row.reporterId,
		targetType: row.targetType,
		targetId: row.targetId,
		reason: row.reason,
		details: row.details,
		status: row.status,
		createdAt: row.createdAt.toISOString(),
		resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
	};
}

const createReport: RequestHandler<never, OttResponseBody<unknown>, unknown> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, REPORT_RATE_LIMIT_POINTS))) {
		return;
	}
	const parsed = ReportSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(res, parsed.error.issues[0]?.message ?? "Invalid report.");
		return;
	}
	const { targetType, targetId, reason, details } = parsed.data;
	if (targetType === "user") {
		const target = await DbUserModel.findOne({
			where: Sequelize.where(
				Sequelize.fn("lower", Sequelize.col("username")),
				targetId.toLowerCase(),
			),
		});
		if (!target) {
			notFound(res, "UserNotFoundException", "User not found.");
			return;
		}
	} else if (targetType === "room") {
		const loaded = roommanager.rooms.find(
			room => room.name.toLowerCase() === targetId.toLowerCase(),
		);
		const saved = loaded ? null : await storage.getRoomByName(targetId);
		if (!loaded && !saved) {
			notFound(res, "RoomNotFoundException", "Room not found.");
			return;
		}
	}
	await storage.createReport({
		reporterId: req.user.id,
		targetType: targetType as ReportTargetType,
		targetId,
		reason: reason as ReportReason,
		details,
	});
	res.json({ success: true });
};

const listReportsHandler: RequestHandler<
	never,
	OttResponseBody<{ reports: ReportItem[] }>
> = async (req, res) => {
	const statusQuery = req.query.status;
	if (
		statusQuery !== undefined &&
		statusQuery !== "open" &&
		statusQuery !== "resolved" &&
		statusQuery !== "dismissed"
	) {
		validationError(res, "status must be open, resolved, or dismissed");
		return;
	}
	const rows = await storage.listReports(statusQuery as ReportStatus | undefined);
	res.json({ success: true, reports: rows.map(serializeReport) });
};

const updateReportHandler: RequestHandler<
	{ id: string },
	OttResponseBody<{ report: ReportItem }>
> = async (req, res) => {
	const id = Number(req.params.id);
	if (!Number.isSafeInteger(id) || id <= 0) {
		validationError(res, "id must be a positive integer");
		return;
	}
	const parsed = UpdateReportStatusSchema.safeParse(req.body);
	if (!parsed.success) {
		validationError(res, parsed.error.issues[0]?.message ?? "Invalid status.");
		return;
	}
	const updated = await storage.updateReportStatus(id, parsed.data.status as ReportStatus);
	if (!updated) {
		notFound(res, "ReportNotFoundException", "Report not found.");
		return;
	}
	res.json({ success: true, report: serializeReport(updated) });
};

const router = express.Router();
router.post("/", asyncHandler(createReport));

const adminRouter = express.Router();
adminRouter.use((req, res, next) => {
	if (!safeCompareApiKey(req.get("apikey"))) {
		unauthorized(res, "Admin apikey is required.");
		return;
	}
	next();
});
adminRouter.get("/", asyncHandler(listReportsHandler));
adminRouter.patch("/:id", asyncHandler(updateReportHandler));

export { adminRouter as reportsAdminRouter };
export default router;
