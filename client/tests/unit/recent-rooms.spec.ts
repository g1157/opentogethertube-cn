import { beforeEach, describe, expect, it } from "vitest";
import { Visibility } from "ott-common/models/types";
import { forgetRoom, listRecentRooms, rememberRoom, restoreRecentRoom } from "@/util/recent-rooms";

describe("recent rooms", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it("starts empty", () => {
		expect(listRecentRooms()).toEqual([]);
	});

	it("keeps the newest room first and remembers whether it was kept", () => {
		rememberRoom({ name: "room-a", title: "Room A", isTemporary: true });
		rememberRoom({ name: "room-b", title: "Room B", isTemporary: false });

		const rooms = listRecentRooms();
		expect(rooms.map(r => r.name)).toEqual(["room-b", "room-a"]);
		expect(rooms[0].permanent).toBe(true);
		expect(rooms[1].permanent).toBe(false);
		expect(rooms[0].title).toBe("Room B");
	});

	it("updates a room in place instead of duplicating it", () => {
		rememberRoom({ name: "room-a", title: "First", isTemporary: true });
		rememberRoom({ name: "room-b", title: "Other", isTemporary: true });
		rememberRoom({ name: "room-a", title: "Renamed", isTemporary: false });

		const rooms = listRecentRooms();
		expect(rooms.map(r => r.name)).toEqual(["room-a", "room-b"]);
		expect(rooms[0]).toMatchObject({ title: "Renamed", permanent: true });
	});

	it("only saves numeric hints for permanent open rooms and clears them on privacy changes", () => {
		const startsAt = Date.now() + 30_000;
		const club = {
			name: "club",
			isTemporary: false,
			hasPassword: false,
			visibility: Visibility.Unlisted,
			position: 0,
			startsAt,
			text: "message",
			source: "signature",
		};
		for (const visibility of [Visibility.Public, Visibility.Unlisted]) {
			rememberRoom({ ...club, visibility });
			expect(listRecentRooms()[0]).toMatchObject({ position: 0, startsAt });
		}
		const raw = localStorage.getItem("ott:recent-rooms");
		expect(raw).not.toContain("message");
		expect(raw).not.toContain("signature");
		for (const change of [
			{ hasPassword: true },
			{ hasPassword: undefined },
			{ visibility: Visibility.Private },
			{ visibility: undefined },
			{ isTemporary: true },
			{ startsAt: 1, position: -1 },
		]) {
			rememberRoom({ ...club, ...change });
			expect(listRecentRooms()[0]).not.toHaveProperty("position");
			expect(listRecentRooms()[0]).not.toHaveProperty("startsAt");
		}
	});

	it("caps the list so the note stays a note", () => {
		for (let i = 0; i < 10; i++) {
			rememberRoom({ name: `room-${i}`, title: `Room ${i}`, isTemporary: true });
		}
		expect(listRecentRooms()).toHaveLength(6);
	});

	it("forgets a single room", () => {
		rememberRoom({ name: "room-a", title: "A", isTemporary: true });
		rememberRoom({ name: "room-b", title: "B", isTemporary: true });

		forgetRoom("room-a");

		expect(listRecentRooms().map(r => r.name)).toEqual(["room-b"]);
	});

	it("does not undo a newer visit from a different tab", () => {
		rememberRoom({ name: "friday", title: "Before", isTemporary: false });
		const old = listRecentRooms()[0];
		forgetRoom("friday");
		rememberRoom({ name: "friday", title: "After", isTemporary: false });
		restoreRecentRoom(old);
		expect(listRecentRooms().map(r => r.title)).toEqual(["After"]);
	});

	it("survives a corrupted entry instead of throwing", () => {
		localStorage.setItem("ott:recent-rooms", "{not json");
		expect(listRecentRooms()).toEqual([]);

		localStorage.setItem("ott:recent-rooms", JSON.stringify([{ name: 1 }, null, "x"]));
		expect(listRecentRooms()).toEqual([]);
	});
});
