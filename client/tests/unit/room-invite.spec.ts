import { afterEach, describe, expect, it, vi } from "vitest";
import {
	canShareInvite,
	canShareInviteData,
	configuredPublicOrigin,
	inviteLink,
	parseStartLink,
	shareInviteLink,
} from "@/util/room-invite";

const origin = "https://cinema.example";
const short = "watch.example";
const url = origin + "/room/Friday-Night?from=friend#transcript";

describe("room invitations", () => {
	it("preserves room case and excludes query strings and page fragments on every copy path", () => {
		expect(inviteLink(url, "Friday-Night")).toBe(origin + "/room/Friday-Night");
		expect(inviteLink(origin + "/r/old?from=home", "NewRoom")).toBe(origin + "/room/NewRoom");
		expect(inviteLink(url, "Friday-Night", short)).toBe("https://watch.example/Friday-Night");
	});

	it("uses the configured public origin when the page was opened through an IP or alias host", () => {
		const ipUrl = "https://150.158.143.199/room/Friday-Night?from=friend";
		expect(inviteLink(ipUrl, "Friday-Night", undefined, "https://openvideo.117911.xyz")).toBe(
			"https://openvideo.117911.xyz/room/Friday-Night",
		);
		expect(
			inviteLink(ipUrl, "Friday-Night", undefined, "https://ott.example/watch"),
		).toBe("https://ott.example/watch/room/Friday-Night");
		expect(inviteLink(ipUrl, "Friday-Night")).toBe(
			"https://150.158.143.199/room/Friday-Night",
		);
	});

	it("reads the canonical public origin from the server-injected meta tag", () => {
		document.head.innerHTML = '<meta name="ott-public-origin" content="https://ott.example/watch/">';
		expect(configuredPublicOrigin()).toBe("https://ott.example/watch");
		document.head.innerHTML = '<meta name="ott-public-origin" content="javascript:alert(1)">';
		expect(configuredPublicOrigin()).toBeUndefined();
		document.head.innerHTML = '<meta name="ott-public-origin" content="not a url">';
		expect(configuredPublicOrigin()).toBeUndefined();
		document.head.innerHTML = "";
		expect(configuredPublicOrigin()).toBeUndefined();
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

	it("supports local media URLs without forwarding an invalid room route as a video", () => {
		for (const file of ["video.mp4", "hd/stream.M3U8", "manifest.mpd", "song.ogg"]) {
			const video = origin + "/media/" + file + "?id=a%2Fb#t=3";
			expect(parseStartLink(video, origin, short)).toEqual({ video });
		}
		for (const path of [
			"/room/file.mp4",
			"/R/file.mpd",
			"/rooms/bad/movie.m3u8",
			"/api/private.mp4",
			"/rooms",
			"/help",
		]) {
			expect(parseStartLink(origin + path + "?id=abc", origin, short)).toBeNull();
		}
		expect(parseStartLink("https://watch.example/film.mp4", origin, short)).toBeNull();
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

describe("system sharing support", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("checks the actual URL when possible and still supports older share sheets", () => {
		const share = vi.fn();
		const canShare = vi.fn().mockReturnValue(false);
		vi.stubGlobal("navigator", { share, canShare });
		expect(canShareInvite(url)).toBe(false);
		expect(canShare).toHaveBeenCalledExactlyOnceWith({ url });
		canShare.mockImplementation(() => {
			throw new Error("unavailable");
		});
		expect(canShareInvite(url)).toBe(false);
		vi.stubGlobal("navigator", { share });
		expect(canShareInvite(url)).toBe(true);
		expect(canShareInvite("")).toBe(false);
		vi.stubGlobal("navigator", {});
		expect(canShareInvite(url)).toBe(false);
		expect(share).not.toHaveBeenCalled();
	});

	it("shares title, text and URL together and falls back to a URL-only payload", async () => {
		const data = { title: "Join Friday", text: "Watch together", url };
		const share = vi.fn().mockResolvedValue(undefined);
		const canShare = vi.fn((payload: ShareData) => "title" in payload);
		vi.stubGlobal("navigator", { share, canShare });
		expect(canShareInviteData(data)).toBe(true);
		await expect(shareInviteLink(data)).resolves.toBe("shared");
		expect(share).toHaveBeenLastCalledWith(data);
		expect(canShare).toHaveBeenNthCalledWith(1, data);
		expect(canShare).toHaveBeenNthCalledWith(2, data);

		canShare.mockImplementation((payload: ShareData) => !("title" in payload));
		expect(canShareInviteData(data)).toBe(true);
		await expect(shareInviteLink(data)).resolves.toBe("shared");
		expect(share).toHaveBeenLastCalledWith({ url });
	});

	it("reports cancelled, failed and unsupported system shares", async () => {
		const data = { title: "Join Friday", text: "Watch together", url };
		const share = vi
			.fn()
			.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
			.mockRejectedValueOnce(new Error("denied"));
		vi.stubGlobal("navigator", { share });
		await expect(shareInviteLink(data)).resolves.toBe("aborted");
		await expect(shareInviteLink(data)).resolves.toBe("failed");

		vi.stubGlobal("navigator", { share, canShare: () => false });
		expect(canShareInviteData(data)).toBe(false);
		await expect(shareInviteLink(data)).resolves.toBe("unsupported");
		expect(share).toHaveBeenCalledTimes(2);

		vi.stubGlobal("navigator", {});
		expect(canShareInviteData(data)).toBe(false);
		await expect(shareInviteLink(data)).resolves.toBe("unsupported");
	});
});
