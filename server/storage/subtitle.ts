import { randomBytes } from "node:crypto";
import { Sequelize } from "sequelize";
import { SubtitleUpload as DbSubtitleUploadModel } from "../models/index.js";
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
