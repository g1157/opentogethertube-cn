import { beforeEach, describe, expect, it, vi } from "vitest";
import { Room, RoomUser } from "../../room.js";
import { MAX_NOTES_PER_ROOM, MAX_NOTE_LENGTH } from "ott-common/constants.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import { Role } from "ott-common/models/types.js";
import storage from "../../storage.js";
import permissions, { PERMISSIONS } from "ott-common/permissions.js";

const NOTE = {
	id: 1,
	authorName: "tester",
	text: "hello",
	createdAt: "2026-09-13T12:00:00.000Z",
};

const TOO_LONG = /limited to/;
const ROOM_FULL = /maximum/;
const TEMPORARY_ROOM = /permanent rooms/;
const PERMISSION_DENIED = /Permission denied/;
const NOTE_MISSING = /no longer exists/;

describe("notes permission and protocol", () => {
	it("keeps the notes permission at its own bit and grants it to everyone by default", () => {
		const notes = PERMISSIONS.find(p => p.name === "configure-room.set-notes");
		expect(notes).toBeDefined();
		expect(notes!.mask).toBe(1 << 27);
		// A colliding mask would silently grant unrelated permissions.
		const collisions = PERMISSIONS.filter(p => p !== notes && p.mask === notes!.mask);
		expect(collisions).toEqual([]);

		const grants = new permissions.Grants();
		expect(grants.granted(Role.UnregisteredUser, "configure-room.set-notes")).toBe(true);
		// Inheritance is what makes granting the lowest role enough.
		expect(grants.granted(Role.Administrator, "configure-room.set-notes")).toBe(true);
	});

	it("does not move any existing permission bit", () => {
		const masks = Object.fromEntries(PERMISSIONS.map(p => [p.name, p.mask]));
		expect(masks["playback.play-pause"]).toBe(1 << 0);
		expect(masks["manage-queue.edit"]).toBe(1 << 26);
	});

	it("appends the new request types after every existing one", () => {
		expect(RoomRequestType.AddNoteRequest).toBe(
			RoomRequestType.TemporaryPlaybackSpeedRequest + 1,
		);
		expect(RoomRequestType.DeleteNoteRequest).toBe(RoomRequestType.AddNoteRequest + 1);
	});
});

describe("room notes", () => {
	let room: Room;

	beforeEach(() => {
		room = new Room({ name: "test", isTemporary: false });
		const user = new RoomUser("user", "a");
		user.unregisteredUsername = "tester";
		room.realusers = [user];
		room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["*"]));
		vi.spyOn(storage, "listNotes").mockResolvedValue([NOTE]);
		vi.spyOn(storage, "countNotes").mockResolvedValue(0);
		vi.spyOn(storage, "addNote").mockResolvedValue(NOTE);
		vi.spyOn(storage, "deleteNote").mockResolvedValue(true);
	});

	it("appends trimmed text and broadcasts the complete list with its limits", async () => {
		const publish = vi.spyOn(room, "publish").mockResolvedValue(undefined);
		const submissionId = "a".repeat(32);

		await room.processRequest(
			{ type: RoomRequestType.AddNoteRequest, text: "  hello  ", submissionId },
			{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
		);

		expect(storage.addNote).toHaveBeenCalledWith(
			"test",
			"tester",
			"user",
			"hello",
			undefined,
			false,
		);
		expect(publish).toHaveBeenCalledWith({
			action: "notes",
			submissionId,
			notes: [NOTE],
			maxNotes: MAX_NOTES_PER_ROOM,
			maxLength: MAX_NOTE_LENGTH,
		});
	});

	it("serializes the last free slot and releases the notes lock after a rejected write", async () => {
		const context = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		const publish = vi.spyOn(room, "publish").mockResolvedValue(undefined);
		let count = MAX_NOTES_PER_ROOM - 1;
		vi.mocked(storage.countNotes).mockImplementation(async () => count);
		vi.mocked(storage.addNote).mockImplementation(async () => {
			count++;
			return NOTE;
		});
		const add = () =>
			room.processRequest({ type: RoomRequestType.AddNoteRequest, text: "last" }, context);
		const results = await Promise.allSettled([add(), add()]);
		expect(results.map(r => r.status).sort()).toEqual(["fulfilled", "rejected"]);
		expect(count).toBe(MAX_NOTES_PER_ROOM);
		expect(publish).toHaveBeenCalledOnce();
		await room.processRequest({ type: RoomRequestType.DeleteNoteRequest, noteId: 1 }, context);
		expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ submissionId: null }));
	});

	it("does not accept arbitrary submission ids or replay them to later joiners", async () => {
		const context = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		await expect(
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "hello", submissionId: "invalid" },
				context,
			),
		).rejects.toThrow();
		expect(storage.addNote).not.toHaveBeenCalled();
		expect(await room.notesSnapshot()).toMatchObject({ notes: [NOTE], submissionId: null });
	});

	it("bookmarks the server clock without storing media URLs or following subsequent progress", async () => {
		const context = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		room.currentSource = {
			service: "direct",
			id: "https://media.example/feature?signature=abc",
			length: 2400,
		};
		room.playbackPosition = 1458.83;
		const source = room.syncableState().bookmarkSource!;
		expect(source).toHaveLength(64);
		const startsAt = Date.now() + 3600_000;
		await room.processRequest(
			{ type: RoomRequestType.AddNoteRequest, text: "", moment: { source, startsAt } },
			context,
		);
		expect(storage.addNote).toHaveBeenCalledExactlyOnceWith(
			"test",
			"tester",
			"user",
			"",
			{
				bookmark: { source, position: 1458 },
				startsAt,
			},
			false,
		);
		const saved = vi.mocked(storage.addNote).mock.calls[0][4]!;
		expect(JSON.stringify(saved)).not.toContain("signature");
		room.playbackPosition = 1758;
		room.currentSource = { ...room.currentSource, title: "Renamed", startAt: 1758 };
		expect(room.syncableState().bookmarkSource).toBe(source);
		expect(saved.bookmark?.position).toBe(1458);
		await room.processRequest(
			{ type: RoomRequestType.SeekRequest, value: 1458, bookmarkSource: source },
			context,
		);
		expect(room.playbackPosition).toBe(1458);
		expect(room.isPlaying).toBe(false);
		room.cancelPendingPersistence();
	});

	it("retains a readable episode across source changes without the signed address", async () => {
		const ctx = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		room.currentSource = {
			service: "direct",
			id: "https://media.example/private/07.mp4?token=secret",
			title: "Journey S02E07",
			length: 200,
		};
		const source = room.bookmarkSource!;
		room.playbackPosition = 9;
		await room.processRequest(
			{ type: RoomRequestType.AddNoteRequest, text: "", moment: { source } },
			ctx,
		);
		const saved = vi.mocked(storage.addNote).mock.calls[0][4]!;
		room.currentSource = null;
		expect(saved.bookmark).toEqual({
			source,
			position: 9,
			media: { title: "Journey", season: "2", episode: "7" },
		});
		vi.mocked(storage.listNotes).mockResolvedValue([
			{ ...NOTE, moment: { bookmark: { source, position: 1 } } },
			{ ...NOTE, id: 2, moment: saved },
		]);
		expect((await room.notesSnapshot()).notes[0].moment?.bookmark?.media).toEqual(
			saved.bookmark?.media,
		);
		room.cancelPendingPersistence();
	});

	it("matches legacy marks only against known sources and rejects credentials embedded in titles", async () => {
		const video = {
			service: "direct" as const,
			id: "https://media.example/ExampleShow/08.mp4?token=secret",
			title: "Full Link: https://media.example/08.mp4?token=secret",
		};
		room.currentSource = video;
		const source = room.bookmarkSource!;
		room.currentSource = null;
		room.queue.items.push(video);
		vi.mocked(storage.listNotes).mockResolvedValue([
			{ ...NOTE, moment: { bookmark: { source, position: 9 } } },
			{ ...NOTE, id: 2, moment: { bookmark: { source: "other", position: 9 } } },
		]);
		const { notes } = await room.notesSnapshot();
		expect(notes[0].moment?.bookmark?.media).toEqual({ episode: "8" });
		expect(notes[1].moment?.bookmark?.media).toBeUndefined();
		expect(JSON.stringify(notes)).not.toContain("secret");
		room.cancelPendingPersistence();
	});

	it("refuses stale saves and seeks, including equal IDs on another service and live streams", async () => {
		const ctx = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		room.currentSource = { service: "direct", id: "a" };
		const source = room.syncableState().bookmarkSource!;
		const save = () =>
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "", moment: { source } },
				ctx,
			);
		const seek = () =>
			room.processRequest(
				{ type: RoomRequestType.SeekRequest, value: 12, bookmarkSource: source },
				ctx,
			);
		for (const video of [
			{ service: "hls", id: "a" },
			{ service: "direct", id: "b" },
			{ service: "direct", id: "a", isLive: true },
			null,
		] as const) {
			room.currentSource = video;
			await expect(save()).rejects.toThrow();
			await expect(seek()).rejects.toThrow();
			expect(room.playbackPosition).toBe(0);
		}
		expect(storage.addNote).not.toHaveBeenCalled();
		room.cancelPendingPersistence();
	});

	it("keeps a screening time independent of the video and rejects forged or past moments", async () => {
		const ctx = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		const startsAt = Date.now() + 86400_000;
		for (const moment of [
			{},
			{ startsAt: -1 },
			{ startsAt: Date.now() - 100 },
			{ startsAt, position: 99 },
			{ source: "bad" },
		]) {
			await expect(
				room.processRequest(
					{ type: RoomRequestType.AddNoteRequest, text: "hello", moment },
					ctx,
				),
			).rejects.toThrow();
		}
		expect(storage.addNote).not.toHaveBeenCalled();
		await room.processRequest(
			{ type: RoomRequestType.AddNoteRequest, text: " next week ", moment: { startsAt } },
			ctx,
		);
		expect(storage.addNote).toHaveBeenCalledExactlyOnceWith(
			"test",
			"tester",
			"user",
			"next week",
			{ startsAt },
			false,
		);
	});

	it("requires independent notes and playback permissions for bookmarks", async () => {
		const ctx = { username: "tester", role: Role.UnregisteredUser, clientId: "user" };
		room.currentSource = { service: "direct", id: "a" };
		const source = room.syncableState().bookmarkSource!;
		room.grants.setRoleGrants(
			ctx.role,
			permissions.parseIntoGrantMask(["configure-room.set-notes"]),
		);
		await expect(
			room.processRequest(
				{ type: RoomRequestType.SeekRequest, value: 1, bookmarkSource: source },
				ctx,
			),
		).rejects.toThrow(PERMISSION_DENIED);
		room.grants.setRoleGrants(ctx.role, permissions.parseIntoGrantMask(["playback.seek"]));
		await expect(
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "", moment: { source } },
				ctx,
			),
		).rejects.toThrow(PERMISSION_DENIED);
		expect(storage.addNote).not.toHaveBeenCalled();
		room.cancelPendingPersistence();
	});

	it("ignores an empty note instead of storing whitespace", async () => {
		const publish = vi.spyOn(room, "publish").mockResolvedValue(undefined);

		await room.processRequest(
			{ type: RoomRequestType.AddNoteRequest, text: "   " },
			{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
		);

		expect(storage.addNote).not.toHaveBeenCalled();
		expect(publish).not.toHaveBeenCalled();
	});

	it("rejects a note longer than the limit", async () => {
		await expect(
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "x".repeat(MAX_NOTE_LENGTH + 1) },
				{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
			),
		).rejects.toThrow(TOO_LONG);
		expect(storage.addNote).not.toHaveBeenCalled();
	});

	it("rejects a note once the room is full", async () => {
		vi.mocked(storage.countNotes).mockResolvedValue(MAX_NOTES_PER_ROOM);

		await expect(
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "hello" },
				{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
			),
		).rejects.toThrow(ROOM_FULL);
		expect(storage.addNote).not.toHaveBeenCalled();
	});

	it("refuses notes in temporary rooms", async () => {
		const temporary = new Room({ name: "temp", isTemporary: true });

		await expect(
			temporary.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "hello" },
				{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
			),
		).rejects.toThrow(TEMPORARY_ROOM);
		expect(storage.addNote).not.toHaveBeenCalled();
	});

	it("requires the notes permission", async () => {
		room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["chat"]));

		await expect(
			room.processRequest(
				{ type: RoomRequestType.AddNoteRequest, text: "hello" },
				{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
			),
		).rejects.toThrow(PERMISSION_DENIED);
	});

	it("deletes a note and republishes the list", async () => {
		const publish = vi.spyOn(room, "publish").mockResolvedValue(undefined);

		await room.processRequest(
			{ type: RoomRequestType.DeleteNoteRequest, noteId: 1 },
			{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
		);

		expect(storage.deleteNote).toHaveBeenCalledWith("test", 1);
		expect(publish).toHaveBeenCalled();
	});

	it("reports a missing note instead of silently succeeding", async () => {
		vi.mocked(storage.deleteNote).mockResolvedValue(false);

		await expect(
			room.processRequest(
				{ type: RoomRequestType.DeleteNoteRequest, noteId: 42 },
				{ username: "tester", role: Role.UnregisteredUser, clientId: "user" },
			),
		).rejects.toThrow(NOTE_MISSING);
	});
});
