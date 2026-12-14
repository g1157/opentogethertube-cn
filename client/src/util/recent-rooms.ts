import { Visibility } from "ott-common/models/types";
import { MAX_SEEK_SECONDS } from "ott-common/constants";

/**
 * The rooms this browser has been in.
 *
 * A temporary room disappears as soon as the last viewer leaves, and a guest has no account
 * to look it up with. Remembering it locally is the only thing that lets the invited person
 * come back on their own — which is the whole point of the "next time" idea. Nothing here is
 * sent to the server; it is a note to self, not a profile.
 */

export interface RecentRoom {
	name: string;
	/** The room title at the time it was last seen, so the list can be readable. */
	title: string;
	/** Whether the room will still exist when everyone has left. */
	permanent: boolean;
	/** Last explicit bookmark for this room's active source. Never the media URL or note text. */
	position?: number;
	startsAt?: number;
	/** Milliseconds since the epoch. */
	lastSeen: number;
}

export const RECENT_ROOMS_KEY = "ott:recent-rooms";
const MAX_ENTRIES = 6;

/** What a previous version of this file may have written; every field is still suspect. */
interface StoredRoom {
	name: string;
	title?: unknown;
	permanent?: unknown;
	position?: unknown;
	startsAt?: unknown;
	lastSeen: number;
}

function storage(): Storage | null {
	try {
		// Private mode throws on access in some browsers instead of returning null.
		return window.localStorage;
	} catch {
		return null;
	}
}

export function listRecentRooms(): RecentRoom[] {
	const store = storage();
	if (!store) {
		return [];
	}
	try {
		const raw = store.getItem(RECENT_ROOMS_KEY);
		if (!raw) {
			return [];
		}
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			return [];
		}
		return parsed
			.filter(
				(entry): entry is StoredRoom =>
					typeof entry === "object" &&
					entry !== null &&
					typeof (entry as StoredRoom).name === "string" &&
					Number.isFinite((entry as StoredRoom).lastSeen),
			)
			.map(entry => ({
				name: entry.name,
				title: typeof entry.title === "string" ? entry.title : "",
				permanent: entry.permanent === true,
				lastSeen: entry.lastSeen,
				...(entry.permanent === true && summary(entry.position, entry.startsAt)),
			}))
			.sort((a, b) => b.lastSeen - a.lastSeen)
			.slice(0, MAX_ENTRIES);
	} catch {
		return [];
	}
}

function summary(position: unknown, startsAt: unknown) {
	return {
		...(typeof position === "number" &&
			position >= 0 &&
			position <= MAX_SEEK_SECONDS && { position }),
		...(typeof startsAt === "number" &&
			startsAt > Date.now() &&
			Number.isFinite(new Date(startsAt).getTime()) && { startsAt }),
	};
}

interface RoomPrivacy {
	isTemporary: boolean;
	visibility?: Visibility;
	hasPassword?: boolean;
}

/** Do not infer an open room from missing fields on an older server. */
export function canRememberMoments(room: RoomPrivacy) {
	return (
		!room.isTemporary &&
		room.hasPassword === false &&
		(room.visibility === Visibility.Unlisted || room.visibility === Visibility.Public)
	);
}

export function rememberRoom(
	room: RoomPrivacy & {
		name: string;
		title?: string;
		position?: number;
		startsAt?: number;
	},
): void {
	const store = storage();
	if (!store || !room.name) {
		return;
	}
	const entry: RecentRoom = {
		name: room.name,
		title: room.title ?? "",
		permanent: !room.isTemporary,
		lastSeen: Date.now(),
		...(canRememberMoments(room) && summary(room.position, room.startsAt)),
	};
	writeRooms(store, [entry, ...listRecentRooms().filter(item => item.name !== entry.name)]);
}

function writeRooms(store: Storage, rooms: RecentRoom[]): boolean {
	try {
		store.setItem(RECENT_ROOMS_KEY, JSON.stringify(rooms.slice(0, MAX_ENTRIES)));
		return true;
	} catch {
		// Quota or a locked-down browser: the list is a convenience, never a requirement.
		return false;
	}
}

export function forgetRoom(name: string): boolean {
	const store = storage();
	return (
		!!store &&
		writeRooms(
			store,
			listRecentRooms().filter(item => item.name !== name),
		)
	);
}

/** Preserve the original visit date and never overwrite a newer visit in another tab. */
export function restoreRecentRoom(room: RecentRoom) {
	const store = storage();
	const rooms = listRecentRooms();
	if (store && !rooms.some(item => item.name === room.name)) {
		rooms.push(room);
		writeRooms(
			store,
			rooms.sort((a, b) => b.lastSeen - a.lastSeen),
		);
	}
}
