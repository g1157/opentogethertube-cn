import { Sequelize } from "sequelize";
import { RoomNote as DbRoomNoteModel } from "../models/index.js";
import { getLogger } from "../logger.js";
import type { RoomMoment, RoomNote } from "ott-common/models/messages.js";
import type { MediaLabel } from "ott-common/media-label.js";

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
	authorIsLoggedIn = false,
): Promise<RoomNote> {
	const note = await DbRoomNoteModel.create({
		roomName,
		authorName,
		authorId,
		authorIsLoggedIn,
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

/**
 * A source replacement changes the room's bookmark fingerprint. Move existing bookmarks to
 * the new fingerprint so they stay usable; returns how many notes were touched.
 */
export async function migrateBookmarkSource(
	roomName: string,
	oldSource: string,
	newSource: string,
	media?: MediaLabel,
): Promise<number> {
	if (oldSource === newSource) {
		return 0;
	}
	const notes = await DbRoomNoteModel.findAll({
		where: roomNameCaseInsensitiveWhere(roomName),
	});
	let changed = 0;
	for (const note of notes) {
		const bookmark = note.moment?.bookmark;
		if (!bookmark || bookmark.source !== oldSource) {
			continue;
		}
		const moment: RoomMoment = {
			...note.moment,
			bookmark: {
				...bookmark,
				source: newSource,
				...(media !== undefined ? { media } : {}),
			},
		};
		await note.update({ moment });
		changed++;
	}
	if (changed > 0) {
		log.info(`Migrated ${changed} bookmark(s) in room ${roomName} to a replaced source`);
	}
	return changed;
}
