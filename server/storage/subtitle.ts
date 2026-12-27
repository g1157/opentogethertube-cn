import { randomBytes } from "node:crypto";
import { Op, Sequelize } from "sequelize";
import { Room as DbRoomModel, SubtitleUpload as DbSubtitleUploadModel } from "../models/index.js";
import type { SubtitleFormat } from "ott-common/subtitles.js";

export const MAX_SUBTITLE_UPLOADS_PER_ROOM = 50;

function roomNameCaseInsensitiveWhere(roomName: string) {
	return Sequelize.where(
		Sequelize.fn("lower", Sequelize.col("roomName")),
		roomName.toLowerCase(),
	);
}

export interface StoredSubtitleUpload {
	id: string;
	roomName: string;
	format: SubtitleFormat;
	content: string;
}

export async function countSubtitleUploads(roomName: string): Promise<number> {
	return DbSubtitleUploadModel.count({ where: roomNameCaseInsensitiveWhere(roomName) });
}

export async function addSubtitleUpload(
	roomName: string,
	format: SubtitleFormat,
	content: string,
): Promise<StoredSubtitleUpload> {
	const id = randomBytes(16).toString("hex");
	const row = await DbSubtitleUploadModel.create({ id, roomName, format, content });
	return {
		id: row.id,
		roomName: row.roomName,
		format: row.format as SubtitleFormat,
		content: row.content,
	};
}

export async function getSubtitleUpload(id: string): Promise<StoredSubtitleUpload | null> {
	const row = await DbSubtitleUploadModel.findByPk(id);
	if (!row) {
		return null;
	}
	return {
		id: row.id,
		roomName: row.roomName,
		format: row.format as SubtitleFormat,
		content: row.content,
	};
}

export async function deleteSubtitleUploadsForRoom(roomName: string): Promise<void> {
	await DbSubtitleUploadModel.destroy({ where: roomNameCaseInsensitiveWhere(roomName) });
}

/** Delete uploads whose temporary room is gone and which are older than the grace period. */
export async function cleanupOrphanSubtitleUploads(
	onlineRoomNames: readonly string[],
	graceMs = 60 * 60 * 1000,
): Promise<number> {
	const cutoff = new Date(Date.now() - graceMs);
	const candidates = await DbSubtitleUploadModel.findAll({
		where: { createdAt: { [Op.lt]: cutoff } },
		attributes: ["id", "roomName"],
	});
	if (candidates.length === 0) {
		return 0;
	}

	const protectedNames = new Set<string>();
	for (const name of onlineRoomNames) {
		protectedNames.add(name.toLowerCase());
	}

	const candidateRoomNames = [
		...new Set(
			candidates
				.map(row => row.roomName.toLowerCase())
				.filter(name => !protectedNames.has(name)),
		),
	];
	if (candidateRoomNames.length > 0) {
		const permanentRooms = await DbRoomModel.findAll({
			where: Sequelize.where(Sequelize.fn("lower", Sequelize.col("name")), {
				[Op.in]: candidateRoomNames,
			}),
			attributes: ["name"],
		});
		for (const room of permanentRooms) {
			protectedNames.add(room.name.toLowerCase());
		}
	}

	const orphanIds = candidates
		.filter(row => !protectedNames.has(row.roomName.toLowerCase()))
		.map(row => row.id);
	if (orphanIds.length === 0) {
		return 0;
	}
	await DbSubtitleUploadModel.destroy({ where: { id: { [Op.in]: orphanIds } } });
	return orphanIds.length;
}

/**
 * Evict the oldest uploads that are no longer referenced by the room, making room for a new
 * upload while keeping the room under the quota. Returns 0 when nothing could be safely freed.
 */
export async function evictOldestUnreferencedSubtitleUploads(
	roomName: string,
	referencedIds: ReadonlySet<string>,
	keepBelow = MAX_SUBTITLE_UPLOADS_PER_ROOM - 1,
): Promise<number> {
	const rows = await DbSubtitleUploadModel.findAll({
		where: roomNameCaseInsensitiveWhere(roomName),
		attributes: ["id"],
		order: [
			["createdAt", "ASC"],
			["id", "ASC"],
		],
	});
	const required = rows.length - Math.max(0, keepBelow);
	if (required <= 0) {
		return 0;
	}
	const candidates = rows
		.filter(row => !referencedIds.has(row.id))
		.slice(0, required)
		.map(row => row.id);
	if (candidates.length < required) {
		return 0;
	}
	await DbSubtitleUploadModel.destroy({ where: { id: { [Op.in]: candidates } } });
	return candidates.length;
}
