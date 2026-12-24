import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Sequelize from "sequelize";
import express from "express";
import request from "supertest";
import { MAX_ROOM_LIST_QUERY_LENGTH } from "ott-common/constants.js";
import { BehaviorOption, BufferGateMode, QueueMode, Visibility } from "ott-common/models/types.js";
import router from "../../../api/room.js";
import roommanager from "../../../roommanager.js";
import * as rateLimit from "../../../rate-limit.js";
import { conf } from "../../../ott-config.js";
import type { RoomAttributes } from "../../../models/room.js";
import { Room as DbRoom, sequelize } from "../../../models/index.js";
import { getPermanentRoomList } from "../../../storage/room.js";
import { Room } from "../../../room.js";

vi.mock("../../../models/index.js", async () => {
	const actual = await vi.importActual<typeof import("../../../models/index.js")>(
		"../../../models/index.js",
	);
	const { createModel } = await import("../../../models/room.js");
	const connection = new Sequelize.Sequelize({
		dialect: "sqlite",
		storage: ":memory:",
		logging: false,
	});
	return { ...actual, sequelize: connection, Room: createModel(connection) };
});

function attributes(
	name: string,
	visibility = Visibility.Public,
	overrides: Partial<Omit<RoomAttributes, "id">> = {},
): Omit<RoomAttributes, "id"> {
	return {
		name,
		title: name,
		description: "description",
		visibility,
		queueMode: QueueMode.Manual,
		ownerId: null,
		permissions: [],
		"role-admin": [],
		"role-mod": [],
		"role-trusted": [],
		autoSkipSegmentCategories: [],
		prevQueue: null,
		restoreQueueBehavior: BehaviorOption.Always,
		enableVoteSkip: false,
		bufferGateMode: BufferGateMode.Off,
		danmakuSource: null,
		passwordHash: null,
		permissionsRevision: null,
		...overrides,
	};
}

function liveRoom(name: string, overrides: Partial<ConstructorParameters<typeof Room>[0]> = {}) {
	const room = new Room({
		name,
		title: name,
		description: "",
		visibility: Visibility.Public,
		isTemporary: true,
		...overrides,
	});
	room.cancelPendingPersistence();
	return room;
}

const app = express();
app.use("/api/room", router);
const previousRooms = roommanager.rooms;
const previousKey = conf.get("api_key");

describe("room list search and open filter", () => {
	beforeAll(async () => {
		await sequelize.sync({ force: true });
	});
	beforeEach(async () => {
		await DbRoom.destroy({ where: {} });
		roommanager.rooms = [];
		vi.spyOn(rateLimit, "consumeRateLimitPoints").mockResolvedValue(true);
		conf.set("api_key", "room-search-test-key");
	});
	afterEach(() => {
		vi.restoreAllMocks();
		roommanager.rooms = previousRooms;
		conf.set("api_key", previousKey);
	});
	afterAll(async () => {
		await sequelize.close();
	});

	it("matches saved rooms by name, title and description case-insensitively", async () => {
		await DbRoom.create(
			attributes("alpha-name", Visibility.Public, {
				title: "Weekend Cinema",
				description: "quiet room",
			}),
		);
		await DbRoom.create(
			attributes("beta-room", Visibility.Public, {
				title: "Alpha Title",
				description: "unrelated",
			}),
		);
		await DbRoom.create(
			attributes("gamma-room", Visibility.Public, {
				title: "Other",
				description: "Family CINEMA description",
			}),
		);
		await DbRoom.create(attributes("delta-room"));

		const byName = await request(app).get("/api/room/list").query({ q: "ALPHA" }).expect(200);
		expect(byName.body.map((row: { name: string }) => row.name)).toEqual([
			"alpha-name",
			"beta-room",
		]);

		const byTitle = await request(app)
			.get("/api/room/list")
			.query({ q: "  weekend  " })
			.expect(200);
		expect(byTitle.body.map((row: { name: string }) => row.name)).toEqual(["alpha-name"]);

		const byDescription = await request(app)
			.get("/api/room/list")
			.query({ q: "family cinema" })
			.expect(200);
		expect(byDescription.body.map((row: { name: string }) => row.name)).toEqual(["gamma-room"]);

		const combined = await request(app)
			.get("/api/room/list")
			.query({ q: "cinema" })
			.expect(200);
		expect(combined.body.map((row: { name: string }) => row.name)).toEqual([
			"alpha-name",
			"gamma-room",
		]);
	});

	it("treats LIKE wildcards and escape characters literally", async () => {
		for (const [name, title] of [
			["percent-target", "percent%room"],
			["percent-decoy", "percentxroom"],
			["under-target", "under_score"],
			["under-decoy", "underxscore"],
			["bang-target", "bang!room"],
			["bang-decoy", "bangxroom"],
			["slash-target", "slash\\room"],
			["slash-decoy", "slashxroom"],
		]) {
			await DbRoom.create(attributes(name, Visibility.Public, { title }));
		}

		for (const [query, expected] of [
			["percent%", "percent-target"],
			["under_", "under-target"],
			["bang!", "bang-target"],
			["slash\\", "slash-target"],
		]) {
			const response = await request(app)
				.get("/api/room/list")
				.query({ q: query })
				.expect(200);
			expect(response.body.map((row: { name: string }) => row.name)).toEqual([expected]);
		}
	});

	it("applies visibility rules and open=1 to saved and live rooms", async () => {
		await DbRoom.create(attributes("open-public"));
		await DbRoom.create(
			attributes("locked-public", Visibility.Public, { passwordHash: "hash" }),
		);
		await DbRoom.create(attributes("hidden-unlisted", Visibility.Unlisted));
		await DbRoom.create(attributes("private-room", Visibility.Private));
		roommanager.rooms = [
			liveRoom("live-locked", { passwordHash: "hash" }),
			liveRoom("live-unlisted", { visibility: Visibility.Unlisted }),
			liveRoom("live-open"),
		];

		const publicList = await request(app).get("/api/room/list").expect(200);
		expect(publicList.body.map((row: { name: string }) => row.name)).toEqual([
			"live-locked",
			"live-open",
			"locked-public",
			"open-public",
		]);

		const openList = await request(app).get("/api/room/list").query({ open: "1" }).expect(200);
		expect(openList.body.map((row: { name: string }) => row.name)).toEqual([
			"live-open",
			"open-public",
		]);

		const openZero = await request(app).get("/api/room/list").query({ open: "0" }).expect(200);
		expect(openZero.body.map((row: { name: string }) => row.name)).toEqual([
			"live-locked",
			"live-open",
			"locked-public",
			"open-public",
		]);

		const management = await request(app)
			.get("/api/room/list")
			.set("apikey", "room-search-test-key")
			.expect(200);
		expect(management.body.map((row: { name: string }) => row.name)).toEqual([
			"hidden-unlisted",
			"live-locked",
			"live-open",
			"live-unlisted",
			"locked-public",
			"open-public",
			"private-room",
		]);

		const managementOpen = await request(app)
			.get("/api/room/list")
			.query({ open: "1" })
			.set("apikey", "room-search-test-key")
			.expect(200);
		expect(managementOpen.body.map((row: { name: string }) => row.name)).toEqual([
			"live-open",
			"open-public",
		]);

		const combined = await request(app)
			.get("/api/room/list")
			.query({ q: "locked", open: "1" })
			.expect(200);
		expect(combined.body).toEqual([]);
	});

	it("merges matching live and saved rooms and paginates without duplicates", async () => {
		for (const name of ["space-alpha", "space-bravo", "space-charlie", "space-delta"]) {
			await DbRoom.create(attributes(name));
		}
		await DbRoom.create(attributes("other-saved"));
		roommanager.rooms = [
			liveRoom("space-bravo", { title: "Overlapping live title" }),
			liveRoom("space-live", {
				title: "Live Only",
				description: "Only space in description",
			}),
			liveRoom("other-live", { title: "Other live" }),
		];

		const first = await request(app)
			.get("/api/room/list")
			.query({ q: "space", limit: "2", offset: "0" })
			.expect(200);
		expect(first.body.map((row: { name: string }) => row.name)).toEqual([
			"space-alpha",
			"space-bravo",
		]);

		const second = await request(app)
			.get("/api/room/list")
			.query({ q: "space", limit: "2", offset: "2" })
			.expect(200);
		expect(second.body.map((row: { name: string }) => row.name)).toEqual([
			"space-charlie",
			"space-delta",
		]);

		const third = await request(app)
			.get("/api/room/list")
			.query({ q: "space", limit: "2", offset: "4" })
			.expect(200);
		expect(third.body.map((row: { name: string }) => row.name)).toEqual(["space-live"]);
	});

	it("filters open-names by query and rechecks live room settings", async () => {
		await DbRoom.create(attributes("open-one", Visibility.Public, { title: "Open Cinema" }));
		await DbRoom.create(
			attributes("open-two", Visibility.Public, { title: "Open Cinema Two" }),
		);
		await DbRoom.create(
			attributes("locked-one", Visibility.Public, {
				title: "Open Cinema Locked",
				passwordHash: "hash",
			}),
		);
		await DbRoom.create(
			attributes("hidden-one", Visibility.Unlisted, { title: "Open Cinema Hidden" }),
		);
		await DbRoom.create(attributes("other-one", Visibility.Public, { title: "Other" }));
		roommanager.rooms = [
			liveRoom("open-two", {
				title: "Changed",
				isTemporary: false,
				visibility: Visibility.Public,
			}),
		];

		const cinema = await request(app)
			.get("/api/room/list")
			.query({ view: "open-names", q: "CINEMA" })
			.expect(200);
		expect(cinema.body).toEqual({ names: ["open-one"], nextOffset: null });

		const locked = await request(app)
			.get("/api/room/list")
			.query({ view: "open-names", q: "locked" })
			.expect(200);
		expect(locked.body).toEqual({ names: [], nextOffset: null });

		const hidden = await request(app)
			.get("/api/room/list")
			.query({ view: "open-names", q: "hidden" })
			.expect(200);
		expect(hidden.body).toEqual({ names: [], nextOffset: null });

		const other = await request(app)
			.get("/api/room/list")
			.query({ view: "open-names", q: "other" })
			.expect(200);
		expect(other.body).toEqual({ names: ["other-one"], nextOffset: null });
	});

	it("rejects malformed or oversized search parameters before reading storage", async () => {
		const find = vi.spyOn(DbRoom, "findAll");
		await request(app)
			.get("/api/room/list")
			.query({ q: "x".repeat(MAX_ROOM_LIST_QUERY_LENGTH + 1) })
			.expect(400);
		await request(app).get("/api/room/list?q=a&q=b").expect(400);
		await request(app).get("/api/room/list?q[foo]=bar").expect(400);
		for (const open of ["2", "true", "-1"]) {
			await request(app).get("/api/room/list").query({ open }).expect(400);
		}
		expect(find).not.toHaveBeenCalled();
		expect(rateLimit.consumeRateLimitPoints).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			5,
		);

		await request(app)
			.get("/api/room/list")
			.query({ q: "x".repeat(MAX_ROOM_LIST_QUERY_LENGTH) })
			.expect(200);
		await request(app)
			.get("/api/room/list")
			.query({ q: " ".repeat(MAX_ROOM_LIST_QUERY_LENGTH + 1) })
			.expect(200);
	});

	it("keeps open-only cache pages separate and does not cache searches", async () => {
		await DbRoom.create(attributes("open-cache"));
		await DbRoom.create(
			attributes("locked-cache", Visibility.Public, { passwordHash: "hash" }),
		);
		const find = vi.spyOn(DbRoom, "findAll");

		const open = await getPermanentRoomList(false, 10, 0, [], { open: true });
		expect(open.map(room => room.name)).toEqual(["open-cache"]);
		const all = await getPermanentRoomList(false, 10, 0);
		expect(all.map(room => room.name)).toEqual(["locked-cache", "open-cache"]);
		expect(find).toHaveBeenCalledTimes(2);

		expect(
			(await getPermanentRoomList(false, 10, 0, [], { q: " OPEN " })).map(room => room.name),
		).toEqual(["open-cache"]);
		await getPermanentRoomList(false, 10, 0, [], { q: " open " });
		expect(find).toHaveBeenCalledTimes(4);

		expect(await getPermanentRoomList(false, 10, 0, [], { open: true })).toHaveLength(1);
		expect(find).toHaveBeenCalledTimes(4);
	});
});
