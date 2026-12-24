import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_MAX_QUEUE_IMPORT_LINES,
	DEFAULT_MAX_QUEUE_ITEMS,
	HARD_MAX_QUEUE_ITEMS,
} from "ott-common/constants.js";
import { Role } from "ott-common/models/types.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import { InvalidTokenException, PermissionDeniedException } from "ott-common/exceptions.js";
import { conf, getRoomQueueLimits } from "../../ott-config.js";
import { Room, RoomUser } from "../../room.js";
import { VideoQueue } from "../../videoqueue.js";
import tokens from "../../auth/tokens.js";
import InfoExtract from "../../infoextractor.js";
import { BadApiArgumentException } from "../../exceptions.js";

const OWNER = { id: 7101, username: "owner" } as any;
const QUEUE_1000_EMPTY_RE = /cannot hold more than 1000 items \(0 remaining\)/;
const QUEUE_3_EMPTY_RE = /cannot hold more than 3 items \(0 remaining\)/;
const QUEUE_10_FULL_RE = /cannot hold more than 10 items \(10 remaining\)/;

function video(id: string) {
	return { service: "direct" as const, id, title: id, length: 10 };
}

describe("room queue limits", () => {
	const rooms: Room[] = [];
	const originalMaxItems = conf.get("room.max_queue_items");
	const originalImportLines = conf.get("room.max_queue_import_lines");

	beforeEach(() => {
		conf.set("room.max_queue_items", originalMaxItems);
		conf.set("room.max_queue_import_lines", originalImportLines);
	});

	afterEach(async () => {
		conf.set("room.max_queue_items", originalMaxItems);
		conf.set("room.max_queue_import_lines", originalImportLines);
		vi.restoreAllMocks();
		for (const room of rooms.splice(0)) {
			await room.onBeforeUnload();
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
		}
	});

	function createRoom(name: string): Room {
		const room = new Room({ name, isTemporary: true, owner: OWNER });
		rooms.push(room);
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		return room;
	}

	function ownerContext() {
		return { username: "owner", role: Role.Owner, clientId: "owner-client" };
	}

	it("defaults to 200 items and 200 import lines", () => {
		expect(getRoomQueueLimits()).toEqual({
			maxQueueItems: DEFAULT_MAX_QUEUE_ITEMS,
			maxQueueImportLines: DEFAULT_MAX_QUEUE_IMPORT_LINES,
		});
		expect(DEFAULT_MAX_QUEUE_ITEMS).toBe(200);
		expect(DEFAULT_MAX_QUEUE_IMPORT_LINES).toBe(200);
	});

	it("rejects out-of-range configured limits during validation", () => {
		for (const [key, bad] of [
			["room.max_queue_items", 0],
			["room.max_queue_items", -1],
			["room.max_queue_items", HARD_MAX_QUEUE_ITEMS + 1],
			["room.max_queue_import_lines", 0],
			["room.max_queue_import_lines", 2001],
		] as const) {
			conf.set(key, bad);
			expect(() => conf.validate(), `${key}=${bad}`).toThrow();
			conf.set(key, key === "room.max_queue_items" ? originalMaxItems : originalImportLines);
		}
	});

	it("clamps the effective import line limit to the queue capacity", () => {
		conf.set("room.max_queue_items", 100);
		conf.set("room.max_queue_import_lines", 200);
		expect(getRoomQueueLimits()).toEqual({
			maxQueueItems: 100,
			maxQueueImportLines: 100,
		});

		conf.set("room.max_queue_items", 1000);
		conf.set("room.max_queue_import_lines", 200);
		expect(getRoomQueueLimits()).toEqual({
			maxQueueItems: 1000,
			maxQueueImportLines: 200,
		});

		// Direct out-of-range writes are clamped defensively even without startup validation.
		conf.set("room.max_queue_items", 0);
		expect(getRoomQueueLimits().maxQueueItems).toBe(1);
	});

	it("lets a VideoQueue use a configured cap and reports the remaining capacity", async () => {
		const queue = new VideoQueue([], 1000);
		await queue.enqueue(...Array.from({ length: 1000 }, (_, i) => video(`v-${i}.mp4`)));
		expect(queue.length).toBe(1000);

		await expect(queue.enqueue(video("overflow.mp4"))).rejects.toThrow(QUEUE_1000_EMPTY_RE);

		const small = new VideoQueue([video("a.mp4"), video("b.mp4")], 3);
		await expect(small.insert(video("c.mp4"), 1)).resolves.toBeUndefined();
		await expect(small.pushTop(video("d.mp4"), video("e.mp4"))).rejects.toThrow(
			QUEUE_3_EMPTY_RE,
		);
		expect(small.maxItems).toBe(3);
	});

	it("applies the configured cap to a new room and its queue admission", async () => {
		conf.set("room.max_queue_items", 3);
		const room = createRoom("limit-room-3");
		expect(room.maxQueueItems).toBe(3);
		expect(room.queue.maxItems).toBe(3);

		const getInfo = vi
			.spyOn(InfoExtract, "getVideoInfo")
			.mockImplementation(async (service, id) => ({
				service,
				id,
				title: id,
				length: 10,
			}));

		for (let i = 0; i < 3; i++) {
			await room.processRequest(
				{
					type: RoomRequestType.AddRequest,
					video: { service: "direct", id: `item-${i}.mp4` },
				},
				ownerContext(),
			);
		}
		expect(room.queue.length).toBe(3);

		await expect(
			room.processRequest(
				{
					type: RoomRequestType.AddRequest,
					video: { service: "direct", id: "item-4.mp4" },
				},
				ownerContext(),
			),
		).rejects.toThrow(QUEUE_3_EMPTY_RE);
		expect(getInfo).toHaveBeenCalledTimes(3);
		expect(room.queue.length).toBe(3);
	});

	it("accepts a 1000-item room queue and rejects the 1001st", async () => {
		conf.set("room.max_queue_items", 1000);
		const room = createRoom("limit-room-1000");
		await room.queue.enqueue(
			...Array.from({ length: 1000 }, (_, i) => video(`queued-${i}.mp4`)),
		);
		expect(room.queue.length).toBe(1000);

		vi.spyOn(InfoExtract, "getVideoInfo").mockResolvedValue(video("overflow.mp4"));
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.AddRequest,
					video: { service: "direct", id: "overflow.mp4" },
				},
				ownerContext(),
			),
		).rejects.toThrow(QUEUE_1000_EMPTY_RE);
		expect(room.queue.length).toBe(1000);
	});

	it("rejects batches over 50 and keeps room capacity errors explicit", async () => {
		conf.set("room.max_queue_items", 10);
		const room = createRoom("limit-room-batch");
		const videos = Array.from({ length: 51 }, (_, i) => ({
			service: "direct" as const,
			id: `batch-${i}.mp4`,
		}));
		await expect(
			room.processRequest({ type: RoomRequestType.AddRequest, videos }, ownerContext()),
		).rejects.toBeInstanceOf(BadApiArgumentException);
		expect(room.queue.length).toBe(0);

		await expect(
			room.processRequest(
				{
					type: RoomRequestType.AddRequest,
					videos: videos.slice(0, 11),
				},
				ownerContext(),
			),
		).rejects.toThrow(QUEUE_10_FULL_RE);
	});

	it("turns missing and expired tokens into auth exceptions, not generic errors", async () => {
		const room = createRoom("limit-room-auth");
		const guest = new RoomUser("guest-client", "guest-token");
		guest.unregisteredUsername = "guest";
		room.realusers.push(guest);

		await expect(room.deriveRequestContext({ token: undefined as any })).rejects.toThrow(
			InvalidTokenException,
		);

		const getSessionInfo = vi
			.spyOn(tokens, "getSessionInfo")
			.mockRejectedValue(new Error("No session info found"));
		await expect(room.deriveRequestContext({ token: "expired-token" })).rejects.toThrow(
			InvalidTokenException,
		);

		getSessionInfo.mockResolvedValue({ isLoggedIn: false, username: "guest" });
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.ApplySettingsRequest,
					settings: { title: "forbidden change" },
				},
				{ username: "guest", role: Role.UnregisteredUser },
			),
		).rejects.toThrow(PermissionDeniedException);
	});
});
