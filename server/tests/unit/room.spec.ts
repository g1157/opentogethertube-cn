import {
	describe,
	it,
	expect,
	beforeAll,
	beforeEach,
	afterAll,
	afterEach,
	vi,
	type MockInstance,
} from "vitest";
import dayjs from "dayjs";
import tokens, { type SessionInfo } from "../../auth/tokens.js";
import {
	RoomRequestType,
	type ServerMessageSync,
	type UndoRequest,
} from "ott-common/models/messages.js";
import {
	type AuthToken,
	BehaviorOption,
	BufferGateMode,
	QueueMode,
	Role,
	type RoomDanmakuSource,
} from "ott-common/models/types.js";
import { Room, RoomUser } from "../../room.js";
import infoextractor from "../../infoextractor.js";
import type { Video, VideoId } from "ott-common/models/video.js";
import permissions, { Grants } from "ott-common/permissions.js";
import { BadApiArgumentException, UndoEventUnavailable } from "../../exceptions.js";
import _ from "lodash";
import { VideoQueue } from "../../videoqueue.js";
import { loadModels } from "../../models/index.js";
import { buildClients } from "../../redisclient.js";
import { redisStateToState } from "../../roommanager.js";

const DANMAKU_SOURCE_PERMISSION = /set-danmaku-source/;

describe("Room", () => {
	let getSessionInfoSpy: MockInstance<(token: AuthToken) => Promise<SessionInfo>>;
	let validateSpy: MockInstance<(token: AuthToken) => Promise<boolean>>;
	beforeAll(async () => {
		loadModels();
		await buildClients();

		getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			username: "test",
			isLoggedIn: false,
		});
		validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
	});

	afterAll(() => {
		getSessionInfoSpy.mockRestore();
		validateSpy.mockRestore();
	});

	it("should control playback with play/pause", async () => {
		const room = new Room({ name: "test" });
		await room.play();
		expect(room.isPlaying).toEqual(true);
		await room.play();
		await room.pause();
		expect(room.isPlaying).toEqual(false);
		await room.pause();
	});

	it("should always return the correct playback position when syncing to clients", async () => {
		const room = new Room({ name: "test" });
		room.currentSource = { service: "youtube", id: "video1", length: 100 };
		room.isPlaying = true;
		room._playbackStart = dayjs().subtract(10, "second");
		room.playbackPosition = 20; // The playback position at the start of playback

		const expectedPlaybackPosition = room.realPlaybackPosition;
		const syncState = room.syncableState();

		expect(syncState.playbackPosition).toBeCloseTo(expectedPlaybackPosition, 1);
	});

	it("publishes the fresh position when only the current source's metadata changed", async () => {
		const room = new Room({ name: "test-metadata-sync", isTemporary: true });
		vi.spyOn(room, "publish").mockResolvedValue(undefined);
		room.currentSource = { service: "direct", id: "video1" };
		room.playbackPosition = 100;
		room.isPlaying = true;
		room._playbackStart = dayjs().subtract(600, "second");
		// These assignments dirty their props; an earlier sync would have cleared them, and the
		// bug only shows when the metadata update is the sole reason for the message.
		await room.sync();
		vi.mocked(room.publish).mockClear();

		// A subtitle belongs to the same video, so updateQueueItem marks only the current
		// source dirty. Without a position in that message a client re-anchored its clock
		// around the old position and moved everyone by their own drift.
		await room.updateQueueItem(
			{
				type: RoomRequestType.UpdateQueueItemRequest,
				video: { service: "direct", id: "video1" },
				// An older client clears the track with null, which reaches the same path as a
				// real subtitle change without resolving a URL.
				update: { subtitleUrl: null as unknown as string },
			},
			{ clientId: "client", username: "tester", role: Role.UnregisteredUser },
		);
		const expected = room.realPlaybackPosition;
		await room.sync();

		const sync = vi
			.mocked(room.publish)
			.mock.calls.map(([message]) => message)
			.find((message): message is ServerMessageSync => message.action === "sync");
		expect(sync).toBeDefined();
		expect(sync?.playbackPosition).toBeCloseTo(expected, 1);
		expect(expected).toBeGreaterThan(600);
		await room.saveStateToRedisDebounced.flush();
	});

	describe("sync message timestamps", () => {
		/** The last sync message the room published. */
		function publishedSync(room: Room): ServerMessageSync {
			const sync = vi
				.mocked(room.publish)
				.mock.calls.map(([message]) => message)
				.filter((message): message is ServerMessageSync => message.action === "sync")
				.at(-1);
			expect(sync).toBeDefined();
			return sync!;
		}

		it("timestamps a sync that carries a position with the server's clock", async () => {
			const room = new Room({ name: "test-position-clock", isTemporary: true });
			vi.spyOn(room, "publish").mockResolvedValue(undefined);
			room.currentSource = { service: "direct", id: "video1" };
			room.playbackPosition = 100;
			room._dirty.add("currentSource");
			const before = Date.now();
			await room.sync();
			const after = Date.now();

			const sync = publishedSync(room);
			expect(sync.playbackPosition).toBe(100);
			// Without the sampling instant a client can only anchor the position at the moment
			// the message reached it, which is the whole one-way delay of the link behind.
			expect(sync.serverTime).toBeGreaterThanOrEqual(before);
			expect(sync.serverTime).toBeLessThanOrEqual(after);
		});

		it("timestamps the sync of an explicit seek, where only the position is dirty", async () => {
			const room = new Room({ name: "test-seek-clock", isTemporary: true });
			vi.spyOn(room, "publish").mockResolvedValue(undefined);
			room.currentSource = { service: "direct", id: "video1", length: 600 };
			room.isPlaying = true;
			room._playbackStart = dayjs();
			await room.sync();
			vi.mocked(room.publish).mockClear();

			const before = Date.now();
			await room.seek(
				{ type: RoomRequestType.SeekRequest, value: 300 },
				{ clientId: "client", username: "tester", role: Role.UnregisteredUser },
			);
			await room.sync();
			const after = Date.now();

			const sync = publishedSync(room);
			// A seek dirties neither the source nor the playing flag, and it is the one message
			// every viewer has to land on the same frame for.
			expect(sync.isPlaying).toBeUndefined();
			expect(sync.playbackPosition).toBeCloseTo(300, 0);
			expect(sync.serverTime).toBeGreaterThanOrEqual(before);
			expect(sync.serverTime).toBeLessThanOrEqual(after);
			await room.saveStateToRedisDebounced.flush();
		});

		it("leaves the sampling instant off a sync that carries no position", async () => {
			const room = new Room({ name: "test-metadata-clock", isTemporary: true });
			vi.spyOn(room, "publish").mockResolvedValue(undefined);
			room._dirty.add("title");
			await room.sync();

			const sync = publishedSync(room);
			expect(sync.playbackPosition).toBeUndefined();
			expect(sync.serverTime).toBeUndefined();
		});
	});

	describe("Room Requests", () => {
		let room: Room;
		let user: RoomUser;

		beforeEach(() => {
			user = new RoomUser("user", "a");
			user.token = "asdf1234";
			room = new Room({ name: "test" });
			room.realusers = [user];
			// because we aren't testing the permission system, grant all the permissions
			room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["*"]));
		});

		describe("PlaybackRequest", () => {
			it("should play and pause", async () => {
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlaybackRequest,
						state: true,
					},
					{ token: user.token },
				);
				expect(room.isPlaying).toEqual(true);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlaybackRequest,
						state: false,
					},
					{ token: user.token },
				);
				expect(room.isPlaying).toEqual(false);
			});

			it("should advance playback position", async () => {
				room.isPlaying = true;
				room._playbackStart = dayjs().subtract(5, "second");
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlaybackRequest,
						state: false,
					},
					{ token: user.token },
				);
				expect(room.isPlaying).toEqual(false);
				expect(room.playbackPosition).toBeCloseTo(5, 1);
				expect(room.playbackPosition).toBeGreaterThanOrEqual(5);
			});
		});

		describe("SkipRequest", () => {
			beforeEach(() => {
				room.currentSource = {
					service: "direct",
					id: "video",
				};
			});

			it("skip with empty queue", async () => {
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.SkipRequest,
					},
					{ token: user.token },
				);
				expect(room.currentSource).toBeNull();
			});

			it("skip with non-empty queue", async () => {
				room.queue = new VideoQueue([
					{
						service: "direct",
						id: "video2",
					},
				]);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.SkipRequest,
					},
					{ token: user.token },
				);
				expect(room.currentSource).toEqual({
					service: "direct",
					id: "video2",
				});
			});
		});

		describe("SeekRequest", () => {
			it("should seek", async () => {
				room.playbackPosition = 10;
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.SeekRequest,
						value: 15,
					},
					{ token: user.token },
				);
				expect(room.playbackPosition).toEqual(15);
				expect(room.seekId).toBe(1);
				expect(room._dirty.has("seekId")).toBe(true);
			});

			it.each([undefined, null])("should not seek if value is %s", async v => {
				room.playbackPosition = 10;
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.SeekRequest,
						value: v as unknown as number,
					},
					{ token: user.token },
				);
				expect(room.playbackPosition).toEqual(10);
			});
		});

		describe("PlayNowRequest", () => {
			const videoToPlay: Video = {
				service: "direct",
				id: "video",
				title: "play me now",
				description: "test",
				thumbnail: "test",
				length: 10,
			};

			it("should place the requested video in currentSource", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: videoToPlay,
					},
					{ token: user.token },
				);
				expect(room.currentSource).toEqual(videoToPlay);
			});

			it("should remove the video from the queue", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);
				room.currentSource = {
					service: "direct",
					id: "asdf123",
				};
				room.queue = new VideoQueue([videoToPlay]);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: videoToPlay,
					},
					{ token: user.token },
				);
				for (const video of room.queue.items) {
					expect(video).not.toEqual(videoToPlay);
				}
				expect(room.currentSource).toEqual(videoToPlay);
			});

			it("should push the currently playing video into the queue", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);
				room.currentSource = {
					service: "direct",
					id: "asdf123",
				};
				room.queue = new VideoQueue([videoToPlay]);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: videoToPlay,
					},
					{ token: user.token },
				);
				expect(_.pick(room.queue.items[0], "service", "id")).toEqual({
					service: "direct",
					id: "asdf123",
				});
				for (const video of room.queue.items) {
					expect(video).not.toEqual(videoToPlay);
				}
				expect(room.currentSource).toEqual(videoToPlay);
			});

			it("should reset playback position to 0", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);
				room.currentSource = {
					service: "direct",
					id: "asdf123",
				};
				room.playbackPosition = 10;
				room.queue = new VideoQueue([videoToPlay]);
				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: videoToPlay,
					},
					{ token: user.token },
				);
				expect(room.currentSource).toEqual(videoToPlay);
				expect(room.playbackPosition).toEqual(0);
			});

			it("should preserve subtitleUrl from PlayNowRequest", async () => {
				const subtitleUrl = "https://example.com/subtitles.vtt";
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);

				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: {
							...videoToPlay,
							subtitleUrl,
						},
					},
					{ token: user.token },
				);

				expect(room.currentSource).toEqual({
					...videoToPlay,
					subtitleUrl,
				});
			});

			it("should reject unsupported subtitleUrl for PlayNowRequest", async () => {
				await expect(
					room.processUnauthorizedRequest(
						{
							type: RoomRequestType.PlayNowRequest,
							video: {
								...videoToPlay,
								subtitleUrl: "https://example.com/subtitles.srt",
							},
						},
						{ token: user.token },
					),
				).rejects.toThrow("Subtitle URL must end with .vtt, .ass, or .ssa");
			});

			it("should preserve .ass subtitleUrl from PlayNowRequest", async () => {
				const subtitleUrl = "https://example.com/subtitles.ass";
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToPlay);

				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.PlayNowRequest,
						video: {
							...videoToPlay,
							subtitleUrl,
						},
					},
					{ token: user.token },
				);

				expect(room.currentSource).toEqual({
					...videoToPlay,
					subtitleUrl,
				});
			});
		});

		describe("AddRequest", () => {
			const videoToAdd: Video = {
				service: "direct",
				id: "video",
				title: "add me",
				description: "test",
				thumbnail: "test",
				length: 10,
			};
			const subtitleUrl = "https://example.com/subtitles.vtt";

			it("should add video with subtitleUrl to queue", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToAdd);

				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.AddRequest,
						video: {
							...videoToAdd,
							subtitleUrl,
						},
					},
					{ token: user.token },
				);

				expect(room.queue).toHaveLength(1);
				expect(room.queue.items[0]).toEqual({
					...videoToAdd,
					subtitleUrl,
				});
			});

			it("should reject unsupported subtitleUrl for AddRequest", async () => {
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToAdd);

				await expect(
					room.processUnauthorizedRequest(
						{
							type: RoomRequestType.AddRequest,
							video: {
								...videoToAdd,
								subtitleUrl: "https://example.com/subtitles.srt",
							},
						},
						{ token: user.token },
					),
				).rejects.toThrow("Subtitle URL must end with .vtt, .ass, or .ssa");
			});

			it("should add video with .ass subtitleUrl to queue", async () => {
				const assSubtitleUrl = "https://example.com/subtitles.ass";
				vi.spyOn(infoextractor, "getVideoInfo").mockResolvedValue(videoToAdd);

				await room.processUnauthorizedRequest(
					{
						type: RoomRequestType.AddRequest,
						video: {
							...videoToAdd,
							subtitleUrl: assSubtitleUrl,
						},
					},
					{ token: user.token },
				);

				expect(room.queue).toHaveLength(1);
				expect(room.queue.items[0]).toEqual({
					...videoToAdd,
					subtitleUrl: assSubtitleUrl,
				});
			});
		});

		describe("VoteRequest", () => {
			it("should only cast one vote when a video is voted for the first time", async () => {
				// Votes are only valid for queued videos; voting for anything else rejects.
				room.queue = new VideoQueue([{ service: "direct", id: "abc123" }]);
				await room.processRequest(
					{
						type: RoomRequestType.VoteRequest,
						video: { service: "direct", id: "abc123" },
						add: true,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(Array.from(room.votes.get("directabc123")!)).toEqual(["1234"]);
			});

			it("should reject votes for videos that are not in the queue", async () => {
				await expect(
					room.processRequest(
						{
							type: RoomRequestType.VoteRequest,
							video: { service: "direct", id: "not-queued" },
							add: true,
						},
						{ username: "test", role: Role.Owner, clientId: "1234" },
					),
				).rejects.toThrow();
				expect(room.votes.has("directnot-queued")).toBe(false);
			});
		});

		describe("ShuffleRequest", () => {
			let shuffleSpy;

			beforeEach(() => {
				room.queue = new VideoQueue([
					{ service: "direct", id: "video1" },
					{ service: "direct", id: "video2" },
					{ service: "direct", id: "video3" },
					{ service: "direct", id: "video4" },
					{ service: "direct", id: "video5" },
				]);
				shuffleSpy = vi.spyOn(_, "shuffle");
			});

			afterEach(() => {
				shuffleSpy.mockRestore();
			});

			it("should not leave videos in the same order", async () => {
				await room.processRequest(
					{
						type: RoomRequestType.ShuffleRequest,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(shuffleSpy).toHaveBeenCalled();
				expect(room.queue).toHaveLength(5);
			});

			it("marks the queue dirty so the new order is broadcast", async () => {
				await room.processRequest(
					{
						type: RoomRequestType.ShuffleRequest,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(room.queue.dirty).toBe(true);
			});
		});

		describe("PlaybackSpeedRequest", () => {
			it("should set the playback speed", async () => {
				await room.processRequest(
					{
						type: RoomRequestType.PlaybackSpeedRequest,
						speed: 1.5,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(room.playbackSpeed).toEqual(1.5);

				await room.processRequest(
					{
						type: RoomRequestType.PlaybackSpeedRequest,
						speed: 1,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(room.playbackSpeed).toEqual(1);
			});
		});

		describe("RestoreQueueRequest", () => {
			it("should restore the queue", async () => {
				const prevQueue: VideoId[] = [
					{ service: "direct", id: "video1" },
					{ service: "direct", id: "video2" },
					{ service: "direct", id: "video3" },
					{ service: "direct", id: "video4" },
					{ service: "direct", id: "video5" },
				];
				room.prevQueue = _.cloneDeep(prevQueue);
				await room.processRequest(
					{
						type: RoomRequestType.RestoreQueueRequest,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(room.queue.items).toEqual(prevQueue);
				expect(room.prevQueue).toBeNull();
			});

			it("should discard the queue", async () => {
				room.prevQueue = [
					{ service: "direct", id: "video1" },
					{ service: "direct", id: "video2" },
					{ service: "direct", id: "video3" },
					{ service: "direct", id: "video4" },
					{ service: "direct", id: "video5" },
				];
				await room.processRequest(
					{
						type: RoomRequestType.RestoreQueueRequest,
						discard: true,
					},
					{ username: "test", role: Role.Owner, clientId: "1234" },
				);
				expect(room.queue.items).not.toEqual(room.prevQueue);
				expect(room.queue.items).toEqual([]);
				expect(room.prevQueue).toBeNull();
			});
		});
	});

	it("re-sorts a vote queue after a vote, not on every idle tick", async () => {
		const room = new Room({ name: "vote-order", queueMode: QueueMode.Vote });
		room.currentSource = { service: "direct", id: "current.mp4", length: 10 };
		room.queue = new VideoQueue([
			{ service: "direct", id: "first.mp4", length: 10 },
			{ service: "direct", id: "second.mp4", length: 10 },
		]);
		const orderBy = vi.spyOn(room.queue, "orderBy");

		await room.update();
		expect(orderBy).toHaveBeenCalledTimes(1);
		orderBy.mockClear();

		// The sync checkpoint clears the dirty set before the next tick; the sort flag must
		// survive that, otherwise a queue change would never be ordered again.
		room._dirty.clear();
		await room.update();
		expect(orderBy).not.toHaveBeenCalled();

		await room.vote(
			{ video: room.queue.items[0], add: true } as never,
			{ clientId: "voter" } as never,
		);
		await room.update();
		expect(orderBy).toHaveBeenCalledTimes(1);
	});

	describe("auto dequeuing next video", () => {
		let room: Room;

		beforeEach(() => {
			room = new Room({ name: "test" });
			room.currentSource = {
				service: "direct",
				id: "video",
			};
			room.queue = new VideoQueue([
				{
					service: "direct",
					id: "video2",
				},
			]);
		});

		it.each([QueueMode.Manual, QueueMode.Vote])(
			"should consume the current item when mode is %s",
			async mode => {
				room.queueMode = mode;
				await room.dequeueNext();
				expect(room.currentSource).toEqual({
					service: "direct",
					id: "video2",
				});
				expect(room.queue).toHaveLength(0);
			},
		);

		it.each([QueueMode.Loop])("should requeue the current item when mode is %s", async mode => {
			room.queueMode = mode;
			await room.dequeueNext();
			expect(room.currentSource).toEqual({
				service: "direct",
				id: "video2",
			});
			expect(room.queue).toHaveLength(1);
			expect(room.queue.items[0]).toEqual({
				service: "direct",
				id: "video",
			});
		});

		it.each([QueueMode.Dj])("should restart the current item when mode is %s", async mode => {
			room.queueMode = mode;
			room.playbackPosition = 10;
			await room.dequeueNext();
			expect(room.currentSource).toEqual({
				service: "direct",
				id: "video",
			});
			expect(room.playbackPosition).toEqual(0);
			expect(room.queue).toHaveLength(1);
			expect(room.queue.items[0]).toEqual({
				service: "direct",
				id: "video2",
			});
		});

		it.each([
			{
				mode: QueueMode.Loop,
				expectedCurrentSource: { service: "direct", id: "video2" },
				expectedQueueItem: { service: "direct", id: "video" },
				expectedPlaybackPosition: 0,
			},
			{
				mode: QueueMode.Dj,
				expectedCurrentSource: { service: "direct", id: "video" },
				expectedQueueItem: { service: "direct", id: "video2" },
				expectedPlaybackPosition: 0,
			},
		])(
			"should clear trim metadata when mode is $mode",
			async ({
				mode,
				expectedCurrentSource,
				expectedQueueItem,
				expectedPlaybackPosition,
			}) => {
				room.queueMode = mode;
				room.currentSource = {
					service: "direct",
					id: "video",
					startAt: 10,
					endAt: 20,
				};
				room.playbackPosition = 10;
				await room.dequeueNext();

				expect(room.currentSource).toEqual(expectedCurrentSource);
				expect(room.playbackPosition).toEqual(expectedPlaybackPosition);
				expect(room.queue).toHaveLength(1);
				expect(room.queue.items[0]).toEqual(expectedQueueItem);
			},
		);

		it.each([QueueMode.Loop])(
			"should requeue the current item when mode is %s, with empty queue",
			async mode => {
				room.queueMode = mode;
				room.queue = new VideoQueue();
				expect(room.queue).toHaveLength(0);
				await room.dequeueNext();
				expect(room.currentSource).toEqual({
					service: "direct",
					id: "video",
				});
				expect(room.queue).toHaveLength(0);
			},
		);

		it("does not treat an unknown length as the end of the video", async () => {
			room.currentSource = { service: "direct", id: "live" };
			room.isPlaying = true;
			room.playbackPosition = 30;
			await room.update();
			expect(room.currentSource).toEqual({ service: "direct", id: "live" });
			expect(room.queue).toHaveLength(1);
		});

		it("keeps a just-played source without a length instead of reverting to the pushed item", async () => {
			room.currentSource = { service: "direct", id: "previous.mp4", length: 600 };
			room.isPlaying = true;
			room.playbackPosition = 30;
			room._playbackStart = dayjs();
			room.queue = new VideoQueue([{ service: "direct", id: "broken .mp4" }]);
			await room.playNow(
				{
					type: RoomRequestType.PlayNowRequest,
					video: { service: "direct", id: "broken .mp4" },
				},
				{ username: "test", role: Role.UnregisteredUser },
			);
			// The next tick used to see position 1 > length 0 and dequeue the previous video
			// playNow had just pushed to the top of the queue, reverting the room.
			room.playbackPosition = 1;
			await room.update();
			expect(room.currentSource).toEqual({ service: "direct", id: "broken .mp4" });
		});

		it("still dequeues once a known length has been passed", async () => {
			room.currentSource = { service: "direct", id: "movie.mp4", length: 10 };
			room.isPlaying = true;
			room.playbackPosition = 11;
			await room.update();
			expect(room.currentSource).toEqual({ service: "direct", id: "video2" });
			expect(room.queue).toHaveLength(0);
		});

		afterEach(() => {
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
		});
	});

	it("should be able to get role in unowned room", async () => {
		vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			username: "test",
			isLoggedIn: false,
		});

		const room = new Room({ name: "test" });
		expect(await room.getRoleFromToken("fake")).toEqual(Role.UnregisteredUser);

		vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
			user_id: -1,
			isLoggedIn: true,
		});

		expect(await room.getRoleFromToken("fake")).toEqual(Role.RegisteredUser);
	});

	describe("restore queue behavior", () => {
		it("should always restore the queue when behavior is always", async () => {
			const room = new Room({
				name: "test",
				prevQueue: [{ service: "direct", id: "foo" }],
				restoreQueueBehavior: BehaviorOption.Always,
			});

			expect(room.queue.items).toEqual([{ service: "direct", id: "foo" }]);
			expect(room.prevQueue).toBeNull();
		});

		it("should never restore the queue when behavior is never", async () => {
			const room = new Room({
				name: "test",
				prevQueue: [{ service: "direct", id: "foo" }],
				restoreQueueBehavior: BehaviorOption.Never,
			});

			expect(room.queue.items).toEqual([]);
			expect(room.prevQueue).toBeNull();
		});

		it("should never overwrite an existing queue when behavior is always", async () => {
			const room = new Room({
				name: "test",
				// @ts-expect-error testing restoring from redis
				queue: [{ service: "direct", id: "bar" }],
				prevQueue: [{ service: "direct", id: "foo" }],
				restoreQueueBehavior: BehaviorOption.Always,
			});

			expect(room.queue.items).toEqual([{ service: "direct", id: "bar" }]);
		});
	});

	describe("buffer gate settings", () => {
		it("round-trips the opt-in setting through room sync and Redis restoration", async () => {
			const room = new Room({ name: "buffer-settings", isTemporary: true });
			expect(room.bufferGateMode).toBe(BufferGateMode.Off);
			await room.applySettings(
				{
					type: RoomRequestType.ApplySettingsRequest,
					settings: { bufferGateMode: BufferGateMode.Pause },
				},
				{ username: "owner", role: Role.Owner },
			);
			expect(room.syncableState().bufferGateMode).toBe(BufferGateMode.Pause);
			const restored = new Room(redisStateToState(JSON.parse(room.serializeState())));
			expect(restored.bufferGateMode).toBe(BufferGateMode.Pause);
			expect(restored.bufferingGateHeld).toBe(false);
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
		});
	});

	describe("danmaku source sharing", () => {
		const source: RoomDanmakuSource = {
			videoUrl: "https://host/a.mp4",
			provider: "girigiri",
			page: "/playGV1-1-1/",
			label: "异国日记 · 线路1·第1话",
			offset: 0,
		};

		it("lets an unregistered viewer set the source by default and restores it", async () => {
			const room = new Room({ name: "danmaku-source", isTemporary: true });
			expect(room.danmakuSource).toBeNull();
			await room.applySettings(
				{
					type: RoomRequestType.ApplySettingsRequest,
					settings: { danmakuSource: source },
				},
				{ username: "guest", role: Role.UnregisteredUser },
			);
			expect(room.syncableState().danmakuSource).toEqual(source);
			const restored = new Room(redisStateToState(JSON.parse(room.serializeState())));
			expect(restored.danmakuSource).toEqual(source);
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
		});

		it("refuses the change once the owner takes the permission back", async () => {
			const room = new Room({ name: "danmaku-source-denied", isTemporary: true });
			const without = permissions.PERMISSIONS.find(
				p => p.name === "configure-room.set-danmaku-source",
			);
			expect(without).toBeDefined();
			const mask = room.grants.getMask(Role.UnregisteredUser) & ~without!.mask;
			room.grants.setRoleGrants(Role.UnregisteredUser, mask);

			await expect(
				room.applySettings(
					{
						type: RoomRequestType.ApplySettingsRequest,
						settings: { danmakuSource: source },
					},
					{ username: "guest", role: Role.UnregisteredUser },
				),
			).rejects.toThrow(DANMAKU_SOURCE_PERMISSION);
			expect(room.danmakuSource).toBeNull();

			// The owner keeps the bit and can still set it.
			await room.applySettings(
				{
					type: RoomRequestType.ApplySettingsRequest,
					settings: { danmakuSource: source },
				},
				{ username: "owner", role: Role.Owner },
			);
			expect(room.danmakuSource).toEqual(source);
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
		});

		it("re-grants the permission when loading a snapshot saved before it existed", () => {
			const permission = permissions.PERMISSIONS.find(
				p => p.name === "configure-room.set-danmaku-source",
			);
			expect(permission).toBeDefined();
			// A room saved before the permission was added carries masks without its bit.
			const stale = new Grants();
			stale.setRoleGrants(
				Role.UnregisteredUser,
				stale.getMask(Role.UnregisteredUser) & ~permission!.mask,
			);
			expect(stale.granted(Role.UnregisteredUser, permission!.name)).toBe(false);

			const room = new Room({
				name: "danmaku-source-upgrade",
				isTemporary: true,
				grants: stale,
			});
			expect(room.permissionsRevision).toBe(permissions.ROOM_PERMISSIONS_REVISION);
			expect(room.grants.granted(Role.UnregisteredUser, permission!.name)).toBe(true);
			expect(room.grants.granted(Role.TrustedUser, permission!.name)).toBe(true);

			// Once the revision is stamped, taking the permission away sticks across loads.
			room.grants.setRoleGrants(
				Role.UnregisteredUser,
				room.grants.getMask(Role.UnregisteredUser) & ~permission!.mask,
			);
			const restored = new Room({
				name: "danmaku-source-upgrade",
				isTemporary: true,
				grants: room.grants,
				permissionsRevision: room.permissionsRevision,
			});
			expect(restored.grants.granted(Role.UnregisteredUser, permission!.name)).toBe(false);
			room.throttledSync.cancel();
			room.saveStateToRedisDebounced.cancel();
			restored.throttledSync.cancel();
			restored.saveStateToRedisDebounced.cancel();
		});
	});

	describe("vote skip", () => {
		it("should add a vote when vote skip is enabled", async () => {
			const room = new Room({
				name: "test",
				enableVoteSkip: true,
			});
			room.currentSource = { service: "direct", id: "foo" };
			room.realusers = [
				new RoomUser("user", "a"),
				new RoomUser("user2", "b"),
				new RoomUser("user3", "c"),
			];

			await room.processRequest(
				{
					type: RoomRequestType.SkipRequest,
				},
				{
					username: "user",
					role: Role.UnregisteredUser,
					clientId: "user",
				},
			);

			expect(room.currentSource).toEqual({ service: "direct", id: "foo" });
			expect(room.votesToSkip.has("user")).toEqual(true);
		});

		it("should skip when enough votes are cast", async () => {
			const room = new Room({
				name: "test",
				enableVoteSkip: true,
			});
			room.currentSource = { service: "direct", id: "foo" };
			room.realusers = [
				new RoomUser("user", "a"),
				new RoomUser("user2", "b"),
				new RoomUser("user3", "c"),
			];

			await room.processRequest(
				{
					type: RoomRequestType.SkipRequest,
				},
				{
					username: "user",
					role: Role.UnregisteredUser,
					clientId: "user",
				},
			);
			await room.processRequest(
				{
					type: RoomRequestType.SkipRequest,
				},
				{
					username: "user2",
					role: Role.UnregisteredUser,
					clientId: "user2",
				},
			);

			expect(room.currentSource).toEqual(null);
			expect(room.votesToSkip.size).toEqual(0);
		});
	});

	describe("UndoRequest validation", () => {
		let room: Room;
		const context = { clientId: "client", username: "tester", role: Role.UnregisteredUser };

		beforeEach(() => {
			room = new Room({ name: "undo-validation" });
			room.realusers.push(new RoomUser("client", "test-token"));
			room.grants.setRoleGrants(Role.UnregisteredUser, permissions.parseIntoGrantMask(["*"]));
			vi.spyOn(room, "publish").mockResolvedValue(undefined);
		});

		function undoRequest(event: unknown): UndoRequest {
			return { type: RoomRequestType.UndoRequest, event } as UndoRequest;
		}

		it.each([
			{
				request: { type: RoomRequestType.SeekRequest },
				additional: { prevPosition: Number.NaN },
			},
			{
				request: { type: RoomRequestType.SkipRequest },
				additional: {
					video: { service: "evil", id: "http://example.com" },
					prevPosition: 0,
				},
			},
			{ request: { type: 9999 }, additional: {} },
			{
				request: { type: RoomRequestType.SkipRequest },
				additional: {
					video: { service: "direct", id: "x".repeat(4096) },
					prevPosition: 0,
				},
			},
		])("rejects malformed undo events: %#", async event => {
			await expect(room.processRequest(undoRequest(event), context)).rejects.toThrowError(
				BadApiArgumentException,
			);
		});

		it("still accepts a well-formed undo event", async () => {
			room.currentSource = { service: "direct", id: "current.mp4" };
			await room.publishRoomEvent({ type: RoomRequestType.SkipRequest }, context, {
				video: { service: "direct", id: "previous.mp4" },
				prevPosition: 12,
			});
			await room.processRequest(
				undoRequest({
					request: { type: RoomRequestType.SkipRequest },
					additional: {
						video: { service: "direct", id: "previous.mp4" },
						prevPosition: 12,
					},
				}),
				context,
			);
			expect(room.currentSource).toEqual({ service: "direct", id: "previous.mp4" });
			expect(room.playbackPosition).toBe(12);
		});

		it("refuses an undo whose video the room never published", async () => {
			room.currentSource = { service: "direct", id: "current.mp4" };
			await expect(
				room.processRequest(
					undoRequest({
						request: { type: RoomRequestType.SkipRequest },
						additional: {
							video: { service: "direct", id: "http://attacker.example/evil.mp4" },
							prevPosition: 0,
						},
					}),
					context,
				),
			).rejects.toThrowError(UndoEventUnavailable);
			expect(room.currentSource).toEqual({ service: "direct", id: "current.mp4" });
		});

		it("refuses an echo that alters the published event's video", async () => {
			await room.publishRoomEvent({ type: RoomRequestType.SkipRequest }, context, {
				video: { service: "direct", id: "previous.mp4" },
				prevPosition: 12,
			});
			room.currentSource = { service: "direct", id: "current.mp4" };
			await expect(
				room.processRequest(
					undoRequest({
						request: { type: RoomRequestType.SkipRequest },
						additional: {
							video: {
								service: "direct",
								id: "previous.mp4",
								src_url: "http://attacker.example/x.mp4",
							},
							prevPosition: 12,
						},
					}),
					context,
				),
			).rejects.toThrowError(UndoEventUnavailable);
			expect(room.currentSource).toEqual({ service: "direct", id: "current.mp4" });
		});
	});
});
