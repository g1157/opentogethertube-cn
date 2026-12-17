import dns from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import {
	describe,
	it,
	expect,
	beforeAll,
	afterAll,
	beforeEach,
	afterEach,
	vi,
	type MockInstance,
} from "vitest";
import _ from "lodash";
import {
	type AuthToken,
	QueueMode,
	Visibility,
	BufferGateMode,
	Role,
} from "ott-common/models/types.js";
import permissions from "ott-common/permissions.js";
import request from "supertest";
import tokens from "../../../../server/auth/tokens.js";
import roommanager from "../../../../server/roommanager.js";
import { RoomNotFoundException } from "../../../../server/exceptions.js";
import { main } from "../../../app.js";
import { wss } from "../../../websockets.js";
import { Room as RoomModel } from "../../../models/index.js";
import usermanager from "../../../usermanager.js";
import storage from "../../../storage.js";
import {
	countSubtitleUploads,
	deleteSubtitleUploadsForRoom,
	type StoredSubtitleUpload,
} from "../../../storage/subtitle.js";
import type { OttApiRequestRoomCreate } from "ott-common/models/rest-api.js";
import { conf } from "../../../../server/ott-config.js";
import type { User } from "../../../models/user.js";
import { UnloadReason } from "../../../generated.js";

const UPLOADED_VTT_URL = /^\/api\/subtitle\/[a-f0-9]{32}\.vtt$/;
const VTT_EXTENSION = /\.vtt$/;
const ASS_EXTENSION = /\.ass$/;

const JSON_CONTENT_TYPE_REGEX = /json/;
// Narrow lookup to the overload used by the media guard, keeping the same module object.
const mediaDns: {
	lookup(hostname: string, options: { all: true }): Promise<LookupAddress[]>;
} = dns;

expect.extend({
	toBeRoomNotFound(error) {
		if (typeof error === "string") {
			return {
				message: () => `expected error to not be a string`,
				pass: false,
			};
		}
		const pass = this.equals(error, {
			name: "RoomNotFoundException",
			message: "Room not found",
		});
		if (pass) {
			return {
				message: () =>
					`expected error to not be RoomNotFoundException, but got ${error.name}`,
				pass,
			};
		} else {
			return {
				message: () => `expected error to be RoomNotFoundException, but got ${error.name}`,
				pass,
			};
		}
	},

	toBeUnknownError(error) {
		if (typeof error === "string") {
			return {
				message: () => `expected error to not be a string`,
				pass: false,
			};
		}
		const pass =
			this.equals(error, {
				name: "Unknown",
				message: "Failed to get room",
			}) ||
			this.equals(error, {
				name: "Unknown",
				message: "Failed to get video",
			});
		if (pass) {
			return {
				message: () => `expected error to not be Unknown`,
				pass,
			};
		} else {
			return {
				message: () => `expected error to be Unknown`,
				pass,
			};
		}
	},
});

describe("Room API", () => {
	let app;
	let owner: User;
	let token: AuthToken;

	beforeAll(async () => {
		app = (await main()).app;

		const auth = await request(app).get("/api/auth/grant");
		token = auth.body.token;

		owner = await usermanager.registerUser({
			email: "owner@localhost",
			username: "owner",
			password: "password1234",
		});
	});

	afterAll(async () => {
		await owner?.destroy();
	});

	it("sets up a single connection listener on explicit startup", () => {
		expect(wss.listenerCount("connection")).toBe(1);
	});

	describe("GET /room/:name", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;
		beforeAll(async () => {
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: false,
				username: "test",
			});
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
		});

		afterAll(() => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();
		});

		afterEach(async () => {
			try {
				await roommanager.unloadRoom("test1", UnloadReason.Admin);
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			}
		});

		it.each([Visibility.Public, Visibility.Unlisted])(
			"should get %s room metadata",
			async (visibility: Visibility) => {
				await roommanager.createRoom({
					name: "test1",
					isTemporary: true,
					visibility: visibility,
				});

				const resp = await request(app)
					.get("/api/room/test1")
					.auth(token, { type: "bearer" })
					.set({ Authorization: "Bearer foobar" })
					.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
					.expect(200);

				// TODO: This is currently not type-checked. Ideally, we would be able to type-check the response using a definition from `common`.
				expect(resp.body).toMatchObject({
					name: "test1",
					title: "",
					description: "",
					queueMode: QueueMode.Manual,
					visibility: visibility,
				});
			},
		);

		it("should fail if the room does not exist", async () => {
			const resp = await request(app)
				.get("/api/room/test1")
				.auth(token, { type: "bearer" })
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(404);
			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toBeRoomNotFound();
		});
	});

	describe("POST /room/create", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;

		beforeAll(async () => {
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: false,
				username: "test",
			});
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
		});

		afterAll(async () => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();

			await RoomModel.destroy({ where: { name: "testnoowner" } });
			await RoomModel.destroy({ where: { name: "testowner" } });
			await RoomModel.destroy({ where: { name: "testpermdisabled" } });
		});

		afterEach(async () => {
			try {
				await roommanager.unloadAllRooms();
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			}
		});

		it.each([Visibility.Public, Visibility.Unlisted])(
			"should create %s room",
			async (visibility: Visibility) => {
				const resp = await request(app)
					.post("/api/room/create")
					.auth(token, { type: "bearer" })
					.send({ name: "test1", isTemporary: true, visibility: visibility })
					.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
					.expect(201);
				expect(resp.body.success).toBe(true);
				expect(roommanager.rooms[0]).toMatchObject({
					name: "test1",
					isTemporary: true,
					visibility: visibility,
				});
			},
		);

		it.each([
			[{ isTemporary: true }],
			[{ name: "list", isTemporary: true }],
			[{ name: "create", isTemporary: true }],
			[{ name: "generate", isTemporary: true }],
			[{ name: "abc<", isTemporary: true }],
			[{ name: "abc[", isTemporary: true }],
			[{ name: "abc]", isTemporary: true }],
			[{ name: "abc!", isTemporary: true }],
			[{ name: "abc!", isTemporary: true }],
			[{ name: "ab", isTemporary: true }],
			[
				{
					name: "abababababababababababababababababababababababababababababababababab",
					isTemporary: true,
				},
			],
			[
				{
					name: "foo",
					title: "abababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab",
					isTemporary: true,
				},
			],
			[
				{
					name: "test2",
					title: "Title with\nnewline",
					isTemporary: true,
				},
			],
			[
				{
					name: "test3",
					title: "Title with\r\ncarriage return",
					isTemporary: true,
				},
			],
			[{ name: "test1", isTemporary: true, visibility: "invalid" }],
		])("should fail to create room for validation errors: %s", async body => {
			const resp = await request(app)
				.post("/api/room/create")
				.auth(token, { type: "bearer" })
				.send(body)
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(400);
			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toMatchObject({
				name: "ZodValidationError",
			});
		});

		it("should create permanent room without owner", async () => {
			const resp = await request(app)
				.post("/api/room/create")
				.auth(token, { type: "bearer" })
				.send({ name: "testnoowner", isTemporary: false })
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(201);
			expect(resp.body.success).toEqual(true);
			expect(roommanager.rooms[0]).toMatchObject({
				name: "testnoowner",
				owner: null,
			});
			await roommanager.unloadRoom("testnoowner", UnloadReason.Admin);
			await RoomModel.destroy({ where: { name: "testnoowner" } });
		});

		it("should create permanent room with owner", async () => {
			vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: true,
				user_id: owner.id,
			});
			const resp = await request(app)
				.post("/api/room/create")
				.auth(token, { type: "bearer" })
				.send({ name: "testowner" })
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(201);
			expect(resp.body.success).toEqual(true);
			expect(_.pick(roommanager.rooms[0], "name", "owner.id", "owner.email")).toMatchObject({
				name: "testowner",
				owner: {
					id: owner.id,
					email: owner.email,
				},
			});
			await roommanager.unloadRoom("testowner", UnloadReason.Admin);
			await RoomModel.destroy({ where: { name: "testowner" } });
		});

		const requests: [string, OttApiRequestRoomCreate | undefined][] = [
			["/api/room/create", { name: "testtempdisabled", isTemporary: true }],
			["/api/room/create", { name: "testpermdisabled", isTemporary: false }],
			["/api/room/generate", undefined],
		];

		for (const [path, body] of requests) {
			it(`should fail to create room if feature is disabled: Endpoint ${path} body ${JSON.stringify(
				body,
			)}`, async () => {
				conf.set("room.enable_create_temporary", false);
				conf.set("room.enable_create_permanent", false);

				const resp = await request(app)
					.post(path)
					.auth(token, { type: "bearer" })
					.send(body)
					.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
					.expect(403);
				expect(resp.body.success).toEqual(false);
				expect(resp.body.error).toMatchObject({
					name: "FeatureDisabledException",
				});
			});
		}
	});

	describe("PATCH /api/room/:name", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;

		beforeAll(async () => {
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: true,
				user_id: owner.id,
			});
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);

			await roommanager.createRoom({
				name: "foo",
				isTemporary: true,
			});
		});

		afterAll(async () => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();

			try {
				await roommanager.unloadRoom("foo", UnloadReason.Admin);
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			}
		});

		it("round-trips the buffer gate through strict PATCH validation and the GET projection", async () => {
			await request(app)
				.patch("/api/room/foo")
				.auth(token, { type: "bearer" })
				.send({ bufferGateMode: BufferGateMode.Pause })
				.expect(200);
			const response = await request(app)
				.get("/api/room/foo")
				.auth(token, { type: "bearer" })
				.expect(200);
			expect(response.body.bufferGateMode).toBe(BufferGateMode.Pause);
			await request(app)
				.patch("/api/room/foo")
				.auth(token, { type: "bearer" })
				.send({ bufferGateMode: "invalid" })
				.expect(400);
		});

		it.each([
			[
				{
					title: "abababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab",
				},
			],
			[
				{
					title: "Title with\nnewline",
				},
			],
			[
				{
					title: "Title with\r\ncarriage return newline",
				},
			],
			[
				{
					autoSkipSegmentCategories: ["invalid", "intro"],
				},
			],
		])("should fail to modify room for validation errors: %s", async body => {
			const resp = await request(app)
				.patch("/api/room/foo")
				.auth(token, { type: "bearer" })
				.send(body)
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(400);
			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toMatchObject({
				name: "ZodValidationError",
			});
		});

		it.each([
			[Array(100).fill("sponsor"), ["sponsor"]],
			[
				["intro", "intro", "outro"],
				["intro", "outro"],
			],
			[
				[
					"sponsor",
					"intro",
					"outro",
					"interaction",
					"selfpromo",
					"music_offtopic",
					"preview",
				],
				[
					"sponsor",
					"intro",
					"outro",
					"interaction",
					"selfpromo",
					"music_offtopic",
					"preview",
				],
			],
			[[], []],
		])(
			"should update autoSkipSegmentCategories with only unique valid auto-skip segment categories",
			async (requestAutoSkipSegmentCategories, savedAutoSkipSegmentCategories) => {
				const resp = await request(app)
					.patch("/api/room/foo")
					.auth(token, { type: "bearer" })
					.send({
						autoSkipSegmentCategories: requestAutoSkipSegmentCategories,
					})
					.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
					.expect(200);
				expect(resp.body.success).toEqual(true);
				const roomResult = await roommanager.getRoom("foo");
				expect(_.pick(roomResult.value, "autoSkipSegmentCategories")).toMatchObject({
					autoSkipSegmentCategories: savedAutoSkipSegmentCategories,
				});
			},
		);

		it("leaves customized grants untouched when a patch does not include them", async () => {
			const room = (await roommanager.getRoom("foo")).unwrap();
			const custom = permissions.parseIntoGrantMask(["playback", "chat"]);
			room.grants.setRoleGrants(Role.UnregisteredUser, custom);

			await request(app)
				.patch("/api/room/foo")
				.auth(token, { type: "bearer" })
				.send({ title: "grants preservation probe" })
				.expect(200);

			expect(room.title).toBe("grants preservation probe");
			expect(room.grants.getMask(Role.UnregisteredUser)).toBe(custom);
		});
	});

	describe("PATCH /api/room/:name/queue", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;
		let dnsLookupSpy: MockInstance<typeof mediaDns.lookup>;

		beforeAll(async () => {
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: false,
				username: "test",
			});
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
		});

		afterAll(() => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();
		});

		beforeEach(() => {
			// Exercise the real address guard without depending on a public DNS resolver.
			vi.stubEnv("NODE_ENV", "production");
			dnsLookupSpy = vi
				.spyOn(mediaDns, "lookup")
				.mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
		});

		afterEach(async () => {
			try {
				await roommanager.unloadRoom("testqueue", UnloadReason.Admin);
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			} finally {
				dnsLookupSpy.mockRestore();
				vi.unstubAllEnvs();
			}
		});

		it("should update a queue item's subtitleUrl", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			// Keep this item queued while the real tick runs; handoffs are covered below.
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({ service: "direct", id: "foo" });

			const resp = await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.set({ Authorization: "Bearer foobar" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: "https://example.com/subtitles.vtt",
				})
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(200);

			expect(resp.body.success).toEqual(true);

			const updatedRoom = (await roommanager.getRoom("testqueue")).unwrap();
			expect(updatedRoom.queue.items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						service: "direct",
						id: "foo",
						subtitleUrl: "https://example.com/subtitles.vtt",
					}),
				]),
			);
		});

		it("updates the current subtitle when a room tick promotes the item during DNS validation", async () => {
			await roommanager.createRoom({ name: "testqueue", isTemporary: true });
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			await room.queue.set([{ service: "youtube", id: "promoted", length: 60 }]);
			let finishLookup!: (addresses: { address: string; family: number }[]) => void;
			let startedLookup!: () => void;
			const started = new Promise<void>(resolve => {
				startedLookup = resolve;
			});
			dnsLookupSpy.mockImplementationOnce(
				() =>
					new Promise(resolve => {
						finishLookup = resolve;
						startedLookup();
					}),
			);
			const response = (async () =>
				await request(app)
					.patch("/api/room/testqueue/queue")
					.set({ Authorization: "Bearer foobar" })
					.send({
						service: "youtube",
						id: "promoted",
						subtitleUrl: "https://example.com/subtitles.vtt",
					}))();
			try {
				await started;
				await room.update();
				expect(room.queue.length).toBe(0);
				expect(room.currentSource?.id).toBe("promoted");
			} finally {
				finishLookup([{ address: "93.184.216.34", family: 4 }]);
			}
			expect((await response).status).toBe(200);
			expect(room.currentSource?.subtitleUrl).toBe("https://example.com/subtitles.vtt");
		});

		it("clears a playing video's subtitle without resetting its clock", async () => {
			await roommanager.createRoom({ name: "testqueue", isTemporary: true });
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = {
				service: "youtube",
				id: "playing",
				length: 600,
				subtitleUrl: "https://example.com/subtitles.vtt",
			};
			room.playbackPosition = 123;
			await room.play();
			const anchor = room._playbackStart;
			const source = room.currentSource;
			await request(app)
				.patch("/api/room/testqueue/queue")
				.set({ Authorization: "Bearer foobar" })
				.send({ service: "youtube", id: "playing", subtitleUrl: null })
				.expect(200);
			expect(room.currentSource).toBe(source);
			expect(room.currentSource?.subtitleUrl).toBeUndefined();
			expect(room.playbackPosition).toBe(123);
			expect(room._playbackStart).toBe(anchor);
			expect(room.isPlaying).toBe(true);
		});

		it("should update a queue item's subtitleUrl to an .ass file", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({ service: "direct", id: "foo" });

			const resp = await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.set({ Authorization: "Bearer foobar" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: "https://example.com/subtitles.ass",
				})
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(200);

			expect(resp.body.success).toEqual(true);

			const updatedRoom = (await roommanager.getRoom("testqueue")).unwrap();
			expect(updatedRoom.queue.items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						service: "direct",
						id: "foo",
						subtitleUrl: "https://example.com/subtitles.ass",
					}),
				]),
			);
		});

		it("should fail if the subtitleUrl has an unsupported extension", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({ service: "direct", id: "foo" });

			const resp = await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.set({ Authorization: "Bearer foobar" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: "https://example.com/subtitles.srt",
				})
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(400);

			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toMatchObject({
				name: "UnsupportedSubtitleType",
			});
		});

		it("clears a queue item's subtitleUrl when null is sent", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({
				service: "direct",
				id: "foo",
				subtitleUrl: "https://example.com/subtitles.vtt",
			});

			await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.send({ service: "direct", id: "foo", subtitleUrl: null })
				.expect(200);

			const updatedRoom = (await roommanager.getRoom("testqueue")).unwrap();
			expect(updatedRoom.queue.items[0].subtitleUrl).toBeUndefined();
		});

		it("rejects a subtitle URL that points at a private address", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({ service: "direct", id: "foo" });

			const resp = await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: "http://192.168.1.10/subs.vtt",
				})
				.expect(400);

			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toMatchObject({ name: "ZodValidationError" });
			const updatedRoom = (await roommanager.getRoom("testqueue")).unwrap();
			expect(updatedRoom.queue.items[0].subtitleUrl).toBeUndefined();
		});

		it("rejects a public-looking subtitle host that resolves to a private address", async () => {
			dnsLookupSpy.mockResolvedValue([{ address: "192.168.1.10", family: 4 }]);
			await roommanager.createRoom({ name: "testqueue", isTemporary: true });
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.enqueue({ service: "direct", id: "foo" });

			await request(app)
				.patch("/api/room/testqueue/queue")
				.set({ Authorization: "Bearer foobar" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: "https://subtitles.example.com/subs.vtt",
				})
				.expect(400);

			expect(dnsLookupSpy).toHaveBeenCalledWith("subtitles.example.com", { all: true });
			expect(room.queue.items[0].subtitleUrl).toBeUndefined();
		});

		it("should fail if the request body is invalid", async () => {
			await roommanager.createRoom({
				name: "testqueue",
				isTemporary: true,
			});

			const resp = await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.set({ Authorization: "Bearer foobar" })
				.send({ service: "direct", id: "foo", subtitleUrl: 123 })
				.expect("Content-Type", JSON_CONTENT_TYPE_REGEX)
				.expect(400);

			expect(resp.body.success).toEqual(false);
			expect(resp.body.error).toMatchObject({
				name: "ZodValidationError",
			});
		});

		it("replaces a queue item's source in place through PATCH", async () => {
			await roommanager.createRoom({ name: "testqueue", isTemporary: true });
			const room = (await roommanager.getRoom("testqueue")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.set([
				{
					service: "direct",
					id: "https://old.example/episode.mp4",
					title: "Old title",
					mime: "video/mp4",
					length: 10,
				},
			]);

			await request(app)
				.patch("/api/room/testqueue/queue")
				.auth(token, { type: "bearer" })
				.send({
					service: "direct",
					id: "https://old.example/episode.mp4",
					source: {
						service: "direct",
						id: "https://new.example/episode.mp4",
						metadata: {
							title: "New title",
							mime: "video/mp4",
							length: 20,
						},
					},
				})
				.expect(200);

			const updated = (await roommanager.getRoom("testqueue")).unwrap();
			expect(updated.queue.items).toHaveLength(1);
			expect(updated.queue.items[0]).toMatchObject({
				service: "direct",
				id: "https://new.example/episode.mp4",
				title: "New title",
				length: 20,
			});
		});
	});

	describe("POST /api/room/:name/subtitle", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;

		beforeEach(async () => {
			await deleteSubtitleUploadsForRoom("testsubtitle");
		});

		beforeAll(() => {
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: false,
				username: "test",
			});
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
		});

		afterAll(() => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();
		});

		afterEach(async () => {
			try {
				await roommanager.unloadRoom("testsubtitle", UnloadReason.Admin);
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			}
		});

		it("uploads a VTT file, serves it, and accepts its path on a queue item", async () => {
			await roommanager.createRoom({ name: "testsubtitle", isTemporary: true });
			const room = (await roommanager.getRoom("testsubtitle")).unwrap();
			room.currentSource = { service: "youtube", id: "current", length: 600 };
			await room.queue.set([{ service: "direct", id: "foo", length: 10 }]);

			const upload = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.vtt" })
				.set("Content-Type", "text/plain")
				.send("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n")
				.expect(200);
			expect(upload.body.success).toBe(true);
			expect(upload.body.url).toMatch(UPLOADED_VTT_URL);

			const served = await request(app).get(upload.body.url).expect(200);
			expect(served.headers["content-type"]).toContain("text/vtt");
			expect(served.text).toContain("Hello");

			await request(app)
				.patch("/api/room/testsubtitle/queue")
				.auth(token, { type: "bearer" })
				.send({
					service: "direct",
					id: "foo",
					subtitleUrl: upload.body.url,
				})
				.expect(200);
			expect(room.queue.items[0].subtitleUrl).toBe(upload.body.url);
		});

		it("converts SRT to VTT and accepts ASS", async () => {
			await roommanager.createRoom({ name: "testsubtitle", isTemporary: true });

			const srt = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.srt" })
				.set("Content-Type", "text/plain")
				.send("1\n00:00:01,500 --> 00:00:03,000\nHello\n")
				.expect(200);
			expect(srt.body.url).toMatch(VTT_EXTENSION);
			const served = await request(app).get(srt.body.url).expect(200);
			expect(served.text).toContain("WEBVTT");
			expect(served.text).toContain("00:00:01.500 --> 00:00:03.000");

			const ass = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.ass" })
				.set("Content-Type", "text/plain")
				.send("[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello\n")
				.expect(200);
			expect(ass.body.url).toMatch(ASS_EXTENSION);
		});

		it("evicts the oldest unreferenced upload when the room reaches its quota", async () => {
			await roommanager.createRoom({ name: "testsubtitle", isTemporary: true });
			const room = (await roommanager.getRoom("testsubtitle")).unwrap();
			const uploads: StoredSubtitleUpload[] = [];
			for (let i = 0; i < 50; i++) {
				uploads.push(
					await storage.addSubtitleUpload("testsubtitle", "vtt", `WEBVTT\n${i}\n`),
				);
			}
			const referencedUrl = `/api/subtitle/${uploads[0].id}.vtt`;
			room.currentSource = {
				service: "youtube",
				id: "current",
				length: 600,
				subtitleUrl: referencedUrl,
			};

			const upload = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.vtt" })
				.set("Content-Type", "text/plain")
				.send("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n")
				.expect(200);

			expect(upload.body.success).toBe(true);
			expect(await countSubtitleUploads("testsubtitle")).toBe(50);
			expect(await storage.getSubtitleUpload(uploads[0].id)).not.toBeNull();
		});

		it("rejects a new upload when every quota upload is still referenced", async () => {
			await roommanager.createRoom({ name: "testsubtitle", isTemporary: true });
			const countSpy = vi.spyOn(storage, "countSubtitleUploads").mockResolvedValue(50);
			const evictSpy = vi
				.spyOn(storage, "evictOldestUnreferencedSubtitleUploads")
				.mockResolvedValue(0);
			try {
				const resp = await request(app)
					.post("/api/room/testsubtitle/subtitle")
					.auth(token, { type: "bearer" })
					.query({ filename: "subs.vtt" })
					.set("Content-Type", "text/plain")
					.send("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n")
					.expect(400);
				expect(resp.body.error.name).toBe("BadApiArgumentException");
			} finally {
				countSpy.mockRestore();
				evictSpy.mockRestore();
			}
		});

		it("rejects unsupported extensions and invalid subtitle content", async () => {
			await roommanager.createRoom({ name: "testsubtitle", isTemporary: true });
			const badExt = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.txt" })
				.set("Content-Type", "text/plain")
				.send("hello")
				.expect(400);
			expect(badExt.body.error.name).toBe("BadApiArgumentException");

			const badContent = await request(app)
				.post("/api/room/testsubtitle/subtitle")
				.auth(token, { type: "bearer" })
				.query({ filename: "subs.vtt" })
				.set("Content-Type", "text/plain")
				.send("not a subtitle")
				.expect(400);
			expect(badContent.body.error.name).toBe("BadApiArgumentException");
		});
	});

	describe("room password", () => {
		let getSessionInfoSpy: MockInstance;
		let validateSpy: MockInstance;

		beforeAll(async () => {
			validateSpy = vi.spyOn(tokens, "validate").mockResolvedValue(true);
			getSessionInfoSpy = vi.spyOn(tokens, "getSessionInfo").mockResolvedValue({
				isLoggedIn: true,
				user_id: owner.id,
			});
			await roommanager.createRoom({
				name: "testpassword",
				isTemporary: true,
				owner,
			});
		});

		afterAll(async () => {
			getSessionInfoSpy.mockRestore();
			validateSpy.mockRestore();
			try {
				await roommanager.unloadRoom("testpassword", UnloadReason.Admin);
			} catch (e) {
				if (!(e instanceof RoomNotFoundException)) {
					throw e;
				}
			}
		});

		it("locks the room down and unlocks it with the password", async () => {
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: true, user_id: owner.id });
			await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "hunter22" })
				.expect(200);
			expect((await roommanager.getRoom("testpassword")).unwrap().hasPassword).toBe(true);

			// The owner does not need a grant.
			await request(app)
				.get("/api/room/testpassword")
				.auth(token, { type: "bearer" })
				.expect(200);

			// Guests cannot read or write anything until they present the password.
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
			let resp = await request(app)
				.get("/api/room/testpassword")
				.auth(token, { type: "bearer" });
			expect(resp.status).toBe(401);
			expect(resp.body.error.name).toBe("RoomPasswordRequired");
			await request(app)
				.post("/api/room/testpassword/queue")
				.auth(token, { type: "bearer" })
				.send({ service: "direct", id: "sample" })
				.expect(401);

			// A guest cannot set or clear the password either.
			resp = await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "stolen999" });
			expect(resp.status).toBe(400);
			expect(resp.body.error.name).toBe("PermissionDeniedException");

			// A wrong password is rejected; the right one grants this token access.
			resp = await request(app)
				.post("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "wrong-one" });
			expect(resp.status).toBe(401);
			expect(resp.body.error.name).toBe("InvalidRoomPassword");
			await request(app)
				.post("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "hunter22" })
				.expect(200);
			await request(app)
				.get("/api/room/testpassword")
				.auth(token, { type: "bearer" })
				.expect(200);
		});

		it("rejects passwords shorter than the minimum", async () => {
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: true, user_id: owner.id });
			const resp = await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "ab" });
			expect(resp.status).toBe(400);
		});

		it("opens the room again when the owner clears the password", async () => {
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: true, user_id: owner.id });
			const cleared = await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: null });
			expect(cleared.status).toBe(200);
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: false, username: "guest" });
			const read = await request(app)
				.get("/api/room/testpassword")
				.auth(token, { type: "bearer" });
			expect(read.status).toBe(200);
		});

		it("flags the room in the public list without exposing the hash", async () => {
			getSessionInfoSpy.mockResolvedValue({ isLoggedIn: true, user_id: owner.id });
			await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: "hunter22" })
				.expect(200);
			// The list only shows public rooms; the fixture defaults to unlisted.
			(await roommanager.getRoom("testpassword")).unwrap().visibility = Visibility.Public;

			const list = await request(app)
				.get("/api/room/list")
				.auth(token, { type: "bearer" })
				.expect(200);
			const entry = list.body.find((room: { name: string }) => room.name === "testpassword");
			expect(entry?.hasPassword).toBe(true);
			// Temporary rooms live in memory; their hash must never ride along either.
			const hash = (await roommanager.getRoom("testpassword")).unwrap().passwordHash;
			expect(hash).toBeTruthy();
			expect(JSON.stringify(list.body)).not.toContain(hash);

			await request(app)
				.patch("/api/room/testpassword/password")
				.auth(token, { type: "bearer" })
				.send({ password: null })
				.expect(200);
			const cleared = await request(app)
				.get("/api/room/list")
				.auth(token, { type: "bearer" })
				.expect(200);
			expect(
				cleared.body.find((room: { name: string }) => room.name === "testpassword")
					?.hasPassword,
			).toBe(false);
		});

		it("reports whether a loaded room is playing", async () => {
			const room = (await roommanager.getRoom("testpassword")).unwrap();
			room.visibility = Visibility.Public;

			room.isPlaying = true;
			const playing = await request(app)
				.get("/api/room/list")
				.auth(token, { type: "bearer" })
				.expect(200);
			expect(
				playing.body.find((entry: { name: string }) => entry.name === "testpassword")
					?.isPlaying,
			).toBe(true);

			room.isPlaying = false;
			const paused = await request(app)
				.get("/api/room/list")
				.auth(token, { type: "bearer" })
				.expect(200);
			expect(
				paused.body.find((entry: { name: string }) => entry.name === "testpassword")
					?.isPlaying,
			).toBe(false);
		});
	});
});
