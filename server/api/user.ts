import crypto from "node:crypto";
import express, { type Request, type RequestHandler } from "express";
import type {
	OttApiResponseAccount,
	OttApiRequestAccountUpdate,
	OttApiError,
	OttResponseBody,
	RoomListItem,
} from "ott-common/models/rest-api.js";
import type { QueueMode, Visibility } from "ott-common/models/types.js";
import { OttApiRequestAccountUpdateSchema } from "ott-common/models/zod-schemas.js";
import {
	AVATAR_CONTENT_TYPES,
	AVATAR_MAX_BYTES,
	avatarUrlForUser,
	detectAvatarContentType,
	isAvatarContentType,
} from "../avatar.js";
import { Room as DbRoomModel } from "../models/index.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import storage from "../storage.js";
import usermanager from "../usermanager.js";
import { asyncHandler } from "../util/async-handler.js";

const router = express.Router();
const ACCOUNT_READ_RATE_LIMIT_POINTS = 1;
const ACCOUNT_WRITE_RATE_LIMIT_POINTS = 10;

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

	const { email, newPassword, bio } = parsed.data;
	const { currentPassword } = parsed.data;
	let profileChanged = false;

	if (bio !== undefined) {
		const nextBio = bio.trim() || null;
		if (nextBio !== (req.user.bio ?? null)) {
			req.user.bio = nextBio;
			profileChanged = true;
		}
	}

	if (email !== undefined) {
		if (req.user.email !== email && (await usermanager.isEmailTaken(email))) {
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
		if (req.user.hash || req.user.salt) {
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
		}

		try {
			await usermanager.changeUserPassword(req.user, newPassword);
		} catch (err) {
			res.status(400).json({
				success: false,
				error: {
					name: err.name,
					message: err.message,
				},
			});
			return;
		}
	} else if (email !== undefined || profileChanged) {
		await req.user.save();
	}

	if (profileChanged && req.token) {
		usermanager.notifyUserModified(req.token);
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
	if (detectAvatarContentType(body) !== contentType) {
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
	await storage.saveAvatar(req.user.id, contentType, body, version);
	req.user.avatarVersion = version;
	if (req.token) {
		usermanager.notifyUserModified(req.token);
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
		usermanager.notifyUserModified(req.token);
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

// GET /api/user/owned-rooms
// Returns all permanent rooms owned by the currently logged-in user.
// Only rooms from the database are returned. Temporary rooms and live fields are omitted.
const getOwnedRooms: RequestHandler<never, OttResponseBody<{ data: RoomListItem[] }>> = async (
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

	const dbRooms = await DbRoomModel.findAll({
		where: { ownerId: req.user.id },
	});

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
	}));

	res.json({
		success: true,
		data: ownedRooms,
	});
};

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

export default router;
