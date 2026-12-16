import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Visibility } from "ott-common/models/types.js";
import { Room } from "../../room.js";
import {
	loadModels,
	Notification as DbNotification,
	Room as DbRoom,
	RoomNote as DbRoomNote,
	RoomSubscription as DbRoomSubscription,
} from "../../models/index.js";
import storage from "../../storage.js";
import usermanager from "../../usermanager.js";
import { conf } from "../../ott-config.js";
import { sweepScreeningReminders } from "../../notifications-scheduler.js";
import type { User } from "../../models/user.js";

const ROOM_PREFIX = "screening-test-";

describe("screening reminder scheduler", () => {
	const users: User[] = [];
	const roomNames: string[] = [];
	const originalLead = conf.get("push.lead_minutes");

	beforeAll(() => {
		loadModels();
		conf.set("push.lead_minutes", 10);
	});

	afterEach(async () => {
		conf.set("push.lead_minutes", 10);
		for (const name of roomNames.splice(0)) {
			await DbRoomNote.destroy({ where: { roomName: name } });
			await DbRoomSubscription.destroy({ where: { roomName: name } });
			await DbRoom.destroy({ where: { name } });
		}
		for (const user of users.splice(0)) {
			await DbNotification.destroy({ where: { userId: user.id } });
			await DbRoomSubscription.destroy({ where: { userId: user.id } });
			await user.destroy();
		}
	});

	afterAll(() => {
		conf.set("push.lead_minutes", originalLead);
	});

	let counter = 0;
	async function setup(options: { follow?: boolean; screeningReminders?: boolean } = {}) {
		counter++;
		const name = `${ROOM_PREFIX}${counter}`;
		roomNames.push(name);
		const room = new Room({ name, title: "Movie Night", visibility: Visibility.Public });
		expect(await storage.saveRoom(room)).toBe(true);

		const user = await usermanager.registerUser({
			email: null,
			username: `screening user ${counter}`,
			password: "test1234",
		});
		users.push(user);
		if (options.follow !== false) {
			await storage.followRoom(user.id, name);
		}
		if (options.screeningReminders === false) {
			await storage.setNotificationPreferences(user.id, {
				screeningReminders: false,
				roomActivity: true,
				locale: "en",
			});
		} else {
			await storage.setNotificationPreferences(user.id, {
				screeningReminders: true,
				roomActivity: true,
				locale: "en",
			});
		}
		return { name, room, user };
	}

	it("creates an in-app reminder once and marks the note as handled", async () => {
		const { name, user } = await setup();
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "See you at 8", {
			startsAt: now + 5 * 60_000,
		});

		const first = await sweepScreeningReminders(now);
		expect(first.processed).toBe(1);
		expect(first.notified).toBe(1);

		const notifications = await storage.listNotifications(user.id);
		expect(notifications).toHaveLength(1);
		expect(notifications[0]).toMatchObject({
			type: "screening",
			title: "Screening time in Movie Night",
			body: "See you at 8",
			url: `/room/${name}`,
			readAt: null,
		});

		const second = await sweepScreeningReminders(now);
		expect(second.processed).toBe(0);
		expect(await storage.listNotifications(user.id)).toHaveLength(1);
	});

	it("waits until the lead window opens", async () => {
		const { name, user } = await setup();
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Later", {
			startsAt: now + 60 * 60_000,
		});

		const early = await sweepScreeningReminders(now);
		expect(early.processed).toBe(0);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);

		const due = await sweepScreeningReminders(now + 55 * 60_000);
		expect(due.notified).toBe(1);
	});

	it("skips users who turned screening reminders off", async () => {
		const { name, user } = await setup({ screeningReminders: false });
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Muted", {
			startsAt: now + 5 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.processed).toBe(1);
		expect(result.notified).toBe(0);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
		// Marked handled so the muted note is not scanned on every sweep.
		expect(await storage.findPendingScreenings()).not.toContainEqual(
			expect.objectContaining({ roomName: name }),
		);
	});

	it("does not notify users who did not follow the room", async () => {
		const { name, user } = await setup({ follow: false });
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Public room", {
			startsAt: now + 5 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.notified).toBe(0);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
	});

	it("marks overdue screenings as handled without notifying", async () => {
		const { name, user } = await setup();
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Missed it", {
			startsAt: now - 2 * 60 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.processed).toBe(0);
		expect(result.notified).toBe(0);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
		expect(await storage.findPendingScreenings()).not.toContainEqual(
			expect.objectContaining({ roomName: name }),
		);
	});
});
