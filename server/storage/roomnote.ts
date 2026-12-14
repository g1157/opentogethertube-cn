import { Sequelize } from "sequelize";
import { RoomNote as DbRoomNoteModel } from "../models/index.js";
import { getLogger } from "../logger.js";
import type { RoomMoment, RoomNote } from "ott-common/models/messages.js";

const log = getLogger("storage/roomnote");

function roomNameCaseInsensitiveWhere(roomName: string) {
	return Sequelize.where(
		Sequelize.fn("lower", Sequelize.col("roomName")),
		roomName.toLowerCase(),
	);
}

/** Notes are append-only, so the list is simply ordered by insertion. */
export async function listNotes(roomName: string): Promise<RoomNote[]> {
	const notes = await DbRoomNoteModel.findAll({
		where: roomNameCaseInsensitiveWhere(roomName),
		order: [["id", "ASC"]],
	});
	return notes.map(note => note.toShared());
}

export async function countNotes(roomName: string): Promise<number> {
	return DbRoomNoteModel.count({ where: roomNameCaseInsensitiveWhere(roomName) });
}

export async function addNote(
	roomName: string,
	authorName: string,
	authorId: string,
	text: string,
	moment?: RoomMoment,
): Promise<RoomNote> {
	const note = await DbRoomNoteModel.create({
		roomName,
		authorName,
		authorId,
		text,
		moment,
	});
	log.info(`Added note ${note.id} to room ${roomName}`);
	return note.toShared();
}

export async function deleteNote(roomName: string, noteId: number): Promise<boolean> {
	const deleted = await DbRoomNoteModel.destroy({
		where: Sequelize.and(roomNameCaseInsensitiveWhere(roomName), { id: noteId }),
	});
	if (deleted > 0) {
		log.info(`Deleted note ${noteId} from room ${roomName}`);
	}
	return deleted > 0;
}

export async function deleteAllNotes(roomName: string): Promise<void> {
	const deleted = await DbRoomNoteModel.destroy({
		where: roomNameCaseInsensitiveWhere(roomName),
	});
	if (deleted > 0) {
		log.info(`Deleted ${deleted} note(s) with room ${roomName}`);
	}
}
