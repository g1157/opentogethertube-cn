import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildScreeningIcs,
	downloadScreeningIcs,
	type ScreeningCalendarEvent,
} from "@/util/calendar-ics";

const UID_LINE_RE = /^UID:(.+)$/m;

const BASE_EVENT: ScreeningCalendarEvent = {
	title: "Friday Night Movie",
	roomUrl: "https://watch.example.com/room/friday-night",
	startsAt: Date.UTC(2026, 11, 25, 19, 30, 0),
};

describe("calendar-ics", () => {
	const originalCreateObjectURL = URL.createObjectURL;
	const originalRevokeObjectURL = URL.revokeObjectURL;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 11, 21, 12, 0, 0));
		vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:screening-ticket");
		vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
	});

	afterEach(() => {
		URL.createObjectURL = originalCreateObjectURL;
		URL.revokeObjectURL = originalRevokeObjectURL;
		vi.restoreAllMocks();
		vi.useRealTimers();
		document.body.innerHTML = "";
	});

	it("builds an RFC 5545 calendar invite with CRLF endings and UTC timestamps", () => {
		const ics = buildScreeningIcs(BASE_EVENT);

		expect(ics.endsWith("\r\n")).toBe(true);
		expect(ics.replaceAll("\r\n", "")).not.toContain("\n");
		expect(ics).toContain("BEGIN:VCALENDAR\r\n");
		expect(ics).toContain("VERSION:2.0\r\n");
		expect(ics).toContain("BEGIN:VEVENT\r\n");
		expect(ics).toContain("DTSTAMP:20261221T120000Z\r\n");
		expect(ics).toContain("DTSTART:20261225T193000Z\r\n");
		expect(ics).toContain("DTEND:20261225T213000Z\r\n");
		expect(ics).toContain("SUMMARY:Friday Night Movie\r\n");
		expect(ics).toContain(`URL:${BASE_EVENT.roomUrl}\r\n`);
		expect(ics).toContain("END:VEVENT\r\n");
		expect(ics).toContain("END:VCALENDAR\r\n");
	});

	it("supports custom durationMinutes and falls back to 120 minutes for invalid values", () => {
		const custom = buildScreeningIcs({ ...BASE_EVENT, durationMinutes: 90 });
		expect(custom).toContain("DTEND:20261225T210000Z\r\n");

		const invalid = buildScreeningIcs({ ...BASE_EVENT, durationMinutes: -15 });
		expect(invalid).toContain("DTEND:20261225T213000Z\r\n");
	});

	it("escapes backslashes, newlines, semicolons, and commas in text fields", () => {
		const ics = buildScreeningIcs({
			...BASE_EVENT,
			title: "Film A\\B; Part 1, Director's Cut\nLive",
			description: "Line 1; with, comma\r\nLine 2\\end",
		});

		expect(ics).toContain("SUMMARY:Film A\\\\B\\; Part 1\\, Director's Cut\\nLive\r\n");
		expect(ics).toContain(
			"DESCRIPTION:Line 1\\; with\\, comma\\nLine 2\\\\end\\nhttps://watch.example.com/room/friday-night\r\n",
		);
	});

	it("produces a deterministic UID for the same screening event", () => {
		const first = buildScreeningIcs(BASE_EVENT);
		const second = buildScreeningIcs(BASE_EVENT);
		const otherRoom = buildScreeningIcs({
			...BASE_EVENT,
			roomUrl: "https://watch.example.com/room/saturday-night",
		});

		const firstUid = first.match(UID_LINE_RE)?.[1];
		const secondUid = second.match(UID_LINE_RE)?.[1];
		const otherUid = otherRoom.match(UID_LINE_RE)?.[1];

		expect(firstUid).toBeTruthy();
		expect(firstUid).toBe(secondUid);
		expect(firstUid).not.toBe(otherUid);
	});

	it("creates a blob download link, clicks it, and cleans up resources", () => {
		const clickSpy = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => undefined);
		const appendSpy = vi.spyOn(document.body, "appendChild");

		downloadScreeningIcs(BASE_EVENT);

		expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
		const createdBlob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
		expect(createdBlob.type).toBe("text/calendar;charset=utf-8");

		const anchor = appendSpy.mock.calls[0][0] as HTMLAnchorElement;
		expect(anchor.tagName).toBe("A");
		expect(anchor.href).toBe("blob:screening-ticket");
		expect(anchor.download).toBe("screening.ics");
		expect(anchor.rel).toBe("noopener");
		expect(clickSpy).toHaveBeenCalledTimes(1);
		expect(anchor.isConnected).toBe(false);
		expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:screening-ticket");
	});

	it("honors a custom download filename", () => {
		const clickSpy = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => undefined);
		const appendSpy = vi.spyOn(document.body, "appendChild");

		downloadScreeningIcs(BASE_EVENT, "friday-night.ics");

		const anchor = appendSpy.mock.calls[0][0] as HTMLAnchorElement;
		expect(anchor.download).toBe("friday-night.ics");
		expect(clickSpy).toHaveBeenCalledTimes(1);
		expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:screening-ticket");
	});
});
