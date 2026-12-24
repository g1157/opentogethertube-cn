import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Sequelize from "sequelize";
import { BehaviorOption, BufferGateMode, QueueMode, Visibility } from "ott-common/models/types.js";
import type { RoomAttributes } from "../../../models/room.js";
import { Room as DbRoom, sequelize } from "../../../models/index.js";
import { getRoomShareCardByName } from "../../../storage/room.js";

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
	overrides: Partial<Omit<RoomAttributes, "id">> = {},
): Omit<RoomAttributes, "id"> {
	return {
		name,
		title: name,
		description: "description",
		visibility: Visibility.Public,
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

describe("room share card storage projection", () => {
	beforeAll(async () => {
		await sequelize.sync({ force: true });
	});

	beforeEach(async () => {
		await DbRoom.destroy({ where: {} });
	});

	afterAll(async () => {
		await sequelize.close();
	});

	it("returns public metadata with sanitized sources and never exposes password hashes", async () => {
		await DbRoom.create(
			attributes("cinema-room", {
				title: "Friday Night",
				description: "Popcorn time",
				prevQueue: [
					{
						service: "direct",
						id: "https://media.example/film.mp4?api_key=secret-token",
						title: "Film",
					},
				],
			}),
		);
		const record = await getRoomShareCardByName("CINEMA-ROOM");
		expect(record).toMatchObject({
			name: "cinema-room",
			title: "Friday Night",
			description: "Popcorn time",
			visibility: Visibility.Public,
			hasPassword: false,
		});
		expect(record?.currentSource?.id).toBe("https://media.example/film.mp4");
		expect(JSON.stringify(record)).not.toContain("secret-token");

		await DbRoom.create(
			attributes("locked-room", {
				title: "Locked title",
				passwordHash: "stored-password-hash",
				prevQueue: [
					{
						service: "direct",
						id: "https://media.example/private.mp4?api_key=secret-token",
						title: "Private film",
					},
				],
			}),
		);
		const locked = await getRoomShareCardByName("locked-room");
		expect(locked).toMatchObject({ hasPassword: true, currentSource: null });
		expect(JSON.stringify(locked)).not.toContain("stored-password-hash");
		expect(JSON.stringify(locked)).not.toContain("secret-token");
		expect(JSON.stringify(locked)).not.toContain("Private film");
	});

	it("reports unlisted and private rooms without hiding the visibility decision", async () => {
		await DbRoom.create(
			attributes("unlisted-room", { visibility: Visibility.Unlisted, title: "Unlisted" }),
		);
		await DbRoom.create(
			attributes("private-room", { visibility: Visibility.Private, title: "Private" }),
		);
		expect(await getRoomShareCardByName("unlisted-room")).toMatchObject({
			visibility: Visibility.Unlisted,
		});
		expect(await getRoomShareCardByName("private-room")).toMatchObject({
			visibility: Visibility.Private,
		});
		expect(await getRoomShareCardByName("missing-room")).toBeNull();
	});
});
