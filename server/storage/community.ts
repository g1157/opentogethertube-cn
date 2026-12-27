import { Op, Sequelize, UniqueConstraintError } from "sequelize";
import {
	Report as DbReportModel,
	RoomVisit as DbRoomVisitModel,
	User as DbUserModel,
	UserBlock as DbUserBlockModel,
} from "../models/index.js";
import type { Report as ReportRow } from "../models/report.js";
import { avatarUrlForUser } from "../avatar.js";
import type { ReportReason, ReportStatus, ReportTargetType } from "ott-common/models/types.js";

export interface StoredReport {
	id: number;
	reporterId: number;
	targetType: string;
	targetId: string;
	reason: string;
	details: string;
	status: string;
	createdAt: Date;
	resolvedAt: Date | null;
}

export interface CoWatcherResult {
	username: string;
	avatarUrl: string | null;
	sharedRooms: number;
	lastSeenAt: number;
}

function toStoredReport(row: ReportRow): StoredReport {
	return {
		id: row.id,
		reporterId: row.reporterId,
		targetType: row.targetType,
		targetId: row.targetId,
		reason: row.reason,
		details: row.details,
		status: row.status,
		createdAt: row.createdAt,
		resolvedAt: row.resolvedAt,
	};
}

export async function blockUser(blockerId: number, blockedId: number): Promise<void> {
	if (blockerId === blockedId) {
		return;
	}
	await DbUserBlockModel.bulkCreate([{ blockerId, blockedId }], { ignoreDuplicates: true });
}

export async function unblockUser(blockerId: number, blockedId: number): Promise<boolean> {
	const deleted = await DbUserBlockModel.destroy({ where: { blockerId, blockedId } });
	return deleted > 0;
}

export async function hasBlocked(blockerId: number, blockedId: number): Promise<boolean> {
	const count = await DbUserBlockModel.count({ where: { blockerId, blockedId } });
	return count > 0;
}

/** True when either account has blocked the other; profile pages treat both as invisible. */
export async function isBlockedBetween(userA: number, userB: number): Promise<boolean> {
	const count = await DbUserBlockModel.count({
		where: {
			[Op.or]: [
				{ blockerId: userA, blockedId: userB },
				{ blockerId: userB, blockedId: userA },
			],
		},
	});
	return count > 0;
}

export async function listBlockedUserIds(blockerId: number): Promise<number[]> {
	const rows = await DbUserBlockModel.findAll({
		where: { blockerId },
		attributes: ["blockedId"],
	});
	return rows.map(row => row.blockedId);
}

export async function listBlockerIds(blockedId: number): Promise<number[]> {
	const rows = await DbUserBlockModel.findAll({
		where: { blockedId },
		attributes: ["blockerId"],
	});
	return rows.map(row => row.blockerId);
}

export async function listBlockedUsernames(blockerId: number): Promise<string[]> {
	const blockedIds = await listBlockedUserIds(blockerId);
	if (blockedIds.length === 0) {
		return [];
	}
	const users = await DbUserModel.findAll({
		where: { id: { [Op.in]: blockedIds } },
		attributes: ["username"],
	});
	return users.map(user => user.username);
}

export async function createReport(input: {
	reporterId: number;
	targetType: ReportTargetType;
	targetId: string;
	reason: ReportReason;
	details?: string;
}): Promise<number> {
	const row = await DbReportModel.create({
		reporterId: input.reporterId,
		targetType: input.targetType,
		targetId: input.targetId,
		reason: input.reason,
		details: input.details ?? "",
		status: "open",
		resolvedAt: null,
	});
	return row.id;
}

export async function listReports(status?: ReportStatus, limit = 100): Promise<StoredReport[]> {
	const safeLimit = Math.min(Math.max(limit, 1), 200);
	const rows = await DbReportModel.findAll({
		where: status ? { status } : {},
		order: [["id", "DESC"]],
		limit: safeLimit,
	});
	return rows.map(toStoredReport);
}

export async function updateReportStatus(
	id: number,
	status: ReportStatus,
): Promise<StoredReport | null> {
	const row = await DbReportModel.findByPk(id);
	if (!row) {
		return null;
	}
	await row.update({
		status,
		resolvedAt: status === "open" ? null : new Date(),
	});
	return toStoredReport(row);
}

export async function recordRoomVisit(userId: number, roomName: string): Promise<void> {
	const now = new Date();
	const where = {
		userId,
		[Op.and]: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("roomName")),
			roomName.toLowerCase(),
		),
	};
	const existing = await DbRoomVisitModel.findOne({ where });
	if (existing) {
		await existing.update({ lastJoinedAt: now });
		return;
	}
	try {
		await DbRoomVisitModel.create({ userId, roomName, lastJoinedAt: now });
	} catch (err) {
		if (err instanceof UniqueConstraintError) {
			const raced = await DbRoomVisitModel.findOne({ where });
			if (raced) {
				await raced.update({ lastJoinedAt: now });
				return;
			}
		}
		throw err;
	}
}

export async function clearRoomVisits(userId: number): Promise<number> {
	return DbRoomVisitModel.destroy({ where: { userId } });
}

export async function deleteRoomVisitsForRoom(roomName: string): Promise<void> {
	await DbRoomVisitModel.destroy({
		where: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("roomName")),
			roomName.toLowerCase(),
		),
	});
}

/**
 * Other registered users who visited the same permanent rooms as this user. Only the
 * requesting user can see the result; hidden profiles and blocked pairs are excluded.
 */
export async function listCoWatchers(userId: number): Promise<CoWatcherResult[]> {
	const myVisits = await DbRoomVisitModel.findAll({
		where: { userId },
		attributes: ["roomName"],
	});
	if (myVisits.length === 0) {
		return [];
	}
	const roomNames = [...new Set(myVisits.map(visit => visit.roomName))];

	const blocks = await DbUserBlockModel.findAll({
		where: {
			[Op.or]: [{ blockerId: userId }, { blockedId: userId }],
		},
		attributes: ["blockerId", "blockedId"],
	});
	const excluded = new Set<number>([userId]);
	for (const block of blocks) {
		excluded.add(block.blockerId === userId ? block.blockedId : block.blockerId);
	}

	const aggregatedRows = (await DbRoomVisitModel.findAll({
		where: {
			roomName: { [Op.in]: roomNames },
			userId: { [Op.notIn]: [...excluded] },
		},
		attributes: [
			"userId",
			[
				Sequelize.fn("COUNT", Sequelize.fn("DISTINCT", Sequelize.col("roomName"))),
				"shared_rooms",
			],
			[Sequelize.fn("MAX", Sequelize.col("lastJoinedAt")), "last_seen_at"],
		],
		group: ["userId"],
		order: [
			[Sequelize.literal("shared_rooms"), "DESC"],
			[Sequelize.literal("last_seen_at"), "DESC"],
		],
		limit: 60,
		raw: true,
	})) as unknown as Array<{
		userId: number;
		shared_rooms: number | string;
		last_seen_at: Date | string | number;
	}>;
	if (aggregatedRows.length === 0) {
		return [];
	}

	const aggregate = new Map<number, { sharedRooms: number; lastSeenAt: number }>();
	for (const row of aggregatedRows) {
		const uid = Number(row.userId);
		const sharedRooms = Number(row.shared_rooms);
		const lastSeenAt =
			row.last_seen_at instanceof Date
				? row.last_seen_at.getTime()
				: new Date(row.last_seen_at).getTime();
		if (Number.isFinite(uid) && Number.isFinite(sharedRooms) && Number.isFinite(lastSeenAt)) {
			aggregate.set(uid, { sharedRooms, lastSeenAt });
		}
	}
	if (aggregate.size === 0) {
		return [];
	}

	const users = await DbUserModel.findAll({
		where: {
			id: { [Op.in]: [...aggregate.keys()] },
			profileHidden: false,
		},
		attributes: ["id", "username", "avatarVersion"],
	});
	const results: CoWatcherResult[] = [];
	for (const user of users) {
		const entry = aggregate.get(user.id);
		if (!entry) {
			continue;
		}
		results.push({
			username: user.username,
			avatarUrl: avatarUrlForUser(user),
			sharedRooms: entry.sharedRooms,
			lastSeenAt: entry.lastSeenAt,
		});
	}
	results.sort((a, b) => b.sharedRooms - a.sharedRooms || b.lastSeenAt - a.lastSeenAt);
	return results.slice(0, 20);
}
