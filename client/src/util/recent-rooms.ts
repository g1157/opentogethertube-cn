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
	/** Milliseconds since the epoch. */
	lastSeen: number;
}

const STORAGE_KEY = "ott:recent-rooms";
const MAX_ENTRIES = 6;

/** What a previous version of this file may have written; every field is still suspect. */
interface StoredRoom {
	name: string;
	title?: unknown;
	permanent?: unknown;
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
		const raw = store.getItem(STORAGE_KEY);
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
					typeof (entry as StoredRoom).lastSeen === "number",
			)
			.map(entry => ({
				name: entry.name,
				title: typeof entry.title === "string" ? entry.title : "",
				permanent: entry.permanent === true,
				lastSeen: entry.lastSeen,
			}))
			.sort((a, b) => b.lastSeen - a.lastSeen);
	} catch {
		return [];
	}
}

export function rememberRoom(room: { name: string; title?: string; isTemporary: boolean }): void {
	const store = storage();
	if (!store || !room.name) {
		return;
	}
	const entry: RecentRoom = {
		name: room.name,
		title: room.title ?? "",
		permanent: !room.isTemporary,
		lastSeen: Date.now(),
	};
	const others = listRecentRooms().filter(item => item.name !== entry.name);
	const next = [entry, ...others].slice(0, MAX_ENTRIES);
	try {
		store.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// Quota or a locked-down browser: the list is a convenience, never a requirement.
	}
}

export function forgetRoom(name: string): void {
	const store = storage();
	if (!store) {
		return;
	}
	const next = listRecentRooms().filter(item => item.name !== name);
	try {
		store.setItem(STORAGE_KEY, JSON.stringify(next));
	} catch {
		// See rememberRoom.
	}
}
