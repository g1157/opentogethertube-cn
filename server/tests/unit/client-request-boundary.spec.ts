import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import clientmanager from "../../clientmanager.js";
import { Client, ClientJoinStatus } from "../../client.js";
import roommanager from "../../roommanager.js";
import { Room, RoomUser } from "../../room.js";
import { VideoQueue } from "../../videoqueue.js";
import usermanager from "../../usermanager.js";
import type { User } from "../../models/user.js";
import { buildClients } from "../../redisclient.js";
import { ok } from "ott-common/result.js";
import {
	RoomRequestType,
	type RoomRequest,
	type ClientMessage,
} from "ott-common/models/messages.js";
import { OttWebsocketError, PlayerStatus, Role } from "ott-common/models/types.js";
import permissions from "ott-common/permissions.js";
import tokens from "../../auth/tokens.js";
import InfoExtract from "../../infoextractor.js";

class ConnectedGuest extends Client {
	sendRaw = vi.fn();
	kick = vi.fn();
	get clientType() {
		return "test";
	}
}

describe("client room request authorization boundary", () => {
	let room: Room;
	let client: ConnectedGuest;
	let guest: RoomUser;
	const owner = { id: 101, username: "room-owner" } as User;
	const settleMessages = () => new Promise<void>(resolve => setImmediate(resolve));

	beforeAll(async () => {
		await buildClients();
	});
	beforeEach(() => {
		room = new Room({ name: "request-boundary-room", isTemporary: true, owner });
		client = new ConnectedGuest(room.name);
		client.token = "test-guest-token";
		client.session = { isLoggedIn: false, username: "guest" };
		client.joinStatus = ClientJoinStatus.Joined;
		guest = new RoomUser(client.id, client.token);
		guest.unregisteredUsername = "guest";
		room.realusers.push(guest);
		vi.spyOn(roommanager, "getRoom").mockResolvedValue(ok(room));
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		vi.spyOn(usermanager, "getUser").mockResolvedValue(owner);
		vi.spyOn(tokens, "getSessionInfo").mockResolvedValue(client.session);
		clientmanager.addClient(client);
	});
	afterEach(async () => {
		client.emit("disconnect", client);
		await settleMessages();
		await room.onBeforeUnload();
		room.throttledSync.cancel();
		room.saveStateToRedisDebounced.cancel();
		vi.restoreAllMocks();
	});

	async function request(value: unknown) {
		client.emit("message", client, { action: "req", request: value as RoomRequest });
		await settleMessages();
	}

	function lastError(): { name?: string; message?: string } | null {
		const calls = client.sendRaw.mock.calls as unknown as [string][];
		for (let i = calls.length - 1; i >= 0; i--) {
			try {
				const parsed = JSON.parse(calls[i][0]);
				if (parsed?.action === "error") {
					return parsed;
				}
			} catch {
				// Not JSON; ignore.
			}
		}
		return null;
	}

	it("prevents a guest from impersonating the owner through an internal user update", async () => {
		await request({
			type: RoomRequestType.UpdateUser,
			info: { id: client.id, user_id: owner.id },
		});
		expect(client.kick).toHaveBeenCalledWith(OttWebsocketError.UNKNOWN);
		expect(usermanager.getUser).not.toHaveBeenCalled();
		expect(guest.user_id).toBeUndefined();
		expect(room.getRole(guest)).toBe(Role.UnregisteredUser);
		expect(room.owner).toBe(owner);
	});

	it.each([RoomRequestType.JoinRequest, RoomRequestType.LeaveRequest])(
		"rejects externally supplied membership request %s",
		async type => {
			const process = vi.spyOn(room, "processUnauthorizedRequest");
			await request({ type, info: { id: "forged-owner", user_id: owner.id } });
			expect(client.kick).toHaveBeenCalledWith(OttWebsocketError.UNKNOWN);
			expect(process).not.toHaveBeenCalled();
			expect(room.realusers).toEqual([guest]);
		},
	);

	it.each([null, [], "play", {}, { type: "2" }, { type: -1 }, { type: 999 }])(
		"rejects malformed or unknown room requests: %j",
		async value => {
			const process = vi.spyOn(room, "processUnauthorizedRequest");
			await request(value);
			expect(client.kick).toHaveBeenCalledWith(OttWebsocketError.UNKNOWN);
			expect(process).not.toHaveBeenCalled();
		},
	);

	it("continues to accept ordinary speed changes and the new temporary speed requests", async () => {
		const video = { service: "direct" as const, id: "test-video.mp4", length: 120 };
		room.currentSource = video;
		await room.play();
		await request({ type: RoomRequestType.PlaybackSpeedRequest, speed: 1.5 });
		expect(room.playbackSpeed).toBe(1.5);
		await request({
			type: RoomRequestType.TemporaryPlaybackSpeedRequest,
			action: "start",
			gestureId: "test-hold",
			video,
		});
		expect(room.playbackSpeed).toBe(2);
		await request({
			type: RoomRequestType.TemporaryPlaybackSpeedRequest,
			action: "stop",
			gestureId: "test-hold",
			video,
		});
		expect(room.playbackSpeed).toBe(1.5);
		expect(client.kick).not.toHaveBeenCalled();
	});

	it("keeps server-built status updates while ignoring supplied identity fields", async () => {
		client.emit("message", client, {
			action: "status",
			status: PlayerStatus.ready,
			info: { id: client.id, user_id: owner.id },
		} as unknown as ClientMessage);
		await settleMessages();
		expect(guest.playerStatus).toBe(PlayerStatus.ready);
		expect(guest.user_id).toBeUndefined();
		expect(room.getRole(guest)).toBe(Role.UnregisteredUser);
		expect(client.kick).not.toHaveBeenCalled();
	});

	it("binds a playback-prepared status to the authenticated connection, not supplied identity", async () => {
		room.currentSource = { service: "direct", id: "episode-03.mp4", length: 600 };
		room.playbackPosition = 120;
		await room.play();
		await room.leaveRoom(
			{ type: RoomRequestType.LeaveRequest },
			{ clientId: client.id, username: "guest", role: Role.UnregisteredUser },
		);
		await room.joinRoom(
			{
				type: RoomRequestType.JoinRequest,
				info: { id: client.id, username: "guest" },
			},
			{
				clientId: client.id,
				username: "guest",
				role: Role.UnregisteredUser,
				auth: { token: client.token!, clientId: client.id },
			},
		);
		const preparation = room.playbackPreparation!;
		expect(preparation.clientId).toBe(client.id);
		client.emit("message", client, {
			action: "status",
			status: PlayerStatus.ready,
			playbackPrepared: { id: preparation.id, position: preparation.position },
			info: { id: "forged-other-client", user_id: owner.id },
		} as unknown as ClientMessage);
		await settleMessages();
		expect(room.isPlaying).toBe(true);
		expect(room.playbackPreparation).toBeNull();
		expect(room.getRole(room.getUser(client.id))).toBe(Role.UnregisteredUser);
		expect(client.kick).not.toHaveBeenCalled();
	});

	it("rejects room settings that fail the shared schema before they reach the room", async () => {
		const process = vi.spyOn(room, "processUnauthorizedRequest");
		await request({
			type: RoomRequestType.ApplySettingsRequest,
			settings: {
				queueMode: "banana",
				danmakuSource: { label: "x".repeat(100_000) },
			},
		});
		expect(process).not.toHaveBeenCalled();
		expect(client.kick).not.toHaveBeenCalled();
		expect(lastError()?.name).toBe("BadApiArgumentException");
		expect(room.queueMode).not.toBe("banana");
	});

	it("keeps the named length error for an oversized title", async () => {
		const process = vi.spyOn(room, "processUnauthorizedRequest");
		await request({
			type: RoomRequestType.ApplySettingsRequest,
			settings: { title: "a".repeat(255) },
		});
		expect(process).not.toHaveBeenCalled();
		expect(lastError()?.name).toBe("LengthOutOfRangeException");
	});

	it("applies schema-valid settings and converts wire-format grants", async () => {
		await request({
			type: RoomRequestType.ApplySettingsRequest,
			settings: {
				danmakuSource: {
					videoUrl: "https://example.com/v",
					provider: "girigiri",
					label: "probe",
					page: "/playGV1-1-1/",
					offset: 0,
				},
			},
		});
		expect(lastError()).toBeNull();
		expect(room.danmakuSource).toMatchObject({ label: "probe" });

		// Only the owner may change role grants; the wire-format conversion is what is
		// being tested here, so act as the room owner with a matching logged-in session.
		guest.user_id = owner.id;
		guest.user = owner as unknown as User;
		vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			isLoggedIn: true,
			user_id: owner.id,
		});
		const chatOnly = permissions.parseIntoGrantMask(["chat"]);
		await request({
			type: RoomRequestType.ApplySettingsRequest,
			settings: { grants: [[Role.UnregisteredUser, chatOnly]] },
		});
		expect(lastError()).toBeNull();
		expect(room.grants.getMask(Role.UnregisteredUser)).toBe(chatOnly);
	});

	it("rejects a queue subtitle URL that points into a private network", async () => {
		room.queue = new VideoQueue([{ service: "direct", id: "episode.mp4" }]);
		await request({
			type: RoomRequestType.UpdateQueueItemRequest,
			video: { service: "direct", id: "episode.mp4" },
			update: { subtitleUrl: "http://192.168.1.10/subs.vtt" },
		});
		expect(lastError()?.name).toBe("UnsupportedSubtitleUrl");
		expect(room.queue.items[0].subtitleUrl).toBeUndefined();
	});

	it("clears a queue subtitle when the update sends null", async () => {
		room.queue = new VideoQueue([
			{
				service: "direct",
				id: "episode.mp4",
				subtitleUrl: "https://example.com/subs.vtt",
			},
		]);
		await request({
			type: RoomRequestType.UpdateQueueItemRequest,
			video: { service: "direct", id: "episode.mp4" },
			update: { subtitleUrl: null },
		});
		expect(lastError()).toBeNull();
		expect(room.queue.items[0].subtitleUrl).toBeUndefined();
	});

	it("rejects a WebSocket queue add above the shared per-request batch limit", async () => {
		const many = vi.spyOn(InfoExtract, "getManyVideoInfo");
		const videos = Array.from({ length: 51 }, (_, i) => ({
			service: "youtube" as const,
			id: `batch-${i}`,
		}));
		await request({ type: RoomRequestType.AddRequest, videos });
		expect(lastError()?.name).toBe("BadApiArgumentException");
		expect(lastError()?.message).toContain("50");
		expect(many).not.toHaveBeenCalled();
		expect(room.queue.length).toBe(0);
	});

	it("accepts a WebSocket queue add at the shared per-request batch limit", async () => {
		vi.spyOn(InfoExtract, "getManyVideoInfo").mockImplementation(async ids =>
			ids.map(item => ({
				service: item.service,
				id: item.id,
				title: item.id,
				length: 10,
			})),
		);
		const videos = Array.from({ length: 50 }, (_, i) => ({
			service: "youtube" as const,
			id: `batch-${i}`,
		}));
		await request({ type: RoomRequestType.AddRequest, videos });
		expect(lastError()).toBeNull();
		expect(room.queue.length).toBe(50);
	});
});
