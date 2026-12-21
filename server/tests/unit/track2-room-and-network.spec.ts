import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import dns from "node:dns/promises";
import { Role, OttWebsocketError, type AuthToken } from "ott-common/models/types.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import { PermissionDeniedException } from "ott-common/exceptions.js";
import { createPublicMediaAgents } from "../../ffprobe.js";
import { fetchManifestText } from "../../services/parsing/manifest-fetch.js";
import { Room } from "../../room.js";
import roommanager from "../../roommanager.js";
import clientmanager from "../../clientmanager.js";
import InfoExtract from "../../infoextractor.js";
import storage from "../../storage.js";
import tokens from "../../auth/tokens.js";
import * as roomPassword from "../../room-password.js";
import { UnloadReason } from "../../generated.js";
import { VideoAlreadyQueuedException } from "../../exceptions.js";
import type { Client } from "../../client.js";
import type { Video } from "ott-common/models/video.js";

const PRIVATE_OR_LOCAL_RE = /private or local/;

function makeVideo(id: string): Video {
	return { service: "youtube", id, title: `Title ${id}`, length: 120 };
}

describe("Track 2 DNS-rebinding TOCTOU closure", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("rejects private addresses and returns validated public addresses directly (single and all)", async () => {
		const agents = createPublicMediaAgents({ enforceInTest: true });
		const lookup = (agents.httpAgent as unknown as { options: { lookup: Function } }).options
			.lookup;
		expect(typeof lookup).toBe("function");

		const dnsSpy = vi
			.spyOn(dns, "lookup")
			.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }] as never);
		await expect(
			new Promise((resolve, reject) =>
				lookup("rebind.example.test", { all: true }, (err: Error | null, addr: unknown) =>
					err ? reject(err) : resolve(addr),
				),
			),
		).rejects.toThrow(PRIVATE_OR_LOCAL_RE);

		dnsSpy.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }] as never);
		const single = await new Promise<{ address: unknown; family: number }>((resolve, reject) =>
			lookup(
				"public.example.test",
				{ all: false },
				(err: Error | null, address: unknown, family: number) =>
					err ? reject(err) : resolve({ address, family }),
			),
		);
		expect(single).toEqual({ address: "93.184.216.34", family: 4 });

		dnsSpy.mockResolvedValueOnce([{ address: "93.184.216.34", family: 4 }] as never);
		const all = await new Promise((resolve, reject) =>
			lookup("public.example.test", { all: true }, (err: Error | null, addr: unknown) =>
				err ? reject(err) : resolve(addr),
			),
		);
		expect(all).toEqual([{ address: "93.184.216.34", family: 4 }]);

		agents.httpAgent.destroy();
		agents.httpsAgent.destroy();
	});

	it("asserts public URL upfront and passes agents in fetchManifestText", async () => {
		const fakeHttp = {
			get: vi.fn().mockResolvedValue({ data: "#EXTM3U\n" }),
		};
		const prevEnv = process.env.NODE_ENV;
		process.env.NODE_ENV = "production";
		try {
			await expect(
				fetchManifestText("http://127.0.0.1/secret.m3u8", { http: fakeHttp as never }),
			).rejects.toThrow(PRIVATE_OR_LOCAL_RE);
			expect(fakeHttp.get).not.toHaveBeenCalled();
		} finally {
			process.env.NODE_ENV = prevEnv;
		}
		await fetchManifestText("https://cdn.example.com/master.m3u8", {
			http: fakeHttp as never,
		});
		expect(fakeHttp.get).toHaveBeenCalledWith(
			"https://cdn.example.com/master.m3u8",
			expect.objectContaining({
				httpAgent: expect.anything(),
				httpsAgent: expect.anything(),
			}),
		);
	});
});

describe("Track 2 Room lifecycle, undo & concurrency hardening", () => {
	let room: Room;

	beforeEach(() => {
		room = new Room({ name: "track2-lifecycle-room", isTemporary: true });
		room.dispose();
		vi.spyOn(room, "throttledSync").mockReturnValue(undefined);
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
	});

	afterEach(() => {
		room.dispose();
		roommanager.clearRooms();
		vi.restoreAllMocks();
	});

	it("calls room.dispose() on UnloadReason.Commanded unload", async () => {
		const disposeSpy = vi.spyOn(room, "dispose");
		roommanager.rooms.push(room);
		await roommanager.unloadRoom(room, UnloadReason.Commanded);
		expect(disposeSpy).toHaveBeenCalledTimes(1);
	});

	it("checks playback.skip before removing queued items in AddRequest undo, and resets state when clearing currentSource", async () => {
		const v1 = makeVideo("queued-1");
		const v2 = makeVideo("current-2");
		await room.queue.enqueue(v1);
		room.currentSource = v2;
		room.isPlaying = true;
		room.playbackPosition = 42;
		room.videoSegments = [{ startTime: 1, endTime: 5, category: "sponsor" } as never];
		const event = {
			action: "event" as const,
			request: { type: RoomRequestType.AddRequest as const, videos: [v1, v2] },
			user: { name: "alice", isLoggedIn: true },
			userName: "alice",
			additional: { videos: [v1, v2] },
		};
		(room as unknown as { recentEvents: unknown[] }).recentEvents.push(event);

		room.grants.setRoleGrants(Role.UnregisteredUser, 0);
		room.grants.setRoleGrants(Role.RegisteredUser, ["manage-queue.remove"]);
		await expect(
			room.undo(
				{ type: RoomRequestType.UndoRequest, event },
				{ role: Role.RegisteredUser, username: "alice" },
			),
		).rejects.toThrow(PermissionDeniedException);
		// Queued item must NOT have been removed when skip permission failed.
		expect(room.queue.contains(v1)).toBe(true);

		room.grants.setRoleGrants(Role.RegisteredUser, ["manage-queue.remove", "playback.skip"]);
		await room.undo(
			{ type: RoomRequestType.UndoRequest, event },
			{ role: Role.RegisteredUser, username: "alice" },
		);
		expect(room.currentSource).toBeNull();
		expect(room.isPlaying).toBe(false);
		expect(room.playbackPosition).toBe(0);
		expect(room.videoSegments).toEqual([]);
	});

	it("resets segments, re-arms SponsorBlock, and respects paused state on SkipRequest undo", async () => {
		const prev = makeVideo("prev-vid");
		const curr = makeVideo("curr-vid");
		room.currentSource = curr;
		room.isPlaying = false;
		room.autoSkipSegmentCategories = ["sponsor"];
		room.videoSegments = [{ startTime: 2, endTime: 9, category: "sponsor" } as never];
		const event = {
			action: "event" as const,
			request: { type: RoomRequestType.SkipRequest as const },
			user: { name: "alice", isLoggedIn: true },
			userName: "alice",
			additional: { video: prev, prevPosition: 15 },
		};
		(room as unknown as { recentEvents: unknown[] }).recentEvents.push(event);
		room.grants.setRoleGrants(Role.Owner, room.grants.getMask(Role.Owner));
		await room.undo(
			{ type: RoomRequestType.UndoRequest, event },
			{ role: Role.Owner, username: "owner" },
		);
		expect(room.currentSource?.id).toBe("prev-vid");
		expect(room.playbackPosition).toBe(15);
		expect(room.videoSegments).toEqual([]);
		expect(room.wantSponsorBlock).toBe(true);
		expect((room as unknown as { _playbackStart: unknown })._playbackStart).toBeNull();
	});

	it("clears prevQueue after batch addToQueue", async () => {
		room.prevQueue = [makeVideo("old")];
		vi.spyOn(InfoExtract, "getManyVideoInfo").mockResolvedValue([
			makeVideo("b1"),
			makeVideo("b2"),
		]);
		await room.addToQueue(
			{
				type: RoomRequestType.AddRequest,
				videos: [
					{ service: "youtube", id: "b1" },
					{ service: "youtube", id: "b2" },
				],
			},
			{ role: Role.Owner, username: "owner" },
		);
		expect(room.prevQueue).toBeNull();
	});

	it("re-checks duplicates after async resolution in updateQueueItem and playNow", async () => {
		const orig = makeVideo("orig");
		const resolved = makeVideo("resolved-dup");
		await room.queue.enqueue(orig);
		vi.spyOn(InfoExtract, "getVideoInfo").mockImplementation(async () => {
			// Simulate concurrent insert of the resolved canonical video.
			await room.queue.enqueue(resolved);
			return resolved;
		});
		await expect(
			room.updateQueueItem(
				{
					type: RoomRequestType.UpdateQueueItemRequest,
					video: { service: "youtube", id: "orig" },
					update: { source: { service: "youtube", id: "alias-id" } },
				},
				{ role: Role.Owner, username: "owner" },
			),
		).rejects.toThrow(VideoAlreadyQueuedException);

		await expect(
			room.playNow(
				{
					type: RoomRequestType.PlayNowRequest,
					video: { service: "youtube", id: "alias-id-2" },
				},
				{ role: Role.Owner, username: "owner" },
			),
		).rejects.toThrow(VideoAlreadyQueuedException);
	});

	it("catches updateCache rejections in InfoExtract without unhandled rejections", async () => {
		const fakeAdapter = {
			serviceId: "youtube" as const,
			isCacheSafe: true,
			fetchVideoInfo: vi.fn().mockResolvedValue(makeVideo("cache-fail")),
			fetchManyVideoInfo: vi.fn().mockResolvedValue([makeVideo("batch-fail")]),
			postProcessVideo: (v: Video) => v,
		};
		vi.spyOn(InfoExtract, "getServiceAdapter").mockReturnValue(fakeAdapter as never);
		vi.spyOn(InfoExtract, "getCachedVideo").mockResolvedValue([
			{ service: "youtube", id: "cache-fail" },
			["title"],
		]);
		vi.spyOn(InfoExtract, "updateCache").mockRejectedValue(new Error("db down"));
		vi.spyOn(storage, "getVideoInfoFields").mockReturnValue(["title", "length"]);
		vi.spyOn(storage, "getManyVideoInfo").mockResolvedValue([
			{ service: "youtube", id: "batch-fail" },
		]);

		const single = await InfoExtract.getVideoInfo("youtube", "cache-fail");
		expect(single.id).toBe("cache-fail");
		const batch = await InfoExtract.getManyVideoInfo([
			{ service: "youtube", id: "batch-fail" },
		]);
		expect(batch).toHaveLength(1);
		await new Promise(resolve => setImmediate(resolve));
	});
});

describe("Track 2 clientmanager block-before-password & stale session guard", () => {
	afterEach(() => {
		roommanager.clearRooms();
		vi.restoreAllMocks();
	});

	it("checks owner block before room password on join and reauth", async () => {
		const room = new Room({
			name: "track2-ws-room",
			isTemporary: true,
			owner: { id: 99, username: "owner" } as never,
		});
		room.setPasswordHash("secret-hash");
		room.dispose();
		roommanager.rooms.push(room);

		const hasBlockedSpy = vi.spyOn(storage, "hasBlocked").mockResolvedValue(true);
		const hasAccessSpy = vi.spyOn(roomPassword, "hasRoomAccess").mockResolvedValue(false);

		const listeners = new Map<string, Function>();
		const kick = vi.fn();
		const fakeClient = {
			id: "c-block-1",
			clientType: "direct",
			room: room.name,
			token: "tok-blocked" as AuthToken,
			session: { isLoggedIn: true, user_id: 42 },
			isReconnect: false,
			on: (event: string, fn: Function) => listeners.set(event, fn),
			kick,
			send: vi.fn(),
			getClientInfo: () => ({ id: "c-block-1" }),
		} as unknown as Client;

		clientmanager.addClient(fakeClient);
		await listeners.get("auth")!(fakeClient, "tok-blocked", { isLoggedIn: true, user_id: 42 });
		expect(kick).toHaveBeenCalledWith(OttWebsocketError.ROOM_NOT_FOUND);
		expect(hasBlockedSpy).toHaveBeenCalledWith(99, 42);
		expect(hasAccessSpy).not.toHaveBeenCalled();

		kick.mockClear();
		await expect(
			listeners.get("reauth")!(fakeClient, "tok-blocked", { isLoggedIn: true, user_id: 42 }),
		).rejects.toThrow();
		expect(kick).toHaveBeenCalledWith(OttWebsocketError.ROOM_NOT_FOUND);
		expect(hasAccessSpy).not.toHaveBeenCalled();

		listeners.get("disconnect")!(fakeClient);
	});

	it("does not overwrite session in onUserModified when token changes mid-await", async () => {
		const listeners = new Map<string, Function>();
		const fakeClient = {
			id: "c-stale-mod",
			clientType: "direct",
			room: "no-room",
			token: "old-tok" as AuthToken,
			session: { isLoggedIn: false, username: "guest" },
			on: (event: string, fn: Function) => listeners.set(event, fn),
			kick: vi.fn(),
			send: vi.fn(),
			getClientInfo: () => ({ id: "c-stale-mod" }),
		} as unknown as Client;

		let finishSession!: (s: { isLoggedIn: true; user_id: number }) => void;
		vi.spyOn(tokens, "getSessionInfo").mockReturnValueOnce(
			new Promise(resolve => {
				finishSession = resolve;
			}),
		);
		clientmanager.addClient(fakeClient);
		const pending = clientmanager.onUserModified("old-tok" as AuthToken);
		// Simulate token rotation while getSessionInfo is in flight.
		fakeClient.token = "new-tok" as AuthToken;
		fakeClient.session = { isLoggedIn: true, user_id: 777 };
		finishSession({ isLoggedIn: true, user_id: 111 });
		await pending;
		expect(fakeClient.session).toEqual({ isLoggedIn: true, user_id: 777 });

		listeners.get("disconnect")!(fakeClient);
	});
});
