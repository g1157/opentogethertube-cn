export interface ScreeningCalendarEvent {
	title: string;
	roomUrl: string;
	startsAt: number;
	durationMinutes?: number;
	description?: string;
}

const DEFAULT_DURATION_MINUTES = 120;
const BACKSLASH_PATTERN = /\\/g;
const NEWLINE_PATTERN = /\r\n|\r|\n/g;
const SEMICOLON_PATTERN = /;/g;
const COMMA_PATTERN = /,/g;
const ICS_TIMESTAMP_PUNCTUATION = /[-:]/g;
const ICS_MILLISECONDS = /\.\d{3}Z$/;

function escapeIcsText(value: string): string {
	return value
		.replace(BACKSLASH_PATTERN, "\\\\")
		.replace(NEWLINE_PATTERN, "\\n")
		.replace(SEMICOLON_PATTERN, "\\;")
		.replace(COMMA_PATTERN, "\\,");
}

function formatIcsUtc(timestamp: number): string {
	return new Date(timestamp)
		.toISOString()
		.replace(ICS_TIMESTAMP_PUNCTUATION, "")
		.replace(ICS_MILLISECONDS, "Z");
}

function deterministicHash(input: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		hash ^= input.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

function resolveDurationMinutes(durationMinutes?: number): number {
	if (
		typeof durationMinutes === "number" &&
		Number.isFinite(durationMinutes) &&
		durationMinutes > 0
	) {
		return durationMinutes;
	}
	return DEFAULT_DURATION_MINUTES;
}

export function buildScreeningIcs(event: ScreeningCalendarEvent): string {
	const durationMs = resolveDurationMinutes(event.durationMinutes) * 60_000;
	const uid = `ott-screening-${event.startsAt}-${deterministicHash(event.roomUrl)}@opentogethertube`;
	const description = [event.description?.trim(), event.roomUrl].filter(Boolean).join("\n");
	const safeUrl = event.roomUrl.replace(NEWLINE_PATTERN, "");

	const lines = [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//OpenTogetherTube//Screening Ticket//EN",
		"CALSCALE:GREGORIAN",
		"METHOD:PUBLISH",
		"BEGIN:VEVENT",
		`UID:${uid}`,
		`DTSTAMP:${formatIcsUtc(Date.now())}`,
		`DTSTART:${formatIcsUtc(event.startsAt)}`,
		`DTEND:${formatIcsUtc(event.startsAt + durationMs)}`,
		`SUMMARY:${escapeIcsText(event.title)}`,
		`DESCRIPTION:${escapeIcsText(description)}`,
		`URL:${safeUrl}`,
		"END:VEVENT",
		"END:VCALENDAR",
	];

	return `${lines.join("\r\n")}\r\n`;
}

export function downloadScreeningIcs(
	event: ScreeningCalendarEvent,
	filename = "screening.ics",
): void {
	const icsContent = buildScreeningIcs(event);
	const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.rel = "noopener";
	try {
		document.body.appendChild(link);
		link.click();
	} finally {
		link.remove();
		URL.revokeObjectURL(url);
	}
}
