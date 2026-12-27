import crypto from "node:crypto";
import express, { type Request, type RequestHandler } from "express";
import type {
	OttApiResponseAccount,
	OttApiRequestAccountUpdate,
	OttApiError,
	OttResponseBody,
	PublicUserProfile,
	RoomListItem,
} from "ott-common/models/rest-api.js";
import { Visibility, type QueueMode } from "ott-common/models/types.js";
import { OttApiRequestAccountUpdateSchema } from "ott-common/models/zod-schemas.js";
import {
	AVATAR_CONTENT_TYPES,
	AVATAR_MAX_BYTES,
	avatarUrlForUser,
	isAvatarContentType,
	sanitizeAvatarUpload,
} from "../avatar.js";
import { Op, Sequelize, UniqueConstraintError } from "sequelize";
import {
	RateLimiterMemory,
	type RateLimiterAbstract,
	type RateLimiterRes,
} from "rate-limiter-flexible";
import { Room as DbRoomModel, User as DbUserModel } from "../models/index.js";
import { USERNAME_LENGTH_MAX } from "ott-common/constants.js";
import { RateLimiterRedisv4, consumeRateLimitPoints } from "../rate-limit.js";
import { conf } from "../ott-config.js";
import { redisClient } from "../redisclient.js";
import storage from "../storage.js";
import { getRoomOwnerIdsByNames } from "../storage/room.js";
import usermanager from "../usermanager.js";
import roommanager from "../roommanager.js";
import { disconnectBlockedUser } from "../clientmanager.js";
import { sanitizePublicVideoSource } from "../public-video-source.js";
import { asyncHandler } from "../util/async-handler.js";

const router = express.Router();
const ACCOUNT_READ_RATE_LIMIT_POINTS = 1;
const ACCOUNT_WRITE_RATE_LIMIT_POINTS = 10;
const PROFILE_READ_RATE_LIMIT_POINTS = 5;
const CO_WATCHERS_READ_RATE_LIMIT_POINTS = 5;
const BLOCKS_READ_RATE_LIMIT_POINTS = 5;
const BLOCKS_DELETE_RATE_LIMIT_POINTS = 10;
const CO_WATCHERS_DELETE_RATE_LIMIT_POINTS = 10;
const MAX_ACCOUNT_PASSWORD_ATTEMPTS = 10;

let accountPasswordLimiter: RateLimiterAbstract | null = null;

function getAccountPasswordLimiter(): RateLimiterAbstract {
	if (accountPasswordLimiter) {
		return accountPasswordLimiter;
	}
	const opts = {
		storeClient: redisClient,
		keyPrefix: "account_password_fail",
		points: MAX_ACCOUNT_PASSWORD_ATTEMPTS,
		duration: 60 * 15,
		blockDuration: 60 * 15,
	};
	accountPasswordLimiter =
		conf.get("env") === "test" ? new RateLimiterMemory(opts) : new RateLimiterRedisv4(opts);
	return accountPasswordLimiter;
}

function accountPasswordLimiterKey(userId: number, ip: string): string {
	return `${userId}_${ip}`;
}

async function consumeAccountPasswordAttempt(userId: number, ip: string): Promise<number> {
	if (!conf.get("rate_limit.enabled")) {
		return 0;
	}
	try {
		await getAccountPasswordLimiter().consume(accountPasswordLimiterKey(userId, ip));
		return 0;
	} catch (e) {
		if (e instanceof Error) {
			throw e;
		}
		const blocked = e as RateLimiterRes;
		return Math.max(1, Math.ceil(blocked.msBeforeNext / 1000));
	}
}

async function clearAccountPasswordFailures(userId: number, ip: string): Promise<void> {
	if (!conf.get("rate_limit.enabled")) {
		return;
	}
	try {
		await getAccountPasswordLimiter().delete(accountPasswordLimiterKey(userId, ip));
	} catch {
		// Best effort reset after a verified password.
	}
}

type AccountUpdateError = OttApiError & {
	fields?: string[];
};

function unauthorized(res: express.Response) {
	res.status(401).json({
		success: false,
		error: {
			name: "Unauthorized",
			message: "Not logged in.",
		},
	});
}

function accountPayload(user: NonNullable<Request["user"]>): OttApiResponseAccount {
	return {
		username: user.username,
		email: user.email,
		discordLinked: !!user.discordId,
		hasPassword: !!(user.hash && user.salt),
		avatarUrl: avatarUrlForUser(user),
		bio: user.bio ?? null,
		profileHidden: !!user.profileHidden,
	};
}

// GET /api/user/account
const getAccount: RequestHandler<never, OttResponseBody<OttApiResponseAccount>> = async (
	req,
	res,
) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, ACCOUNT_READ_RATE_LIMIT_POINTS))) {
		return;
	}

	res.json({
		success: true,
		...accountPayload(req.user),
	});
};

// PATCH /api/user/account
const patchAccount: RequestHandler<
	never,
	OttResponseBody<unknown, AccountUpdateError>,
	OttApiRequestAccountUpdate
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, ACCOUNT_WRITE_RATE_LIMIT_POINTS))) {
		return;
	}

	const parsed = OttApiRequestAccountUpdateSchema.safeParse(req.body);
	if (!parsed.success) {
		res.status(400).json({
			success: false,
			error: {
				name: "ValidationError",
				message: parsed.error.issues[0]?.message ?? "Invalid account update request.",
			},
		});
		return;
	}

	const { email, newPassword, bio, profileHidden } = parsed.data;
	const { currentPassword } = parsed.data;
	let profileChanged = false;
	const emailChanged = email !== undefined && req.user.email !== email;
	const needsPasswordReauth =
		(emailChanged || newPassword !== undefined) && !!(req.user.hash || req.user.salt);

	if (needsPasswordReauth) {
		if (!currentPassword) {
			res.status(400).json({
				success: false,
				error: {
					name: "CurrentPasswordRequired",
					message: "Current password is required.",
				},
			});
			return;
		}
		const retrySeconds = await consumeAccountPasswordAttempt(req.user.id, req.ip);
		if (retrySeconds > 0) {
			res.set("Retry-After", String(retrySeconds));
			res.status(429).json({
				success: false,
				error: {
					name: "TooManyRequests",
					message: "Too many attempts.",
				},
			});
			return;
		}

		const isCurrentPasswordValid = await usermanager.verifyUserPassword(
			req.user,
			currentPassword,
		);
		if (!isCurrentPasswordValid) {
			res.status(400).json({
				success: false,
				error: {
					name: "InvalidPassword",
					message: "Current password is incorrect.",
				},
			});
			return;
		}
		await clearAccountPasswordFailures(req.user.id, req.ip);
	}

	if (bio !== undefined) {
		const nextBio = bio.trim() || null;
		if (nextBio !== (req.user.bio ?? null)) {
			req.user.bio = nextBio;
			profileChanged = true;
		}
	}

	if (profileHidden !== undefined && !!req.user.profileHidden !== profileHidden) {
		req.user.profileHidden = profileHidden;
		profileChanged = true;
	}

	if (emailChanged) {
		if (await usermanager.isEmailTaken(email)) {
			res.status(400).json({
				success: false,
				error: {
					name: "AlreadyInUse",
					fields: ["email"],
					message: "Email is already associated with an account.",
				},
			});
			return;
		}

		req.user.email = email;
	}

	if (newPassword !== undefined) {
		try {
			await usermanager.changeUserPassword(req.user, newPassword);
		} catch (err) {
			if (err instanceof UniqueConstraintError) {
				res.status(400).json({
					success: false,
					error: {
						name: "AlreadyInUse",
						fields: ["email"],
						message: "Email is already associated with an account.",
					},
				});
				return;
			}
			res.status(400).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
			return;
		}
	} else if (emailChanged || profileChanged) {
		try {
			await req.user.save();
		} catch (err) {
			if (err instanceof UniqueConstraintError) {
				res.status(400).json({
					success: false,
					error: {
						name: "AlreadyInUse",
						fields: ["email"],
						message: "Email is already associated with an account.",
					},
				});
				return;
			}
			throw err;
		}
	}

	if (profileChanged && req.token) {
		usermanager.notifyUserModified(req.token, req.user.id);
	}

	res.json({
		success: true,
	});
};

// PUT /api/user/account/avatar
const putAvatar: RequestHandler = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, ACCOUNT_WRITE_RATE_LIMIT_POINTS))) {
		return;
	}

	const contentType = req.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
	if (!isAvatarContentType(contentType)) {
		res.status(415).json({
			success: false,
			error: {
				name: "UnsupportedMediaType",
				message: "Avatar must be a JPEG, PNG or WebP image.",
			},
		});
		return;
	}
	const body = req.body;
	if (!Buffer.isBuffer(body) || body.length === 0) {
		res.status(400).json({
			success: false,
			error: {
				name: "InvalidAvatar",
				message: "Avatar image is empty.",
			},
		});
		return;
	}
	const sanitized = await sanitizeAvatarUpload(body, contentType);
	if (!sanitized) {
		res.status(400).json({
			success: false,
			error: {
				name: "InvalidAvatar",
				message: "Avatar must be a valid JPEG, PNG or WebP image.",
			},
		});
		return;
	}

	const version = crypto.randomBytes(8).toString("hex");
	await storage.saveAvatar(req.user.id, sanitized.contentType, sanitized.data, version);
	req.user.avatarVersion = version;
	if (req.token) {
		usermanager.notifyUserModified(req.token, req.user.id);
	}
	res.json({
		success: true,
		...accountPayload(req.user),
	});
};

// DELETE /api/user/account/avatar
const deleteAvatar: RequestHandler = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, ACCOUNT_WRITE_RATE_LIMIT_POINTS))) {
		return;
	}

	await storage.deleteAvatar(req.user.id);
	req.user.avatarVersion = null;
	if (req.token) {
		usermanager.notifyUserModified(req.token, req.user.id);
	}
	res.json({
		success: true,
		...accountPayload(req.user),
	});
};

// DELETE /api/user/account/discord
const deleteDiscordLink: RequestHandler<never, OttResponseBody> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, ACCOUNT_WRITE_RATE_LIMIT_POINTS))) {
		return;
	}

	if (!req.user.discordId) {
		res.status(400).json({
			success: false,
			error: {
				name: "DiscordNotLinked",
				message: "This account is not linked to Discord.",
			},
		});
		return;
	}

	if (!req.user.hash || !req.user.salt) {
		res.status(400).json({
			success: false,
			error: {
				name: "PasswordRequired",
				message: "Add a password before unlinking Discord.",
			},
		});
		return;
	}

	req.user.discordId = null;
	await req.user.save();

	res.json({
		success: true,
	});
};

const CURSOR_RE = /^\d+$/;
// GET /api/user/owned-rooms
// Older clients omit the cursor and still receive the complete list.
// Only rooms from the database are returned. Temporary rooms and live fields are omitted.
const getOwnedRooms: RequestHandler<
	never,
	OttResponseBody<{ data: RoomListItem[]; nextCursor?: number | null }>
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
		return;
	}

	const paged = req.query.after !== undefined;
	const after = Number(req.query.after ?? 0);
	if (
		paged &&
		(typeof req.query.after !== "string" ||
			!CURSOR_RE.test(req.query.after) ||
			!Number.isSafeInteger(after))
	) {
		res.status(400).json({
			success: false,
			error: { name: "BadApiArgumentException", message: "Invalid cursor" },
		});
		return;
	}
	const pageSize = 24;
	const dbRooms = await DbRoomModel.findAll({
		where: { ownerId: req.user.id, ...(paged ? { id: { [Op.gt]: after } } : {}) },
		attributes: [
			"id",
			"name",
			"title",
			"description",
			"visibility",
			"queueMode",
			"passwordHash",
		],
		order: [["id", "ASC"]],
		...(paged ? { limit: pageSize + 1 } : {}),
	});
	const more = paged && dbRooms.length > pageSize;
	if (more) {
		dbRooms.pop();
	}

	const ownedRooms: RoomListItem[] = dbRooms.map(dbRoom => ({
		name: dbRoom.name,
		title: dbRoom.title,
		description: dbRoom.description,
		isTemporary: false,
		visibility: dbRoom.visibility as Visibility,
		queueMode: dbRoom.queueMode as QueueMode,
		currentSource: null,
		users: 0,
		hasPassword: !!dbRoom.passwordHash,
		owner: {
			username: req.user.username,
			avatarUrl: avatarUrlForUser(req.user),
		},
	}));

	res.json({
		success: true,
		data: ownedRooms,
		...(paged ? { nextCursor: more ? dbRooms[dbRooms.length - 1].id : null } : {}),
	});
};

const getFollowedRooms: RequestHandler<never, OttResponseBody<{ data: RoomListItem[] }>> = async (
	req,
	res,
) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
		return;
	}
	const [names, blockerIds] = await Promise.all([
		storage.listFollowedRoomNames(req.user.id),
		storage.listBlockerIds(req.user.id),
	]);
	if (names.length === 0) {
		res.json({ success: true, data: [] });
		return;
	}
	const blockers = new Set(blockerIds);
	const liveByName = new Map(roommanager.rooms.map(room => [room.name.toLowerCase(), room]));
	const offline = names.filter(name => !liveByName.has(name.toLowerCase()));
	const [saved, savedOwnerIds] = offline.length
		? await Promise.all([
				storage.getRoomListByNames(offline, true),
				getRoomOwnerIdsByNames(offline),
			])
		: [[], new Map<string, number | null>()];
	const savedByName = new Map(saved.map(room => [room.name.toLowerCase(), room]));
	const data: RoomListItem[] = [];
	for (const name of names) {
		const live = liveByName.get(name.toLowerCase());
		if (live) {
			const ownerId = live.owner?.id ?? null;
			if (ownerId !== null && blockers.has(ownerId)) {
				continue;
			}
			if (live.visibility === Visibility.Private && ownerId !== req.user.id) {
				continue;
			}
			data.push({
				name: live.name,
				title: live.title,
				description: live.description,
				isTemporary: live.isTemporary,
				visibility: live.visibility,
				queueMode: live.queueMode,
				currentSource: live.hasPassword
					? null
					: sanitizePublicVideoSource(live.currentSource),
				users: live.users.length,
				hasPassword: live.hasPassword,
				isPlaying: live.isPlaying,
				owner: live.owner
					? {
							username: live.owner.username,
							avatarUrl: avatarUrlForUser(live.owner),
						}
					: null,
			});
			continue;
		}
		const row = savedByName.get(name.toLowerCase());
		if (row) {
			const ownerId = savedOwnerIds.get(name.toLowerCase()) ?? null;
			if (ownerId !== null && blockers.has(ownerId)) {
				continue;
			}
			if (row.visibility === Visibility.Private && ownerId !== req.user.id) {
				continue;
			}
			data.push(row);
		}
	}
	res.json({ success: true, data });
};

const getProfile: RequestHandler<{ username: string }, OttResponseBody<PublicUserProfile>> = async (
	req,
	res,
) => {
	if (!(await consumeRateLimitPoints(res, req.ip, PROFILE_READ_RATE_LIMIT_POINTS))) {
		return;
	}
	res.set("Cache-Control", "no-store");
	const notFound = () => {
		res.status(404).json({
			success: false,
			error: {
				name: "UserNotFoundException",
				message: "User not found.",
			},
		});
	};
	const username = req.params.username?.trim();
	if (!username || username.length > USERNAME_LENGTH_MAX) {
		notFound();
		return;
	}
	const user = await DbUserModel.findOne({
		where: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("username")),
			username.toLowerCase(),
		),
	});
	const isSelf = !!req.user && !!user && req.user.id === user.id;
	if (!user || (user.profileHidden && !isSelf)) {
		notFound();
		return;
	}
	if (!isSelf && req.user && (await storage.isBlockedBetween(req.user.id, user.id))) {
		notFound();
		return;
	}
	const ownedRooms = await storage.getPublicRoomsByOwner(user.id);
	res.json({
		success: true,
		username: user.username,
		avatarUrl: avatarUrlForUser(user),
		bio: user.bio ?? null,
		memberSince: user.createdAt ? user.createdAt.getTime() : null,
		profileHidden: !!user.profileHidden,
		ownedRooms,
	});
};

async function findUserByUsername(username: string) {
	return DbUserModel.findOne({
		where: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("username")),
			username.toLowerCase(),
		),
	});
}

const getBlocks: RequestHandler<never, OttResponseBody<{ data: string[] }>> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, BLOCKS_READ_RATE_LIMIT_POINTS))) {
		return;
	}
	const usernames = await storage.listBlockedUsernames(req.user.id);
	res.json({ success: true, data: usernames });
};

const blockByUsername: RequestHandler<{ username: string }, OttResponseBody<unknown>> = async (
	req,
	res,
) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, 20))) {
		return;
	}
	const target = await findUserByUsername(req.params.username ?? "");
	if (!target) {
		res.status(404).json({
			success: false,
			error: { name: "UserNotFoundException", message: "User not found." },
		});
		return;
	}
	if (target.id === req.user.id) {
		res.status(400).json({
			success: false,
			error: { name: "ValidationError", message: "You cannot block yourself." },
		});
		return;
	}
	await storage.blockUser(req.user.id, target.id);
	disconnectBlockedUser(req.user.id, target.id);
	res.json({ success: true });
};

const unblockByUsername: RequestHandler<{ username: string }, OttResponseBody<unknown>> = async (
	req,
	res,
) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, BLOCKS_DELETE_RATE_LIMIT_POINTS))) {
		return;
	}
	const target = await findUserByUsername(req.params.username ?? "");
	if (target) {
		await storage.unblockUser(req.user.id, target.id);
	}
	res.json({ success: true });
};

const getCoWatchers: RequestHandler<
	never,
	OttResponseBody<{ data: Awaited<ReturnType<typeof storage.listCoWatchers>> }>
> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, CO_WATCHERS_READ_RATE_LIMIT_POINTS))) {
		return;
	}
	const data = await storage.listCoWatchers(req.user.id);
	res.json({ success: true, data });
};

const clearCoWatchers: RequestHandler<never, OttResponseBody<unknown>> = async (req, res) => {
	if (!req.user) {
		unauthorized(res);
		return;
	}
	if (!(await consumeRateLimitPoints(res, req.ip, CO_WATCHERS_DELETE_RATE_LIMIT_POINTS))) {
		return;
	}
	await storage.clearRoomVisits(req.user.id);
	res.json({ success: true });
};

router.get("/profile/:username", asyncHandler(getProfile));
router.get("/blocks", asyncHandler(getBlocks));
router.post("/blocks/:username", asyncHandler(blockByUsername));
router.delete("/blocks/:username", asyncHandler(unblockByUsername));
router.get("/co-watchers", asyncHandler(getCoWatchers));
router.delete("/co-watchers", asyncHandler(clearCoWatchers));
router.get("/account", asyncHandler(getAccount));
router.patch("/account", asyncHandler(patchAccount));
router.put(
	"/account/avatar",
	express.raw({ type: [...AVATAR_CONTENT_TYPES], limit: AVATAR_MAX_BYTES }),
	asyncHandler(putAvatar),
);
router.delete("/account/avatar", asyncHandler(deleteAvatar));
router.delete("/account/discord", asyncHandler(deleteDiscordLink));
router.get("/owned-rooms", asyncHandler(getOwnedRooms));
router.get("/followed-rooms", asyncHandler(getFollowedRooms));

export default router;
