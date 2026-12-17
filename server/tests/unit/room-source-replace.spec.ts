import { beforeEach, describe, expect, it, vi } from "vitest";
import { Room, RoomUser } from "../../room.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import { Role } from "ott-common/models/types.js";
import permissions from "ott-common/permissions.js";
import storage from "../../storage.js";
import { conf } from "../../ott-config.js";
import { VideoAlreadyQueuedException } from "../../exceptions.js";

const CTX = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
const PERMISSION_DENIED = /Permission denied/;

function makeRoom(): Room {
	const room = new Room({ name: "test-replace", isTemporary: false });
	const user = new RoomUser("user", "a");
	user.unregisteredUsername = "tester";
	room.realusers = [user];
	room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["*"]));
	vi.spyOn(room, "publish").mockResolvedValue(undefined);
	vi.spyOn(storage, "listNotes").mockResolvedValue([]);
	vi.spyOn(storage, "countNotes").mockResolvedValue(0);
	vi.spyOn(storage, "migrateBookmarkSource").mockResolvedValue(0);
	return room;
}

const OLD_SOURCE = {
	service: "hls" as const,
	id: "https://cdn.example/old.m3u8",
	title: "Episode 1",
	length: 100,
	mime: "application/x-mpegURL",
};
const NEW_SOURCE = {
	service: "hls" as const,
	id: "https://cdn.example/new.m3u8",
	title: "Episode 1",
	length: 120,
	mime: "application/x-mpegURL",
};

describe("queue source replacement", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("replaces the current source in place, keeps its position, and migrates bookmarks", async () => {
		const room = makeRoom();
		room.currentSource = { ...OLD_SOURCE };
		room.playbackPosition = 42;
		const oldBookmarkSource = room.bookmarkSource!;
		vi.mocked(storage.migrateBookmarkSource).mockResolvedValue(1);

		await room.processRequest(
			{
				type: RoomRequestType.UpdateQueueItemRequest,
				video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
				update: {
					source: {
						service: NEW_SOURCE.service,
						id: NEW_SOURCE.id,
						metadata: {
							title: NEW_SOURCE.title,
							mime: NEW_SOURCE.mime,
							length: NEW_SOURCE.length,
						},
					},
				},
			},
			CTX,
		);

		expect(room.currentSource?.id).toBe(NEW_SOURCE.id);
		expect(room.currentSource?.length).toBe(NEW_SOURCE.length);
		expect(room.playbackPosition).toBe(42);
		const newBookmarkSource = room.bookmarkSource!;
		expect(newBookmarkSource).not.toBe(oldBookmarkSource);
		expect(storage.migrateBookmarkSource).toHaveBeenCalledTimes(1);
		const call = vi.mocked(storage.migrateBookmarkSource).mock.calls[0];
		expect(call.slice(0, 3)).toEqual(["test-replace", oldBookmarkSource, newBookmarkSource]);
		expect(room.publish).toHaveBeenCalledWith(expect.objectContaining({ action: "notes" }));
		room.cancelPendingPersistence();
	});

	it("replaces a queued item in place and keeps queue order and extras", async () => {
		const room = makeRoom();
		room.currentSource = { service: "youtube", id: "current", length: 60 };
		await room.queue.set([
			{ service: "direct", id: "first", length: 5 },
			{
				service: OLD_SOURCE.service,
				id: OLD_SOURCE.id,
				title: "Old title",
				length: 100,
				startAt: 5,
				subtitleUrl: "https://example.com/subs.vtt",
			},
			{ service: "direct", id: "last", length: 5 },
		]);

		await room.processRequest(
			{
				type: RoomRequestType.UpdateQueueItemRequest,
				video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
				update: {
					source: {
						service: NEW_SOURCE.service,
						id: NEW_SOURCE.id,
						metadata: {
							title: NEW_SOURCE.title,
							mime: NEW_SOURCE.mime,
							length: NEW_SOURCE.length,
						},
					},
				},
			},
			CTX,
		);

		expect(room.queue.items.map(item => item.id)).toEqual(["first", NEW_SOURCE.id, "last"]);
		const replaced = room.queue.items[1];
		expect(replaced.title).toBe(NEW_SOURCE.title);
		expect(replaced.length).toBe(NEW_SOURCE.length);
		expect(replaced.startAt).toBe(5);
		expect(replaced.subtitleUrl).toBe("https://example.com/subs.vtt");
		room.cancelPendingPersistence();
	});

	it("requests SponsorBlock segments after replacing a playing source", async () => {
		const enabled = conf.get("video.sponsorblock.enabled");
		conf.set("video.sponsorblock.enabled", true);
		const room = makeRoom();
		room.currentSource = { ...OLD_SOURCE };
		room.isPlaying = true;
		room.autoSkipSegmentCategories = ["sponsor"];
		vi.spyOn(room, "play").mockResolvedValue(undefined);
		try {
			await room.processRequest(
				{
					type: RoomRequestType.UpdateQueueItemRequest,
					video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
					update: {
						source: {
							service: NEW_SOURCE.service,
							id: NEW_SOURCE.id,
							metadata: {
								title: NEW_SOURCE.title,
								mime: NEW_SOURCE.mime,
								length: NEW_SOURCE.length,
							},
						},
					},
				},
				CTX,
			);
			expect(room.currentSource?.id).toBe(NEW_SOURCE.id);
			expect(room.wantSponsorBlock).toBe(true);
		} finally {
			conf.set("video.sponsorblock.enabled", enabled);
			room.cancelPendingPersistence();
		}
	});

	it("finishes playback and SponsorBlock state before awaiting bookmark migration", async () => {
		const enabled = conf.get("video.sponsorblock.enabled");
		conf.set("video.sponsorblock.enabled", true);
		const room = makeRoom();
		room.realusers = [];
		room.currentSource = { ...OLD_SOURCE };
		room.isPlaying = true;
		room.autoSkipSegmentCategories = ["sponsor"];
		const play = vi.spyOn(room, "play").mockImplementation(async () => {
			room.isPlaying = true;
		});
		let resolveMigration!: (count: number) => void;
		vi.mocked(storage.migrateBookmarkSource).mockReturnValueOnce(
			new Promise(resolve => {
				resolveMigration = resolve;
			}),
		);
		try {
			const pending = room.processRequest(
				{
					type: RoomRequestType.UpdateQueueItemRequest,
					video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
					update: {
						source: {
							service: NEW_SOURCE.service,
							id: NEW_SOURCE.id,
							metadata: {
								title: NEW_SOURCE.title,
								mime: NEW_SOURCE.mime,
								length: NEW_SOURCE.length,
							},
						},
					},
				},
				CTX,
			);
			await vi.waitFor(() => {
				expect(storage.migrateBookmarkSource).toHaveBeenCalledTimes(1);
			});
			expect(room.currentSource?.id).toBe(NEW_SOURCE.id);
			expect(play).toHaveBeenCalledTimes(1);
			expect(room.isPlaying).toBe(true);
			expect(room.wantSponsorBlock).toBe(true);
			resolveMigration(0);
			await pending;
		} finally {
			conf.set("video.sponsorblock.enabled", enabled);
			room.cancelPendingPersistence();
		}
	});

	it("rejects replacing an item with a source that is already queued", async () => {
		const room = makeRoom();
		room.currentSource = { service: "youtube", id: "current", length: 60 };
		await room.queue.set([
			{ service: OLD_SOURCE.service, id: OLD_SOURCE.id, length: 100 },
			{ service: NEW_SOURCE.service, id: NEW_SOURCE.id, length: 120 },
		]);

		await expect(
			room.processRequest(
				{
					type: RoomRequestType.UpdateQueueItemRequest,
					video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
					update: {
						source: {
							service: NEW_SOURCE.service,
							id: NEW_SOURCE.id,
							metadata: {
								title: NEW_SOURCE.title,
								mime: NEW_SOURCE.mime,
								length: NEW_SOURCE.length,
							},
						},
					},
				},
				CTX,
			),
		).rejects.toBeInstanceOf(VideoAlreadyQueuedException);
		room.cancelPendingPersistence();
	});

	it("requires manage-queue.edit permission", async () => {
		const room = makeRoom();
		room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["chat"]));
		room.currentSource = { ...OLD_SOURCE };
		await expect(
			room.processRequest(
				{
					type: RoomRequestType.UpdateQueueItemRequest,
					video: { service: OLD_SOURCE.service, id: OLD_SOURCE.id },
					update: {
						source: {
							service: NEW_SOURCE.service,
							id: NEW_SOURCE.id,
							metadata: {
								title: NEW_SOURCE.title,
								mime: NEW_SOURCE.mime,
								length: NEW_SOURCE.length,
							},
						},
					},
				},
				CTX,
			),
		).rejects.toThrow(PERMISSION_DENIED);
		expect(room.currentSource?.id).toBe(OLD_SOURCE.id);
		room.cancelPendingPersistence();
	});
});
