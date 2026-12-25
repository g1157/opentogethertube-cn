import * as push from "../../push.js";
import { buildClients, redisClient } from "../../redisclient.js";
import { vi, afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Visibility } from "ott-common/models/types.js";
import { Room } from "../../room.js";
import {
	loadModels,
	Notification as DbNotification,
	Room as DbRoom,
	RoomNote as DbRoomNote,
	RoomSubscription as DbRoomSubscription,
	UserBlock as DbUserBlock,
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

	beforeAll(async () => {
		await buildClients();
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
			await DbUserBlock.destroy({ where: { blockerId: user.id } });
			await DbUserBlock.destroy({ where: { blockedId: user.id } });
			await user.destroy();
		}
	});

	afterAll(() => {
		conf.set("push.lead_minutes", originalLead);
	});

	let counter = 0;
	async function setup(
		options: {
			follow?: boolean;
			screeningReminders?: boolean;
			owned?: boolean;
			ownerFollow?: boolean;
		} = {},
	) {
		counter++;
		const name = `${ROOM_PREFIX}${counter}`;
		roomNames.push(name);
		const owner = options.owned
			? await usermanager.registerUser({
					email: null,
					username: `screening owner ${counter}`,
					password: "test1234",
				})
			: null;
		if (owner) {
			users.push(owner);
		}
		const room = new Room({
			name,
			title: "Movie Night",
			visibility: Visibility.Public,
			owner,
		});
		expect(await storage.saveRoom(room)).toBe(true);
		// Constructing a room marks its fields dirty and schedules a background sync; cancel
		// it so the delayed write-back cannot overwrite direct storage updates in the test.
		room.dispose();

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
		if (owner && options.ownerFollow !== false) {
			await storage.followRoom(owner.id, name);
			await storage.setNotificationPreferences(owner.id, {
				screeningReminders: true,
				roomActivity: true,
				locale: "en",
			});
		}
		return { name, room, user, owner };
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

	it("retries only failed recipients after backoff", async () => {
		const { name, user } = await setup();
		const other = await setup();
		await storage.followRoom(other.user.id, name);
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Again", { startsAt: now + 60000 });
		const create = vi
			.spyOn(storage, "createNotification")
			.mockRejectedValueOnce(new Error("busy"));
		try {
			expect((await sweepScreeningReminders(now)).notified).toBe(1);
			expect((await sweepScreeningReminders(now + 5000)).processed).toBe(0);
			expect((await sweepScreeningReminders(now + 30000)).notified).toBe(1);
			expect(create).toHaveBeenCalledTimes(3);
			for (const id of [user.id, other.user.id]) {
				expect(await storage.listNotifications(id)).toHaveLength(1);
			}
		} finally {
			create.mockRestore();
		}
	});
	it("delivers 40 slow pushes within a tick with at most four active operations", async () => {
		const now = 1000000;
		const users = Array.from({ length: 40 }, (_, i) => i + 1);
		vi.spyOn(redisClient, "get").mockResolvedValue(null);
		vi.spyOn(redisClient, "setEx").mockResolvedValue("OK");
		vi.spyOn(storage, "findPendingScreenings").mockResolvedValue([
			{ roomName: "sample", id: 1, text: "movie", moment: { startsAt: now } },
		]);
		vi.spyOn(storage, "getRoomByName").mockResolvedValue({ name: "sample" } as Room);
		vi.spyOn(storage, "listRoomSubscriberIds").mockResolvedValue(users);
		vi.spyOn(storage, "getNotificationPreferencesForUsers").mockResolvedValue(new Map());
		vi.spyOn(storage, "listPushSubscriptionsForUsers").mockResolvedValue(
			users.map(userId => ({ userId, id: userId, endpoint: "", auth: "", p256dh: "" })),
		);
		vi.spyOn(storage, "markNoteReminderSent").mockResolvedValue(undefined);
		vi.spyOn(push, "getPushConfig").mockReturnValue({ ...push.getPushConfig(), enabled: true });
		let active = 0,
			peak = 0,
			end = 0;
		async function wait(ms: number) {
			active++;
			peak = Math.max(active, peak);
			await new Promise(resolve => setTimeout(resolve, ms));
			active--;
			end = Date.now() - now;
		}
		vi.spyOn(storage, "createNotification").mockImplementation(async () => {
			await wait(5);
			return {
				id: 1,
				userId: 1,
				type: "screening",
				title: "",
				body: "",
				url: "",
				readAt: null,
				createdAt: new Date(),
			};
		});
		vi.spyOn(push, "sendPushNotification").mockImplementation(async () => {
			await wait(800);
			return "sent";
		});
		vi.useFakeTimers();
		vi.setSystemTime(now);
		try {
			const result = sweepScreeningReminders(now);
			await vi.advanceTimersByTimeAsync(15000);
			expect(await result).toEqual({ notified: 40, pushSent: 40, processed: 1 });
			expect(peak).toBe(4);
			expect(end).toBe(8050);
		} finally {
			vi.useRealTimers();
			vi.restoreAllMocks();
		}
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

	it("does not notify subscribers blocked by the room owner", async () => {
		const { name, user, owner } = await setup({ owned: true });
		expect(owner).not.toBeNull();
		await storage.blockUser(owner!.id, user.id);
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Blocked", {
			startsAt: now + 5 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.notified).toBe(1);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
		expect(await storage.listNotifications(owner!.id)).toHaveLength(1);
	});

	it("does not notify external subscribers after the room becomes private", async () => {
		const { name, user, owner } = await setup({ owned: true });
		expect(await storage.updateRoom({ name, visibility: Visibility.Private })).toBe(true);
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Private", {
			startsAt: now + 5 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.notified).toBe(1);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
		expect(await storage.listNotifications(owner!.id)).toHaveLength(1);
	});

	it("does not notify external subscribers after the room gets a password", async () => {
		const { name, user, owner } = await setup({ owned: true });
		expect(await storage.updateRoomPassword(name, "$argon2id$test-hash")).toBe(true);
		const now = Date.now();
		await storage.addNote(name, "alice", "client", "Locked", {
			startsAt: now + 5 * 60_000,
		});

		const result = await sweepScreeningReminders(now);
		expect(result.notified).toBe(1);
		expect(await storage.listNotifications(user.id)).toHaveLength(0);
		expect(await storage.listNotifications(owner!.id)).toHaveLength(1);
	});

	it("runs orphaned subtitle cleanup during the hourly sweep", async () => {
		const cleanup = vi.spyOn(storage, "cleanupOrphanSubtitleUploads").mockResolvedValue(0);
		try {
			await sweepScreeningReminders(Date.now() + 2 * 60 * 60 * 1000);
			expect(cleanup).toHaveBeenCalled();
			expect(Array.isArray(cleanup.mock.calls.at(-1)?.[0])).toBe(true);
		} finally {
			cleanup.mockRestore();
		}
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
