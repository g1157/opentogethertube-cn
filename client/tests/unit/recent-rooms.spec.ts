import { beforeEach, describe, expect, it } from "vitest";
import { forgetRoom, listRecentRooms, rememberRoom } from "@/util/recent-rooms";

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

	it("survives a corrupted entry instead of throwing", () => {
		localStorage.setItem("ott:recent-rooms", "{not json");
		expect(listRecentRooms()).toEqual([]);

		localStorage.setItem("ott:recent-rooms", JSON.stringify([{ name: 1 }, null, "x"]));
		expect(listRecentRooms()).toEqual([]);
	});
});
