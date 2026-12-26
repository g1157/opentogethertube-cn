import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Visibility } from "ott-common/models/types.js";
import router from "../../api/room-share-card.js";
import { buildApiRouter } from "../../api.js";
import { conf } from "../../ott-config.js";
import * as rateLimit from "../../rate-limit.js";
import { Room } from "../../room.js";
import roommanager from "../../roommanager.js";
import {
	clearShareCardCachesForTests,
	getDefaultSharePng,
	getRoomShareCardPng,
	getRoomShareCardSvg,
	SHARE_METADATA_CACHE_TTL_MS,
	publicSiteOrigin,
	renderRoomShareHtml,
	renderRoomShareSvg,
	renderSpaHtml,
	resolveRoomShareInfo,
	roomNameFromPath,
	setShareCardFontProbeForTests,
} from "../../share-card.js";
import storage from "../../storage.js";
import type { RoomShareCardRecord } from "../../storage/room.js";

const INDEX_HTML = fs.readFileSync(
	fileURLToPath(new URL("../../../client/index.html", import.meta.url)),
	"utf8",
);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const app = express();
app.use("/api/room", router);

const previousRooms = roommanager.rooms;
const roomsToCancel: Room[] = [];

function makeRoom(
	name: string,
	overrides: Partial<ConstructorParameters<typeof Room>[0]> = {},
): Room {
	const room = new Room({
		name,
		title: "Cinema Night",
		description: "Watch together",
		visibility: Visibility.Public,
		isTemporary: true,
		...overrides,
	});
	room.cancelPendingPersistence();
	roomsToCancel.push(room);
	return room;
}

function storedRoom(overrides: Partial<RoomShareCardRecord> = {}): RoomShareCardRecord {
	return {
		name: "stored-room",
		title: "Stored Room",
		description: "Saved description",
		visibility: Visibility.Public,
		hasPassword: false,
		currentSource: null,
		...overrides,
	};
}

describe("share card path parsing", () => {
	it("accepts room routes under the configured base URL", () => {
		expect(roomNameFromPath("/room/Cinema", "")).toBe("Cinema");
		expect(roomNameFromPath("/rooms/Cinema/", "")).toBe("Cinema");
		expect(roomNameFromPath("/r/Cinema", "")).toBe("Cinema");
		expect(roomNameFromPath("/watch/room/Cinema", "/watch")).toBe("Cinema");
		expect(roomNameFromPath("/room/%E4%B8%AD%E6%96%87", "")).toBe("中文");
	});

	it("rejects traversal, encoded separators, malformed names and other paths", () => {
		for (const [path, base] of [
			["/room/../secret", ""],
			["/room/%2e%2e", ""],
			["/room/a%2Fb", ""],
			["/room/a.b", ""],
			["/room/a%5Cb", ""],
			["/room/%E0%A4%A", ""],
			["/room/" + "a".repeat(65), ""],
			["/watchish/room/Cinema", "/watch"],
			["/watch/help", "/watch"],
			["/help", ""],
		] as const) {
			expect(roomNameFromPath(path, base)).toBeNull();
		}
	});
});

describe("room share metadata HTML", () => {
	it("injects escaped title, description and absolute URLs for a public room", () => {
		const html = renderRoomShareHtml(INDEX_HTML, {
			roomName: "Cinema",
			siteOrigin: "https://ott.example/watch",
			info: {
				name: "Cinema",
				title: `</title><script>alert("x")</script> & 'quoted'`,
				description: "Line one\nLine two </script>",
				users: 3,
				videoTitle: "Movie <b>",
				service: "youtube",
			},
		});

		expect(html).not.toContain("<script>alert");
		expect(html).toContain("&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)");
		expect(html).toContain("&amp; &#39;quoted&#39;");
		expect(html).toContain("Line one Line two &lt;/script&gt;");
		expect(html.match(/<title>/g)).toHaveLength(1);
		expect(html).toContain(
			'<meta property="og:url" content="https://ott.example/watch/room/Cinema">',
		);
		expect(html).toContain(
			'<meta property="og:image" content="https://ott.example/watch/api/room/Cinema/og-image.png">',
		);
		expect(html).toContain('<meta property="og:image:width" content="1200">');
		expect(html).toContain('<meta property="og:image:height" content="630">');
		expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
		expect(html).not.toContain('name="robots"');
	});

	it("keeps private, unlisted and missing room metadata generic with noindex", () => {
		const html = renderRoomShareHtml(INDEX_HTML, {
			roomName: "SecretRoom",
			siteOrigin: "https://ott.example",
			info: null,
		});

		expect(html).not.toContain("Secret title");
		expect(html).toContain('<meta name="robots" content="noindex">');
		expect(html).toContain(
			'<meta property="og:image" content="https://ott.example/og-default.png">',
		);
		expect(html).toContain(
			'<meta property="og:url" content="https://ott.example/room/SecretRoom">',
		);
		expect(html).toContain(
			'<meta property="og:title" content="一起看 · OpenTogetherTube 中文版">',
		);
	});

	it("renders stored public rooms and leaves non-room routes untouched", async () => {
		const spy = vi
			.spyOn(storage, "getRoomShareCardByName")
			.mockResolvedValue(storedRoom({ name: "Cinema", title: "Friday Film" }));

		const rendered = await renderSpaHtml(INDEX_HTML, "/watch/room/Cinema", {
			baseUrl: "/watch",
			siteOrigin: "https://ott.example/watch",
		});
		expect(rendered).toContain("Friday Film · 一起看");
		expect(rendered).toContain(
			'<meta property="og:url" content="https://ott.example/watch/room/Cinema">',
		);

		const help = await renderSpaHtml(INDEX_HTML, "/watch/help", {
			baseUrl: "/watch",
			siteOrigin: "https://ott.example/watch",
		});
		expect(help).toContain(
			'<meta name="ott-public-origin" content="https://ott.example/watch">',
		);
		expect(help).not.toContain('property="og:url"');
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it("builds the canonical origin from hostname and base_url", () => {
		const hostname = conf.get("hostname");
		const baseUrl = conf.get("base_url");
		try {
			conf.set("hostname", "ott.example");
			conf.set("base_url", "/watch/");
			expect(publicSiteOrigin()).toBe("https://ott.example/watch");
			conf.set("hostname", "localhost:8080");
			conf.set("base_url", "");
			expect(publicSiteOrigin()).toBe("http://localhost:8080");
		} finally {
			conf.set("hostname", hostname);
			conf.set("base_url", baseUrl);
		}
	});
});

describe("room share metadata resolution", () => {
	beforeEach(() => {
		clearShareCardCachesForTests();
		roommanager.rooms = [];
	});

	it("uses a loaded public room and hides private or locked rooms without a database read", async () => {
		const spy = vi.spyOn(storage, "getRoomShareCardByName");
		const publicRoom = makeRoom("public-loaded", {
			title: "Friday Night",
			description: "Popcorn time",
		});
		publicRoom.currentSource = {
			service: "direct",
			id: "https://media.example/film.mp4?api_key=secret",
			title: "Film",
		};
		roommanager.rooms = [
			publicRoom,
			makeRoom("private-loaded", { visibility: Visibility.Private, title: "Hidden" }),
			makeRoom("locked-loaded", { passwordHash: "hash", title: "Locked" }),
			makeRoom("unlisted-loaded", { visibility: Visibility.Unlisted, title: "Unlisted" }),
		];

		const info = await resolveRoomShareInfo("public-loaded");
		expect(info).toEqual({
			name: "public-loaded",
			title: "Friday Night",
			description: "Popcorn time",
			users: 0,
			videoTitle: "Film",
			service: "direct",
		});
		expect(JSON.stringify(info)).not.toContain("secret");
		expect(await resolveRoomShareInfo("private-loaded")).toBeNull();
		expect(await resolveRoomShareInfo("locked-loaded")).toBeNull();
		expect(await resolveRoomShareInfo("unlisted-loaded")).toBeNull();
		expect(spy).not.toHaveBeenCalled();
	});

	it("caches stored room metadata for the TTL and refreshes after it expires", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		try {
			const spy = vi
				.spyOn(storage, "getRoomShareCardByName")
				.mockResolvedValue(storedRoom({ title: "Old title" }));
			expect((await resolveRoomShareInfo("stored-room"))?.title).toBe("Old title");
			expect((await resolveRoomShareInfo("stored-room"))?.title).toBe("Old title");
			expect(spy).toHaveBeenCalledTimes(1);

			spy.mockResolvedValue(storedRoom({ title: "New title" }));
			expect((await resolveRoomShareInfo("stored-room"))?.title).toBe("Old title");
			vi.advanceTimersByTime(SHARE_METADATA_CACHE_TTL_MS + 1);
			expect((await resolveRoomShareInfo("stored-room"))?.title).toBe("New title");
			expect(spy).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("hides stored unlisted, private and locked rooms and fails closed on storage errors", async () => {
		const spy = vi.spyOn(storage, "getRoomShareCardByName");
		spy.mockResolvedValueOnce(storedRoom({ visibility: Visibility.Unlisted }));
		expect(await resolveRoomShareInfo("stored-unlisted")).toBeNull();
		spy.mockResolvedValueOnce(storedRoom({ visibility: Visibility.Private }));
		expect(await resolveRoomShareInfo("stored-private")).toBeNull();
		spy.mockResolvedValueOnce(storedRoom({ hasPassword: true, currentSource: null }));
		expect(await resolveRoomShareInfo("stored-locked")).toBeNull();
		spy.mockRejectedValueOnce(new Error("database offline"));
		expect(await resolveRoomShareInfo("stored-error")).toBeNull();
		spy.mockResolvedValueOnce(storedRoom({ title: "Recovered" }));
		expect((await resolveRoomShareInfo("stored-error"))?.title).toBe("Recovered");
	});
});

describe("dynamic share card images", () => {
	const originalRateLimit = conf.get("rate_limit.enabled");

	beforeEach(() => {
		clearShareCardCachesForTests();
		roommanager.rooms = [];
		vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
	});

	afterEach(() => {
		conf.set("rate_limit.enabled", originalRateLimit);
		clearShareCardCachesForTests();
		setShareCardFontProbeForTests(null);
	});

	it("escapes SVG text, wraps long titles and never includes raw source URLs", () => {
		const svg = renderRoomShareSvg({
			name: "Cinema",
			title: `<script>alert("x")</script> & 'quoted'`,
			description: "",
			users: 4,
			videoTitle: "Movie <b>",
			service: "youtube",
		});
		expect(svg).not.toContain("<script>alert");
		expect(svg).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
		expect(svg).toContain("4 人在线");
		expect(svg).toContain("片源：YouTube");
		expect(svg).toContain("正在播放：Movie &lt;b&gt;");
		expect(svg).toContain('width="1200" height="630"');

		const longTitle = "很长的房间标题".repeat(12);
		const wrapped = renderRoomShareSvg({
			name: "Cinema",
			title: longTitle,
			description: "",
			users: 0,
			videoTitle: null,
			service: null,
		});
		expect(wrapped).toContain("…");
		expect(wrapped.match(/font-size="64"/g)).toHaveLength(2);
	});

	it("uses a generic SVG for non-public rooms", () => {
		const svg = renderRoomShareSvg(null);
		expect(svg).toContain("和朋友一起同步看视频");
		expect(svg).not.toContain("Secret");
	});

	it("rasterizes a cached 1200x630 PNG for public rooms", async () => {
		setShareCardFontProbeForTests(async () => true);
		const cinema = makeRoom("cinema", {
			title: "Cinema Night",
			description: "Watch together",
		});
		cinema.currentSource = {
			service: "direct",
			id: "https://media.example/film.mp4",
			title: "Film",
		};
		roommanager.rooms = [cinema];
		const first = await getRoomShareCardPng("cinema");
		const second = await getRoomShareCardPng("cinema");
		expect(first.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
		expect(second).toBe(first);

		// Verify PNG IHDR dimensions directly without depending on sharp/libvips.
		expect(first.subarray(12, 16).toString("ascii")).toBe("IHDR");
		expect(first.readUInt32BE(16)).toBe(1200);
		expect(first.readUInt32BE(20)).toBe(630);

		// Verify English locale consistency for share card SVG/PNG.
		const enSvg = await getRoomShareCardSvg("cinema", "en");
		expect(enSvg).toContain("Watch Together");
		expect(enSvg).toContain("Now playing: Film");
		expect(enSvg).toContain("Source: Direct Video");
		const enPng = await getRoomShareCardPng("cinema", "en");
		expect(enPng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
		expect(enPng.readUInt32BE(16)).toBe(1200);
		expect(enPng.readUInt32BE(20)).toBe(630);
	}, 15_000);

	it("falls back to the static default image for private rooms and missing fonts", async () => {
		const defaultPng = await getDefaultSharePng();
		expect(defaultPng.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

		roommanager.rooms = [makeRoom("secret-room", { visibility: Visibility.Private })];
		const privatePng = await getRoomShareCardPng("secret-room");
		expect(privatePng.equals(defaultPng)).toBe(true);

		setShareCardFontProbeForTests(async () => false);
		clearShareCardCachesForTests();
		setShareCardFontProbeForTests(async () => false);
		roommanager.rooms = [makeRoom("cjk-room", { title: "中文房间" })];
		const fallback = await getRoomShareCardPng("cjk-room");
		expect(fallback.equals(defaultPng)).toBe(true);

		const svg = await getRoomShareCardSvg("cjk-room");
		expect(svg).toContain("中文房间");
	});

	it("serves PNG and SVG endpoints with cache headers and rate limiting", async () => {
		roommanager.rooms = [
			makeRoom("cinema", {
				title: "Cinema <Night>",
				description: "Watch together",
			}),
		];

		const png = await request(app).get("/api/room/cinema/og-image.png").expect(200);
		expect(png.headers["content-type"]).toContain("image/png");
		expect(png.headers["cache-control"]).toBe("public, max-age=60, stale-while-revalidate=300");
		expect(Buffer.from(png.body).subarray(0, 8).equals(PNG_MAGIC)).toBe(true);

		const svg = await request(app).get("/api/room/cinema/og-image.svg").expect(200);
		expect(svg.headers["content-type"]).toContain("image/svg+xml");
		expect(svg.headers["cache-control"]).toBe("public, max-age=60, stale-while-revalidate=300");
		expect(svg.headers["content-security-policy"]).toContain("default-src 'none'");
		const svgBody = Buffer.isBuffer(svg.body) ? svg.body.toString("utf8") : svg.text;
		expect(svgBody).toContain("Cinema &lt;Night&gt;");
		expect(rateLimit.consumeRateLimitPoints).toHaveBeenCalledWith(
			expect.anything(),
			expect.stringContaining("share-card:"),
			5,
		);

		const privateResponse = await request(app)
			.get("/api/room/private-room/og-image.png")
			.expect(200);
		const defaultPng = await getDefaultSharePng();
		expect(Buffer.from(privateResponse.body).equals(defaultPng)).toBe(true);
	});

	it("serves share cards without an auth token through the full API router", async () => {
		roommanager.rooms = [makeRoom("cinema")];
		const fullApp = express();
		fullApp.use("/api", buildApiRouter());

		const response = await request(fullApp).get("/api/room/cinema/og-image.svg").expect(200);
		expect(response.headers["content-type"]).toContain("image/svg+xml");
		expect(response.headers["cache-control"]).toBe(
			"public, max-age=60, stale-while-revalidate=300",
		);
	});

	it("stops serving images when the rate limit is exhausted", async () => {
		vi.mocked(rateLimit.consumeRateLimitPoints).mockImplementation(async res => {
			res.status(429).json({ success: false });
			return false;
		});
		roommanager.rooms = [makeRoom("cinema")];
		const response = await request(app).get("/api/room/cinema/og-image.png").expect(429);
		expect(response.body.success).toBe(false);
	});
});

afterEach(() => {
	for (const room of roomsToCancel.splice(0)) {
		room.cancelPendingPersistence();
	}
	roommanager.rooms = previousRooms;
	vi.restoreAllMocks();
	clearShareCardCachesForTests();
});
