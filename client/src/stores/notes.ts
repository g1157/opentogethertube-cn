import { defineStore } from "pinia";
import type { RoomNote, ServerMessageNotes } from "ott-common/models/messages";
import { MAX_NOTES_PER_ROOM, MAX_NOTE_LENGTH } from "ott-common/constants";

export interface NotesState {
	notes: RoomNote[];
	maxNotes: number;
	maxLength: number;
}

/**
 * Notes live in the store (not in the panel component) so the tab badge can show the
 * count while the panel is closed.
 */
export const useNotesStore = defineStore("notes", {
	state: (): NotesState => ({
		notes: [],
		maxNotes: MAX_NOTES_PER_ROOM,
		maxLength: MAX_NOTE_LENGTH,
	}),
	actions: {
		setNotes(message: ServerMessageNotes) {
			this.notes = message.notes;
			this.maxNotes = message.maxNotes;
			this.maxLength = message.maxLength;
		},
		/** Leaving a room must not leave its notes visible in the next one. */
		clear() {
			this.notes = [];
		},
	},
});
