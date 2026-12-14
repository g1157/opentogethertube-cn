import { describe, expect, it } from "vitest";
import { inviteLink, parseStartLink } from "@/util/room-invite";

const origin = "https://cinema.example";
const short = "watch.example";
const url = origin + "/room/Friday-Night?from=friend#transcript";

describe("room invitations", () => {
	it("preserves room case and excludes query strings and page fragments on every copy path", () => {
		expect(inviteLink(url, "Friday-Night")).toBe(origin + "/room/Friday-Night");
		expect(inviteLink(url, "Friday-Night", short)).toBe("https://watch.example/Friday-Night");
	});

	it("understands the full route, aliases and the configured short host", () => {
		for (const link of [
			url,
			origin + "/r/Friday-Night/",
			origin + "/rooms/Friday%2DNight",
			"https://watch.example/Friday-Night",
		]) {
			expect(parseStartLink(link, origin, short)).toEqual({ room: "Friday-Night" });
		}
	});

	it("keeps external video links intact and never mistakes lookalikes for local invitations", () => {
		for (const video of [
			"https://watch.example.other/room/hello",
			"https://movie.example/film.mp4?ticket=ABC%2F123#t=2",
		]) {
			expect(parseStartLink(" " + video + " ", origin, short)).toEqual({ video });
		}
	});

	it("rejects unrouteable and malformed values", () => {
		for (const value of [
			"file:///video",
			"oops",
			origin + "/room/",
			origin + "/r/x%2Fy",
			origin + "/r/%EF",
			origin + "/room/" + "x".repeat(65),
			"https://watch.example/a/b",
		]) {
			expect(parseStartLink(value, origin, short)).toBeNull();
		}
	});
});
