import _ from "lodash";
import { getLogger } from "../logger.js";
import roommanager from "../roommanager.js";
import { Visibility, type RoomSettings } from "ott-common/models/types.js";
import type { VideoAdd } from "ott-common/models/video.js";
import { MAX_ROOM_LIST_QUERY_LENGTH, MAX_SUBTITLE_UPLOAD_BYTES } from "ott-common/constants.js";
import {
	getUploadedSubtitleId,
	normalizeVtt,
	srtToVtt,
	type SubtitleFormat,
} from "ott-common/subtitles.js";
import { MAX_SUBTITLE_UPLOADS_PER_ROOM } from "../storage/subtitle.js";
import { sanitizePublicVideoSource } from "../public-video-source.js";
import { consumeRateLimitPoints, queueAddRateLimitPoints } from "../rate-limit.js";
import {
	BadApiArgumentException,
	FeatureDisabledException,
	InvalidRoomPassword,
	RoomAccessDeniedException,
	RoomNotFoundException,
	RoomPasswordRequired,
} from "../exceptions.js";
import {
	InvalidTokenException,
	OttException,
	PermissionDeniedException,
} from "ott-common/exceptions.js";
import express, { type RequestHandler, type ErrorRequestHandler } from "express";
import clientmanager from "../clientmanager.js";
import {
	type ApplySettingsRequest,
	RoomRequestType,
	type UndoRequest,
	type AddRequest,
	type UpdateQueueItemRequest,
} from "ott-common/models/messages.js";
import storage from "../storage.js";
import {
	getOpenRoomNames,
	normalizeRoomListPagination,
	ROOM_LIST_DEFAULT_LIMIT,
	ROOM_LIST_MAX_LIMIT,
} from "../storage/room.js";
import { Grants } from "ott-common/permissions.js";

/** Integer query parameters: anything that is not a plain integer string is rejected. */
const INTEGER_QUERY_RE = /^-?\d+$/;
import type {
	OttApiRequestAddToQueue,
	OttApiRequestPatchRoom,
	OttApiRequestRemoveFromQueue,
	OttApiRequestUpdateQueueItem,
	OttApiRequestRoomCreate,
	OttApiRequestVote,
	OttApiResponseGetRoom,
	OttApiResponseRoomCreate,
	OttApiResponseRoomGenerate,
	OttResponseBody,
	OttClaimRequest,
	RoomListItem,
} from "ott-common/models/rest-api.js";
import { safeCompareApiKey } from "../admin.js";
import { avatarUrlForUser } from "../avatar.js";
import { v4 as uuidv4 } from "uuid";
import { counterHttpErrors } from "../metrics.js";
import { conf } from "../ott-config.js";
import {
	OttApiRequestRoomCreateSchema,
	OttApiRequestVoteSchema,
	OttApiRequestAddToQueueSchema,
	OttApiRequestRemoveFromQueueSchema,
	OttApiRequestUpdateQueueItemSchema,
	OttApiRequestPatchRoomSchema,
	OttApiRequestRoomGenerateSchema,
	RoomPasswordSetSchema,
	RoomPasswordVerifySchema,
} from "ott-common/models/zod-schemas.js";
import {
	clearRoomPasswordFailures,
	consumeRoomPasswordAttempt,
	grantRoomAccess,
	hasRoomAccess,
	setRoomPassword,
	verifyRoomPassword,
} from "../room-password.js";
import type { Room } from "../room.js";
import { ZodError } from "zod";
import { fromZodError } from "zod-validation-error";
import { UnloadReason } from "../generated.js";
import { generateClaimSecret, hashClaimSecret, verifyClaimSecret } from "../room-claim.js";
import { assertQueueBatchSize } from "../queue-limits.js";
import { getRoomShareCardPng, getRoomShareCardSvg } from "../share-card.js";

const router = express.Router();
const log = getLogger("api/room");

router.get("/list", async (req, res, next) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
		return;
	}
	const isAuthorized = safeCompareApiKey(req.get("apikey"));
	if (req.get("apikey") && !isAuthorized) {
		log.warn(
			`Unauthorized request to room list endpoint: ip=${req.ip} forward-ip=${(
				req.headers["x-forwarded-for"] ?? "not-present"
			).toString()} user-agent=${req.headers["user-agent"]}`,
		);
		res.status(400).json({
			success: false,
			error: "apikey is invalid",
		});
		return;
	}
	const parsePagination = (value: unknown, fallback: number): number | null => {
		if (value === undefined) {
			return fallback;
		}
		if (typeof value !== "string" || !INTEGER_QUERY_RE.test(value)) {
			return null;
		}
		const number = Number(value);
		return Number.isSafeInteger(number) ? number : null;
	};
	const requestedLimit = parsePagination(req.query.limit, ROOM_LIST_DEFAULT_LIMIT);
	const requestedOffset = parsePagination(req.query.offset, 0);
	if (requestedLimit === null || requestedOffset === null) {
		res.status(400).json({ success: false, error: "limit and offset must be integers" });
		return;
	}
	const { limit, offset } = normalizeRoomListPagination(requestedLimit, requestedOffset);
	let rawQuery = "";
	if (req.query.q !== undefined) {
		if (typeof req.query.q !== "string") {
			res.status(400).json({ success: false, error: "q must be a string" });
			return;
		}
		rawQuery = req.query.q.trim();
		if (rawQuery.length > MAX_ROOM_LIST_QUERY_LENGTH) {
			res.status(400).json({
				success: false,
				error: `q must be at most ${MAX_ROOM_LIST_QUERY_LENGTH} characters`,
			});
			return;
		}
	}
	let openOnly = false;
	if (req.query.open !== undefined) {
		if (req.query.open === "1") {
			openOnly = true;
		} else if (req.query.open !== "0") {
			res.status(400).json({ success: false, error: "open must be 0 or 1" });
			return;
		}
	}
	const searchQuery = rawQuery.toLowerCase();
	const matchesSearch = (room: Room): boolean =>
		searchQuery === "" ||
		room.name.toLowerCase().includes(searchQuery) ||
		room.title.toLowerCase().includes(searchQuery) ||
		room.description.toLowerCase().includes(searchQuery);
	if (req.query.view === "open-names") {
		try {
			const page = await getOpenRoomNames(limit, offset, {
				q: searchQuery,
				open: openOnly,
			});
			const live = new Map(roommanager.rooms.map(room => [room.name.toLowerCase(), room]));
			page.names = page.names.filter(name => {
				const room = live.get(name.toLowerCase());
				return (
					!room ||
					(room.visibility === Visibility.Public &&
						!room.hasPassword &&
						!room.isTemporary &&
						matchesSearch(room))
				);
			});
			res.set("Cache-Control", "no-store").json(page);
		} catch (error) {
			next(error);
		}
		return;
	}
	let rooms: RoomListItem[] = [];
	const loadedNames = new Set(roommanager.rooms.map(room => room.name.toLowerCase()));
	for (const room of roommanager.rooms) {
		if (openOnly) {
			if (room.visibility !== Visibility.Public || room.hasPassword) {
				continue;
			}
		} else if (room.visibility !== Visibility.Public && !isAuthorized) {
			continue;
		}
		if (!matchesSearch(room)) {
			continue;
		}
		const obj: RoomListItem = {
			name: room.name,
			title: room.title,
			description: room.description,
			isTemporary: room.isTemporary,
			visibility: room.visibility,
			queueMode: room.queueMode,
			currentSource: room.currentSource,
			users: room.users.length,
			hasPassword: room.hasPassword,
			// Only a loaded room knows this; saved-room rows below never set it.
			isPlaying: room.isPlaying,
			owner: room.owner
				? {
						username: room.owner.username,
						avatarUrl: avatarUrlForUser(room.owner),
					}
				: null,
		};
		rooms.push(obj);
	}
	// At most rooms.length live entries can sort before a saved row. Skip only
	// rows guaranteed to precede this page; exclude live duplicates *before* SQL OFFSET.
	const savedStart = Math.max(0, offset - rooms.length);
	const pageStart = offset - savedStart;
	let resultStart = pageStart;
	const includeUnlisted = isAuthorized && !openOnly;
	const hasFilter = searchQuery !== "" || openOnly;
	if (hasFilter) {
		// Filtered directories merge live rooms with matching saved rows before paging.
		// Fetching offset + limit candidates bounds work and keeps pages duplicate-free.
		const ROOM_LIST_FILTERED_CANDIDATE_LIMIT = 500;
		const targetCount = Math.min(ROOM_LIST_FILTERED_CANDIDATE_LIMIT, offset + limit);
		resultStart = offset;
		const excluded = loadedNames.size > 0 ? [...loadedNames] : [];
		try {
			let savedOffset = 0;
			let savedCount = 0;
			while (savedCount < targetCount) {
				const batchLimit = Math.min(ROOM_LIST_MAX_LIMIT, targetCount - savedCount);
				const batch = await storage.getPermanentRoomList(
					includeUnlisted,
					batchLimit,
					savedOffset,
					excluded,
					{ q: searchQuery, open: openOnly },
				);
				rooms.push(...batch.filter(room => !loadedNames.has(room.name.toLowerCase())));
				savedCount += batch.length;
				if (batch.length < batchLimit) {
					break;
				}
				savedOffset += batch.length;
			}
		} catch (error) {
			next(error);
			return;
		}
	} else {
		const activeCount = rooms.filter(room => room.users > 0).length;
		const excluded = savedStart > 0 && loadedNames.size > 0 ? [...loadedNames] : undefined;
		try {
			let savedOffset = savedStart;
			let remaining = pageStart + limit - activeCount;
			while (remaining > 0) {
				const batchLimit = Math.min(ROOM_LIST_MAX_LIMIT, remaining);
				const batch = excluded
					? await storage.getPermanentRoomList(
							isAuthorized,
							batchLimit,
							savedOffset,
							excluded,
						)
					: await storage.getPermanentRoomList(isAuthorized, batchLimit, savedOffset);
				const saved = batch.filter(room => !loadedNames.has(room.name.toLowerCase()));
				rooms.push(...saved);
				remaining -= saved.length;
				if (batch.length < batchLimit) {
					break;
				}
				savedOffset += batch.length;
			}
		} catch (error) {
			next(error);
			return;
		}
	}
	// A public directory does not grant access to a password-protected media source,
	// and must never leak embedded credentials (like Emby api_key) in public room metadata.
	if (!isAuthorized) {
		rooms = rooms.map(room => ({
			...room,
			currentSource: room.hasPassword ? null : sanitizePublicVideoSource(room.currentSource),
		}));
	}
	rooms = _.orderBy(rooms, ["users", "name"], ["desc", "asc"]);
	res.json(rooms.slice(resultStart, resultStart + limit));
});

const generateRoom: RequestHandler<unknown, OttResponseBody<OttApiResponseRoomGenerate>> = async (
	req,
	res,
) => {
	if (!conf.get("room.enable_create_temporary")) {
		throw new FeatureDisabledException("Temporary rooms are disabled.");
	}

	const body = OttApiRequestRoomGenerateSchema.parse(req.body);

	const points = 50;
	if (!(await consumeRateLimitPoints(res, req.ip, points))) {
		return;
	}
	const roomName = uuidv4();
	log.debug(`Generating room: ${roomName}`);
	await roommanager.createRoom({
		name: roomName,
		isTemporary: true,
		owner: req.user,
		...body,
	});
	log.info(`room generated: ip=${req.ip} user-agent=${req.headers["user-agent"]}`);
	res.status(201).json({
		success: true,
		room: roomName,
	});
};

const createRoom: RequestHandler<
	unknown,
	OttResponseBody<OttApiResponseRoomCreate>,
	OttApiRequestRoomCreate
> = async (req, res) => {
	const body = OttApiRequestRoomCreateSchema.parse(req.body);

	if (body.isTemporary && !conf.get("room.enable_create_temporary")) {
		throw new FeatureDisabledException("Temporary rooms are disabled.");
	} else if (!body.isTemporary && !conf.get("room.enable_create_permanent")) {
		throw new FeatureDisabledException("Permanent rooms are disabled.");
	}
	if (body.visibility === Visibility.Private && !body.password) {
		// Private means "not listed" for legacy rooms; a new one must not be created
		// without the password that turns that label into actual access control.
		throw new BadApiArgumentException("visibility", "Private rooms require a password");
	}

	if (!body.isTemporary && !req.user && !conf.get("room.allow_anonymous_permanent_rooms")) {
		res.status(401).json({
			success: false,
			error: {
				name: "Unauthorized",
				message: "Must be logged in to create a permanent room.",
			},
		});
		return;
	}

	let points = 50;

	if (!body.isTemporary) {
		points *= 4;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, points))) {
		return;
	}

	let claimSecret: string | undefined;
	let claimSecretHash: string | null | undefined;
	// Only unowned permanent rooms need a claim secret. A logged-in creator is the owner
	// immediately, so there is nothing to claim later.
	if (!body.isTemporary && !req.user) {
		claimSecret = generateClaimSecret();
		claimSecretHash = hashClaimSecret(claimSecret);
	}
	if (req.user) {
		await roommanager.createRoom({ ...body, owner: req.user, claimSecretHash });
	} else {
		await roommanager.createRoom({ ...body, claimSecretHash });
	}
	log.info(
		`${body.isTemporary ? "Temporary" : "Permanent"} room created: name=${body.name} ip=${
			req.ip
		} user-agent=${req.headers["user-agent"]}`,
	);
	res.status(201).json({
		success: true,
		...(claimSecret ? { claimSecret } : {}),
	});
};

const getRoom: RequestHandler<{ name: string }, OttApiResponseGetRoom, unknown> = async (
	req,
	res,
) => {
	// Reading a room can lazily load it into memory and run its tick; charge for it.
	if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
		return;
	}
	const room = await getRoomChecked(req);
	const resp: OttApiResponseGetRoom = {
		..._.cloneDeep(
			_.pick(room, [
				"name",
				"title",
				"description",
				"isTemporary",
				"visibility",
				"queueMode",
				"users",
				"grants",
				"autoSkipSegmentCategories",
				"restoreQueueBehavior",
				"enableVoteSkip",
				"bufferGateMode",
			]),
		),
		queue: room.queue.items,
		hasOwner: !!room.owner,
	};
	res.json(resp);
};

function isClaimRequest(request: OttApiRequestPatchRoom): request is OttClaimRequest {
	return "claim" in request;
}

const patchRoom: RequestHandler<{ name: string }, unknown, OttApiRequestPatchRoom> = async (
	req,
	res,
) => {
	const body = OttApiRequestPatchRoomSchema.parse(req.body);
	// A settings patch persists the whole row for permanent rooms; keep it on the same
	// budget class as the other write endpoints.
	if (!(await consumeRateLimitPoints(res, req.ip, 10))) {
		return;
	}

	const token = req.token;
	if (!token) {
		throw new InvalidTokenException();
	}

	const room = await getRoomChecked(req);

	if (isClaimRequest(body)) {
		if (body.claim) {
			if (room.owner) {
				throw new BadApiArgumentException("claim", `Room already has owner.`);
			}

			if (req.user) {
				// New permanent rooms always carry a one-time claim secret. Legacy unowned rows
				// have no hash and stay claimable by any logged-in user as a transition path.
				let storedClaimHash = room.claimSecretHash;
				if (!room.isTemporary && !storedClaimHash) {
					storedClaimHash = await storage.getRoomClaimSecretHash(room.name);
				}
				if (storedClaimHash) {
					if (
						!body.claimSecret ||
						!verifyClaimSecret(body.claimSecret, storedClaimHash)
					) {
						throw new RoomAccessDeniedException("Invalid or missing claim secret.");
					}
				}
				log.info(`Room ${room.name} claimed by ${req.user.username} (${req.user.id})`);
				room.owner = req.user;
				// Persist the owner before answering: a claim that is lost on the next reload
				// would let the room look unowned again while the caller already saw success.
				await room.sync();
				if (storedClaimHash) {
					// The secret is single-use: clear it as soon as the claim succeeds.
					room.claimSecretHash = null;
					if (!room.isTemporary) {
						const cleared = await storage.updateRoom({
							name: room.name,
							claimSecretHash: null,
						});
						if (!cleared) {
							log.warn(`Failed to clear claim secret for room ${room.name}`);
						}
					}
				}
				// HACK: force the room to send the updated user info to the client
				for (const user of room.realusers) {
					if (user.user_id === room.owner?.id) {
						await room.syncUser(room.getUserInfo(user.id));
						break;
					}
				}
			} else {
				res.status(401).json({
					success: false,
					error: {
						message: "Must be logged in to claim room ownership.",
					},
				});
				return;
			}
		}
	} else {
		// Only convert grants when the client actually sent them: `new Grants(undefined)`
		// falls back to the default masks, which would silently reset any role whose
		// permissions were customized on every settings patch.
		const { grants, ...rest } = body;
		const newBody: Partial<RoomSettings> = { ...rest };
		if (grants !== undefined) {
			newBody.grants = new Grants(grants);
		}
		const roomRequest: ApplySettingsRequest = {
			type: RoomRequestType.ApplySettingsRequest,
			settings: newBody,
		};

		await room.processUnauthorizedRequest(roomRequest, { token });
	}

	if (!room.isTemporary) {
		try {
			// Only the settings this endpoint can change, never the whole Room. `updateRoom`
			// maps undefined-and-null fields by hand, and a running room's `prevQueue` is null
			// (the queue checkpoint lives in Redis while the room is loaded), so passing the
			// object wrote null over the durable queue checkpoint on every settings patch.
			await storage.updateRoom({
				name: room.name,
				title: room.title,
				description: room.description,
				visibility: room.visibility,
				queueMode: room.queueMode,
				autoSkipSegmentCategories: room.autoSkipSegmentCategories,
				restoreQueueBehavior: room.restoreQueueBehavior,
				enableVoteSkip: room.enableVoteSkip,
				bufferGateMode: room.bufferGateMode,
				danmakuSource: room.danmakuSource,
			});
		} catch (err) {
			if (err instanceof Error) {
				log.error(`Failed to update room: ${err.message} ${err.stack}`);
			} else {
				log.error(`Failed to update room`);
			}
			res.status(500).json({
				success: false,
			});
			return;
		}
	}

	res.json({
		success: true,
	});
};

const deleteRoom: RequestHandler<
	{ name: string },
	OttResponseBody<unknown>,
	unknown,
	{ permanent?: string }
> = async (req, res) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
		return;
	}
	// If permanent=true, allow the room owner to permanently delete their own room (DB + unload)
	const permanent = req.query.permanent === "true";

	if (permanent) {
		// Must be logged in
		if (!req.user) {
			res.status(401).json({
				success: false,
				error: {
					name: "Unauthorized",
					message: "Must be logged in to permanently delete a room.",
				},
			});
			return;
		}

		// Load the room (loads from storage if needed) to validate ownership
		const room = await getRoomChecked(req);

		// Only permanent rooms can be permanently deleted
		if (room.isTemporary) {
			res.status(400).json({
				success: false,
				error: {
					name: "BadApiArgumentException",
					message: "Temporary rooms cannot be permanently deleted.",
				},
			});
			return;
		}

		// Only the owner can permanently delete
		if (!room.owner || room.owner.id !== req.user.id) {
			res.status(403).json({
				success: false,
				error: {
					name: "PermissionDeniedException",
					message: "Only the owner can permanently delete this room.",
				},
			});
			return;
		}

		// Unload and delete from storage using canonical room name
		const canonicalName = room.name;
		await roommanager.unloadRoom(canonicalName, UnloadReason.Admin);
		try {
			await storage.deleteRoom(canonicalName);
		} catch (err) {
			if (err instanceof Error) {
				log.error(`Failed to delete room from storage: ${err.message} ${err.stack}`);
			} else {
				log.error(`Failed to delete room from storage`);
			}
			res.status(500).json({
				success: false,
				error: {
					name: "Unknown",
					message: "Failed to delete room from storage.",
				},
			});
			return;
		}

		res.json({
			success: true,
		});
		return;
	}

	// If not permanent deletion, require admin apikey to unload a room.
	// safeCompareApiKey returns false when no key is configured, so an empty
	// apikey header can no longer pass on an instance that has none set.
	const isAuthorized = safeCompareApiKey(req.get("apikey"));
	if (!isAuthorized) {
		res.status(400).json({
			success: false,
			error: {
				name: "Unauthorized",
				message: "Admin apikey is required to unload a room.",
			},
		});
		return;
	}
	await roommanager.unloadRoom(req.params.name, UnloadReason.Admin);
	res.json({
		success: true,
	});
};

const undoEvent: RequestHandler<{ name: string }> = async (req, res) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 2))) {
		return;
	}
	if (!req.token) {
		throw new InvalidTokenException();
	}
	const data = req.body?.data;
	const event =
		data && typeof data === "object" && "event" in data
			? (data as { event?: unknown }).event
			: undefined;
	if (!event || typeof event !== "object") {
		throw new BadApiArgumentException("event", "Invalid undo event");
	}
	const client = clientmanager.getClientByToken(req.token, req.params.name);
	const request: UndoRequest = {
		type: RoomRequestType.UndoRequest,
		event: event as UndoRequest["event"],
	};

	await clientmanager.makeRoomRequest(client, request);
	res.json({
		success: true,
	});
};

const addVote: RequestHandler<{ name: string }, unknown, OttApiRequestVote> = async (req, res) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 1))) {
		return;
	}
	const body = OttApiRequestVoteSchema.parse(req.body);

	if (!req.token) {
		throw new InvalidTokenException();
	}

	const client = clientmanager.getClientByToken(req.token, req.params.name);
	await clientmanager.makeRoomRequest(client, {
		type: RoomRequestType.VoteRequest,
		video: { service: body.service, id: body.id },
		add: true,
	});
	res.json({
		success: true,
	});
};

const removeVote: RequestHandler<{ name: string }, unknown, OttApiRequestVote> = async (
	req,
	res,
) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 1))) {
		return;
	}
	const body = OttApiRequestVoteSchema.parse(req.body);

	if (!req.token) {
		throw new InvalidTokenException();
	}

	const client = clientmanager.getClientByToken(req.token, req.params.name);
	await clientmanager.makeRoomRequest(client, {
		type: RoomRequestType.VoteRequest,
		video: { service: body.service, id: body.id },
		add: false,
	});
	res.json({
		success: true,
	});
};

const addToQueue: RequestHandler<
	{ name: string },
	OttResponseBody<unknown>,
	OttApiRequestAddToQueue
> = async (req, res) => {
	const body = OttApiRequestAddToQueueSchema.parse(req.body);
	const token = req.token;
	if (!token) {
		throw new InvalidTokenException();
	}
	if ("videos" in body) {
		assertQueueBatchSize(body.videos.length);
	}
	const itemCount = "videos" in body ? body.videos.length : 1;
	const points = queueAddRateLimitPoints(itemCount);
	if (!(await consumeRateLimitPoints(res, req.ip, points))) {
		return;
	}
	const room = await getRoomChecked(req);

	let roomRequest: AddRequest;
	if ("videos" in body) {
		roomRequest = {
			type: RoomRequestType.AddRequest,
			videos: body.videos.map(video => ({
				...video,
				// null means "no subtitle"; the room only ever stores strings.
				subtitleUrl: video.subtitleUrl ?? undefined,
			})),
		};
	} else if ("url" in body) {
		roomRequest = {
			type: RoomRequestType.AddRequest,
			url: body.url,
		};
	} else {
		// Do not emit a `subtitleUrl: undefined` key: the room stores what it is given and
		// undo echoes are matched with _.isEqual, where a present-but-undefined key never
		// equals an absent one — which made every single-video undo fail to match.
		const video: VideoAdd = {
			service: body.service,
			id: body.id,
		};
		if (body.subtitleUrl != null) {
			video.subtitleUrl = body.subtitleUrl;
		}
		if (body.metadata != null) {
			video.metadata = body.metadata;
		}
		roomRequest = {
			type: RoomRequestType.AddRequest,
			video,
		};
	}

	await room.processUnauthorizedRequest(roomRequest, { token });
	res.json({
		success: true,
	});
};

const removeFromQueue: RequestHandler<
	{ name: string },
	OttResponseBody<unknown>,
	OttApiRequestRemoveFromQueue
> = async (req, res) => {
	const body = OttApiRequestRemoveFromQueueSchema.parse(req.body);
	const token = req.token;
	if (!token) {
		throw new InvalidTokenException();
	}
	const points = 5;
	if (!(await consumeRateLimitPoints(res, req.ip, points))) {
		return;
	}
	const room = await getRoomChecked(req);

	await room.processUnauthorizedRequest(
		{
			type: RoomRequestType.RemoveRequest,
			video: { service: body.service, id: body.id },
		},
		{ token },
	);
	res.json({
		success: true,
	});
};

const updateQueueItem: RequestHandler<
	{ name: string },
	OttResponseBody<unknown>,
	OttApiRequestUpdateQueueItem
> = async (req, res) => {
	const body = OttApiRequestUpdateQueueItemSchema.parse(req.body);
	const token = req.token;
	if (!token) {
		throw new InvalidTokenException();
	}
	const points = 5;
	if (!(await consumeRateLimitPoints(res, req.ip, points))) {
		return;
	}
	const room = await getRoomChecked(req);
	const update: UpdateQueueItemRequest["update"] = {};
	// Only pass the key when the client sent it: an omitted subtitleUrl must leave the
	// current track untouched, while null is an explicit clear.
	if (Object.hasOwn(body, "subtitleUrl")) {
		update.subtitleUrl = body.subtitleUrl ?? undefined;
	}
	if (body.source !== undefined) {
		update.source = body.source;
	}
	const roomRequest: UpdateQueueItemRequest = {
		type: RoomRequestType.UpdateQueueItemRequest,
		video: { service: body.service, id: body.id },
		update,
	};
	await room.processUnauthorizedRequest(roomRequest, { token });
	res.json({
		success: true,
	});
};

const SUBTITLE_FILENAME_EXTENSION = /\.([A-Za-z0-9]+)$/;
const SUBTITLE_SRT_EXTENSION = /\.srt$/i;
const TRAILING_SLASH = /\/$/;

function subtitleFormatFromFilename(filename: string): SubtitleFormat | null {
	const match = SUBTITLE_FILENAME_EXTENSION.exec(filename.trim());
	if (!match) {
		return null;
	}
	switch (match[1].toLowerCase()) {
		case "vtt":
			return "vtt";
		case "ass":
		case "ssa":
			return "ass";
		case "srt":
			return "vtt";
		default:
			return null;
	}
}

function prepareUploadedSubtitle(
	content: string,
	filename: string,
): {
	format: SubtitleFormat;
	content: string;
} {
	const format = subtitleFormatFromFilename(filename);
	if (!format) {
		throw new BadApiArgumentException(
			"filename",
			"Subtitle file must be .vtt, .ass, .ssa, or .srt",
		);
	}
	const trimmed = content.trim();
	if (trimmed.length === 0) {
		throw new BadApiArgumentException("content", "Subtitle file is empty");
	}
	if (Buffer.byteLength(content, "utf8") > MAX_SUBTITLE_UPLOAD_BYTES) {
		throw new BadApiArgumentException("content", "Subtitle file is too large");
	}
	const isSrt = SUBTITLE_SRT_EXTENSION.test(filename.trim());
	if (format === "vtt") {
		const converted = isSrt ? srtToVtt(content) : normalizeVtt(content);
		if (!converted.includes("-->")) {
			throw new BadApiArgumentException("content", "Subtitle file contains no cues");
		}
		return { format, content: converted };
	}
	if (!trimmed.includes("Dialogue:") && !trimmed.includes("[Events]")) {
		throw new BadApiArgumentException("content", "Subtitle file is not a valid ASS document");
	}
	return { format, content: `${trimmed}\n` };
}

const uploadSubtitle: RequestHandler<{ name: string }, OttResponseBody<{ url: string }>> = async (
	req,
	res,
) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 10))) {
		return;
	}
	const token = req.token;
	if (!token) {
		throw new InvalidTokenException();
	}
	const room = await getRoomChecked(req);
	const context = await room.deriveRequestContext({ token });
	room.grants.check(context.role, "manage-queue.edit");

	const filename =
		typeof req.query.filename === "string"
			? req.query.filename
			: (req.get("x-subtitle-filename") ?? "");
	if (filename.length === 0 || filename.length > 200) {
		throw new BadApiArgumentException("filename", "Invalid subtitle filename");
	}
	if (typeof req.body !== "string") {
		throw new BadApiArgumentException("content", "Expected a plain-text subtitle body");
	}
	if ((await storage.countSubtitleUploads(room.name)) >= MAX_SUBTITLE_UPLOADS_PER_ROOM) {
		const referencedIds = new Set<string>();
		const collectFromItems = (
			items: Iterable<{ subtitleUrl?: string | null } | null | undefined>,
		) => {
			for (const item of items) {
				const id = item?.subtitleUrl ? getUploadedSubtitleId(item.subtitleUrl) : null;
				if (id) {
					referencedIds.add(id);
				}
			}
		};
		collectFromItems([room.currentSource]);
		collectFromItems(room.queue.items);
		collectFromItems(room.prevQueue ?? []);
		const storedRoom = await storage.getRoomByName(room.name);
		collectFromItems(storedRoom?.prevQueue ?? []);
		const evicted = await storage.evictOldestUnreferencedSubtitleUploads(
			room.name,
			referencedIds,
		);
		if (evicted === 0) {
			throw new BadApiArgumentException(
				"subtitle",
				`This room already has ${MAX_SUBTITLE_UPLOADS_PER_ROOM} uploaded subtitles`,
			);
		}
	}
	const prepared = prepareUploadedSubtitle(req.body, filename);
	const upload = await storage.addSubtitleUpload(room.name, prepared.format, prepared.content);
	const base = conf.get("base_url").replace(TRAILING_SLASH, "");
	res.json({
		success: true,
		url: `${base}/api/subtitle/${upload.id}.${upload.format}`,
	});
};

const errorHandler: ErrorRequestHandler = (err: Error, req, res) => {
	counterHttpErrors.labels({ error: err.name }).inc();
	if (err instanceof OttException) {
		log.debug(`OttException: path=${req.path} name=${err.name}`);
		// FIXME: allow for type narrowing based on err.name
		if (err.name === "RoomNotFoundException") {
			res.status(404).json({
				success: false,
				error: {
					name: err.name,
					message: "Room not found",
				},
			});
		} else if (
			err.name === "RoomPasswordRequired" ||
			err.name === "InvalidRoomPassword" ||
			err.name === "MissingToken" ||
			err.name === "InvalidTokenException"
		) {
			res.status(401).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
		} else if (
			err.name === "VideoAlreadyQueuedException" ||
			err.name === "ClientNotFoundInRoomException" ||
			err.name === "UndoEventUnavailable"
		) {
			log.warn(`Failed to post video: ${err.name}`);
			res.status(400).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
		} else if (err.name === "BadApiArgumentException") {
			const e = err as BadApiArgumentException;
			res.status(400).json({
				success: false,
				error: {
					name: "BadApiArgumentException",
					message: err.message,
					arg: e.arg,
					reason: e.reason,
				},
			});
		} else if (
			err.name === "RoomAccessDeniedException" ||
			err.name === "PermissionDeniedException"
		) {
			res.status(403).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
		} else if (err.name === "FeatureDisabledException") {
			// biome-ignore lint/correctness/noUnusedVariables: biome migration
			const e = err as FeatureDisabledException;
			res.status(403).json({
				success: false,
				error: {
					name: "FeatureDisabledException",
					message: err.message,
				},
			});
		} else {
			res.status(400).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
		}
	} else if (err instanceof ZodError) {
		err = fromZodError(err);
		res.status(400).json({
			success: false,
			error: {
				...err,
				message: err.message,
			},
		});
	} else {
		log.error(`Unhandled exception: path=${req.path} ${err.name} ${err.message} ${err.stack}`);
		res.status(500).json({
			success: false,
			error: {
				name: "Unknown",
				message: "An unknown error occurred. Try again later.",
			},
		});
	}
};

// HACK: Ideally, this error handling would be handled with a proper express error handler.
// I was not able to figure out how to make it work in this context, so this is what we are stuck with.
router.post("/generate", async (req, res, next) => {
	try {
		await generateRoom(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post("/create", async (req, res, next) => {
	try {
		await createRoom(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

const SHARE_IMAGE_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

router.get("/:name/og-image.png", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, `share-card:${req.ip}`, 5))) {
			return;
		}
		const png = await getRoomShareCardPng(req.params.name);
		res.set("Cache-Control", SHARE_IMAGE_CACHE_CONTROL);
		res.set("Content-Type", "image/png");
		res.send(png);
	} catch (e) {
		next(e);
	}
});

router.get("/:name/og-image.svg", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, `share-card:${req.ip}`, 5))) {
			return;
		}
		const svg = await getRoomShareCardSvg(req.params.name);
		res.set("Cache-Control", SHARE_IMAGE_CACHE_CONTROL);
		res.set("Content-Type", "image/svg+xml; charset=utf-8");
		res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
		res.send(svg);
	} catch (e) {
		next(e);
	}
});

router.get("/:name", async (req, res, next) => {
	try {
		await getRoom(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.patch("/:name", async (req, res, next) => {
	try {
		await patchRoom(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.delete("/:name", async (req, res, next) => {
	try {
		await deleteRoom(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post("/:name/undo", async (req, res, next) => {
	try {
		await undoEvent(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post("/:name/vote", async (req, res, next) => {
	try {
		await addVote(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.delete("/:name/vote", async (req, res, next) => {
	try {
		await removeVote(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post("/:name/queue", async (req, res, next) => {
	try {
		await addToQueue(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.patch("/:name/queue", async (req, res, next) => {
	try {
		await updateQueueItem(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post(
	"/:name/subtitle",
	express.text({
		type: ["text/plain", "text/vtt", "text/x-ssa", "application/x-subrip"],
		limit: MAX_SUBTITLE_UPLOAD_BYTES,
	}),
	async (req, res, next) => {
		try {
			await uploadSubtitle(req, res, next);
		} catch (e) {
			errorHandler(e, req, res, next);
		}
	},
);

router.delete("/:name/queue", async (req, res, next) => {
	try {
		await removeFromQueue(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

async function getRoomChecked(req: express.Request<{ name: string }>): Promise<Room> {
	const room = (await roommanager.getRoom(req.params.name)).unwrap();
	if (room.owner && req.user && (await storage.hasBlocked(room.owner.id, req.user.id))) {
		// A blocked viewer must not bypass the websocket join check over REST.
		throw new RoomAccessDeniedException();
	}
	if (
		!safeCompareApiKey(req.get("apikey")) &&
		!(await hasRoomAccess(room, req.token, req.ottsession))
	) {
		throw new RoomPasswordRequired(room.name);
	}
	return room;
}

router.post("/:name/promote", async (req, res, next) => {
	try {
		await promoteRoomHandler(req, res);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

/**
 * Keep a temporary room as a permanent one, under the same name.
 *
 * The room is claimed when it has no owner yet: that is the same trust level the existing
 * `claim` patch already grants any logged-in user, and temporary room names are uuids, so
 * there is nothing worth squatting here.
 */
const promoteRoomHandler = async (
	req: express.Request<{ name: string }>,
	res: express.Response,
): Promise<void> => {
	if (!conf.get("room.enable_create_permanent")) {
		throw new FeatureDisabledException("Permanent rooms are disabled.");
	}
	if (!(await consumeRateLimitPoints(res, req.ip, 50))) {
		return;
	}
	if (!req.user) {
		res.status(401).json({
			success: false,
			error: { message: "Must be logged in to keep a room." },
		});
		return;
	}
	const room = await getRoomChecked(req);
	if (!room.isTemporary) {
		// Retried after a lost response: the caller wanted the room kept, and it is.
		res.json({ success: true, room: room.name });
		return;
	}
	if (room.owner && room.owner.id !== req.user.id) {
		throw new PermissionDeniedException("configure-room.promote");
	}
	if (!room.owner) {
		room.owner = req.user;
	}
	await room.promote();
	log.info(`Temporary room kept as permanent: name=${room.name} owner=${req.user.id}`);
	res.json({ success: true, room: room.name });
};

const setRoomPasswordHandler: RequestHandler<{ name: string }> = async (req, res) => {
	if (!(await consumeRateLimitPoints(res, req.ip, 10))) {
		return;
	}
	const body = RoomPasswordSetSchema.parse(req.body);
	const room = (await roommanager.getRoom(req.params.name)).unwrap();
	if (!req.user || !room.owner || room.owner.id !== req.user.id) {
		throw new PermissionDeniedException("configure-room.password");
	}
	if (body.password === null && room.visibility === Visibility.Private) {
		throw new BadApiArgumentException("password", "Private rooms require a password");
	}
	await setRoomPassword(room, body.password);
	if (body.password !== null) {
		clientmanager.revokeRoomPasswordAccess(room);
	}
	res.json({ success: true });
};

const verifyRoomPasswordHandler: RequestHandler<{ name: string }> = async (req, res) => {
	const body = RoomPasswordVerifySchema.parse(req.body);
	const room = (await roommanager.getRoom(req.params.name)).unwrap();
	if (room.owner && req.user && (await storage.hasBlocked(room.owner.id, req.user.id))) {
		throw new RoomNotFoundException(req.params.name);
	}
	if (!room.passwordHash) {
		res.json({ success: true });
		return;
	}
	const retrySeconds = await consumeRoomPasswordAttempt(room.name, req.ip);
	if (retrySeconds > 0) {
		res.set("Retry-After", String(retrySeconds));
		res.status(429).json({
			success: false,
			error: { name: "TooManyRequests", message: "Too many attempts." },
		});
		return;
	}
	if (!(await verifyRoomPassword(room, body.password))) {
		throw new InvalidRoomPassword();
	}
	await clearRoomPasswordFailures(room.name, req.ip);
	if (req.token) {
		await grantRoomAccess(room, req.token);
	}
	res.json({ success: true });
};

router.patch("/:name/password", async (req, res, next) => {
	try {
		await setRoomPasswordHandler(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.post("/:name/password", async (req, res, next) => {
	try {
		await verifyRoomPasswordHandler(req, res, next);
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

const FOLLOW_READ_RATE_LIMIT_POINTS = 2;
const FOLLOW_WRITE_RATE_LIMIT_POINTS = 10;
const FOLLOWED_ROOMS_MAX = 100;

interface RoomFollowTarget {
	name: string;
	visibility: Visibility;
	isTemporary: boolean;
	ownerId: number | null;
	hasPassword: boolean;
	loaded: Room | null;
}

async function resolveRoomFollowTarget(name: string): Promise<RoomFollowTarget | null> {
	const loaded = roommanager.rooms.find(room => room.name.toLowerCase() === name.toLowerCase());
	if (loaded) {
		return {
			name: loaded.name,
			visibility: loaded.visibility,
			isTemporary: loaded.isTemporary,
			ownerId: loaded.owner?.id ?? null,
			hasPassword: !!loaded.passwordHash,
			loaded,
		};
	}
	const saved = await storage.getRoomByName(name);
	if (!saved) {
		return null;
	}
	return {
		name: saved.name,
		visibility: saved.visibility,
		isTemporary: saved.isTemporary,
		ownerId: saved.owner?.id ?? null,
		hasPassword: !!saved.passwordHash,
		loaded: null,
	};
}

function unauthorizedFollow(res: express.Response) {
	res.status(401).json({
		success: false,
		error: {
			name: "Unauthorized",
			message: "Not logged in.",
		},
	});
}

router.get("/:name/follow", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, req.ip, FOLLOW_READ_RATE_LIMIT_POINTS))) {
			return;
		}
		if (!req.user) {
			res.json({ success: true, following: false });
			return;
		}
		const target = await resolveRoomFollowTarget(req.params.name);
		const following = await storage.isFollowingRoom(
			req.user.id,
			target?.name ?? req.params.name,
		);
		res.json({ success: true, following });
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.put("/:name/follow", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, req.ip, FOLLOW_WRITE_RATE_LIMIT_POINTS))) {
			return;
		}
		if (!req.user) {
			unauthorizedFollow(res);
			return;
		}
		const target = await resolveRoomFollowTarget(req.params.name);
		if (!target) {
			throw new RoomNotFoundException(req.params.name);
		}
		if (target.isTemporary) {
			throw new FeatureDisabledException("Only permanent rooms can be followed.");
		}
		if (target.ownerId && (await storage.hasBlocked(target.ownerId, req.user.id))) {
			throw new RoomAccessDeniedException();
		}
		const isOwner = target.ownerId === req.user.id;
		let hasAccess = target.visibility === Visibility.Public || isOwner;
		if (!hasAccess && target.loaded) {
			hasAccess = target.loaded.realusers.some(user => user.user_id === req.user.id);
		}
		if (hasAccess && target.hasPassword && !isOwner) {
			hasAccess = target.loaded
				? await hasRoomAccess(target.loaded, req.token, req.ottsession)
				: false;
		}
		if (!hasAccess) {
			throw new PermissionDeniedException("room.follow");
		}
		const followed = await storage.listFollowedRoomNames(req.user.id);
		const already = followed.some(name => name.toLowerCase() === target.name.toLowerCase());
		if (!already && followed.length >= FOLLOWED_ROOMS_MAX) {
			throw new BadApiArgumentException(
				"follow",
				`Cannot follow more than ${FOLLOWED_ROOMS_MAX} rooms.`,
			);
		}
		await storage.followRoom(req.user.id, target.name);
		res.json({ success: true, following: true });
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

router.delete("/:name/follow", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, req.ip, FOLLOW_WRITE_RATE_LIMIT_POINTS))) {
			return;
		}
		if (!req.user) {
			unauthorizedFollow(res);
			return;
		}
		const target = await resolveRoomFollowTarget(req.params.name);
		await storage.unfollowRoom(req.user.id, target?.name ?? req.params.name);
		res.json({ success: true, following: false });
	} catch (e) {
		errorHandler(e, req, res, next);
	}
});

export default router;
