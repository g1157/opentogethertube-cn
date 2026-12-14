import type { RoomNote } from "ott-common/models/messages";
import { MAX_SEEK_SECONDS } from "ott-common/constants";
import type { QueueItem } from "ott-common/models/video";

export function latestBookmark(notes: RoomNote[], source?: string | null) {
	if (!source) {
		return undefined;
	}
	for (let i = notes.length - 1; i >= 0; i--) {
		const mark = notes[i].moment?.bookmark;
		if (mark?.source === source) {
			return mark;
		}
	}
	return undefined;
}

/** Overdue screenings stay in note history. The next one may have been scheduled first. */
export function nextScreening(notes: RoomNote[], now: number) {
	let next: RoomNote | undefined;
	for (const note of notes) {
		const start = note.moment?.startsAt;
		if (start && start > now && start < (next?.moment?.startsAt ?? Infinity)) {
			next = note;
		}
	}
	return next;
}

export function canBookmark(video: QueueItem | null, position: number): boolean {
	return (
		!!video?.id &&
		!video.isLive &&
		position >= 0 &&
		position <= MAX_SEEK_SECONDS &&
		position < Math.min(video.endAt || Infinity, video.length || Infinity)
	);
}

export function screeningTime(time: number, locale: string) {
	return new Date(time).toLocaleString(locale, {
		year: new Date(time).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
		month: "short",
		day: "numeric",
		weekday: "short",
		hour: "2-digit",
		minute: "2-digit",
	});
}

/** datetime-local has no timezone. Check the round trip to catch a skipped DST hour. */
export function parseScreeningTime(input: string, now: number): number | null {
	const date = new Date(input);
	if (!Number.isFinite(date.getTime()) || date.getTime() <= now) {
		return null;
	}
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
	if (local.toISOString().slice(0, 16) !== input) {
		return null;
	}
	return date.getTime();
}
