import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
	Room as DbRoom,
	SubtitleUpload as DbSubtitleUpload,
	loadModels,
} from "../../models/index.js";
import storage from "../../storage.js";
import { Room } from "../../room.js";
import type { StoredSubtitleUpload } from "../../storage/subtitle.js";
import { buildClients } from "../../redisclient.js";
import { QueueMode, Visibility } from "ott-common/models/types.js";
import {
	MAX_SUBTITLE_UPLOADS_PER_ROOM,
	cleanupOrphanSubtitleUploads,
	evictOldestUnreferencedSubtitleUploads,
} from "../../storage/subtitle.js";

const createdRoomNames: string[] = [];

describe("subtitle upload lifecycle storage", () => {
	beforeAll(async () => {
		loadModels();
		await buildClients();
	});

	afterEach(async () => {
		for (const name of createdRoomNames.splice(0)) {
			await DbSubtitleUpload.destroy({ where: { roomName: name } });
			await DbRoom.destroy({ where: { name } });
		}
	});

	it("removes only old uploads whose room is neither permanent nor online", async () => {
		const permanent = "subtitle-permanent-room";
		const online = "subtitle-online-temp-room";
		const orphan = "subtitle-orphan-temp-room";
		createdRoomNames.push(permanent, online, orphan);
		await storage.saveRoom(
			new Room({
				name: permanent,
				title: "Permanent",
				visibility: Visibility.Public,
				queueMode: QueueMode.Manual,
				isTemporary: false,
			}),
		);
		const permanentUpload = await storage.addSubtitleUpload(permanent, "vtt", "WEBVTT\n");
		const onlineUpload = await storage.addSubtitleUpload(online, "vtt", "WEBVTT\n");
		const orphanUpload = await storage.addSubtitleUpload(orphan, "vtt", "WEBVTT\n");
		const recentUpload = await storage.addSubtitleUpload(
			"subtitle-recent-orphan",
			"vtt",
			"WEBVTT\n",
		);
		createdRoomNames.push("subtitle-recent-orphan");
		const oldDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
		await DbSubtitleUpload.update(
			{ createdAt: oldDate },
			{ where: { id: [permanentUpload.id, onlineUpload.id, orphanUpload.id] }, silent: true },
		);

		const removed = await cleanupOrphanSubtitleUploads([online]);

		expect(removed).toBe(1);
		expect(await storage.getSubtitleUpload(orphanUpload.id)).toBeNull();
		expect(await storage.getSubtitleUpload(permanentUpload.id)).not.toBeNull();
		expect(await storage.getSubtitleUpload(onlineUpload.id)).not.toBeNull();
		expect(await storage.getSubtitleUpload(recentUpload.id)).not.toBeNull();
	});

	it("evicts only the oldest unreferenced uploads when a room reaches its quota", async () => {
		const room = "subtitle-quota-room";
		createdRoomNames.push(room);
		const uploads: StoredSubtitleUpload[] = [];
		for (let i = 0; i < MAX_SUBTITLE_UPLOADS_PER_ROOM; i++) {
			uploads.push(await storage.addSubtitleUpload(room, "vtt", `WEBVTT\n${i}\n`));
		}
		const referenced = new Set([uploads[0].id]);

		const removed = await evictOldestUnreferencedSubtitleUploads(room, referenced);

		expect(removed).toBe(1);
		expect(await storage.countSubtitleUploads(room)).toBe(MAX_SUBTITLE_UPLOADS_PER_ROOM - 1);
		expect(await storage.getSubtitleUpload(uploads[0].id)).not.toBeNull();
	});

	it("refuses to evict when every upload is still referenced", async () => {
		const room = "subtitle-all-referenced-room";
		createdRoomNames.push(room);
		const uploads: StoredSubtitleUpload[] = [];
		for (let i = 0; i < MAX_SUBTITLE_UPLOADS_PER_ROOM; i++) {
			uploads.push(await storage.addSubtitleUpload(room, "vtt", `WEBVTT\n${i}\n`));
		}
		const referenced = new Set(uploads.map(upload => upload.id));

		expect(await evictOldestUnreferencedSubtitleUploads(room, referenced)).toBe(0);
		expect(await storage.countSubtitleUploads(room)).toBe(MAX_SUBTITLE_UPLOADS_PER_ROOM);
	});
});
