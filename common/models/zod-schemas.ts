import {
	ALL_VIDEO_SERVICES,
	MAX_CLIENT_METADATA_DESCRIPTION_LENGTH,
	MAX_CLIENT_METADATA_LENGTH_SECONDS,
	MAX_CLIENT_METADATA_THUMBNAIL_LENGTH,
	MAX_CLIENT_METADATA_TITLE_LENGTH,
	HARD_MAX_QUEUE_ITEMS,
	MAX_VIDEO_ID_LENGTH,
	ROOM_NAME_REGEX,
} from "ott-common/constants.js";
import { BehaviorOption, BufferGateMode, Role } from "ott-common/models/types.js";
import { Visibility, QueueMode } from "ott-common/models/types.js";
import { isAllowedPushEndpoint } from "ott-common/push-endpoint.js";
import {
	MAX_SUBTITLE_URL_LENGTH,
	isPublicSubtitleUrl,
	isUploadedSubtitleUrl,
} from "ott-common/subtitles.js";
import { z } from "zod";

// These strings are not allowed to be used as room names.
const RESERVED_ROOM_NAMES = ["list", "create", "generate"];

function isHttpOrHttpsUrl(raw: string): boolean {
	try {
		const parsed = new URL(raw);
		return parsed.protocol === "http:" || parsed.protocol === "https:";
	} catch {
		return false;
	}
}

const CategorySchema = z.enum([
	"sponsor",
	"intro",
	"outro",
	"interaction",
	"selfpromo",
	"music_offtopic",
	"preview",
]);

export const RoomNameSchema = z
	.string()
	.min(3, "too short, must be atleast 3 characters")
	.max(32, "too long, must be at most 32 characters")
	.regex(ROOM_NAME_REGEX)
	.refine(name => !RESERVED_ROOM_NAMES.includes(name.toLowerCase()), {
		message: "not allowed (reserved)",
	});

export const OttApiRequestRoomGenerateSchema = z.object({
	autoSkipSegmentCategories: z.array(CategorySchema).optional(),
	password: z.string().min(4).max(64).optional(),
});

export const OttApiRequestRoomCreateSchema = z
	.object({
		name: RoomNameSchema,
		title: z
			.string()
			.max(255, "too long, must be at most 255 characters")
			.refine(title => !title.includes("\n") && !title.includes("\r"), {
				message: "title must not contain newlines",
			})
			.optional(),
		description: z.string().max(5000).optional(),
		isTemporary: z.boolean().optional().default(true),
		visibility: z.nativeEnum(Visibility).default(Visibility.Public).optional(),
		queueMode: z.nativeEnum(QueueMode).optional(),
	})
	.merge(OttApiRequestRoomGenerateSchema);

const VideoIdSchema = z.object({
	service: z.enum(ALL_VIDEO_SERVICES),
	id: z.string().min(1).max(MAX_VIDEO_ID_LENGTH),
});

const SubtitleUrlSchema = z
	.string()
	.max(MAX_SUBTITLE_URL_LENGTH, "subtitle URL is too long")
	.refine(
		value => isPublicSubtitleUrl(value) || isUploadedSubtitleUrl(value),
		"subtitle URL must be a public HTTP(S) link or an uploaded subtitle path",
	);

const QueueItemExtrasSchema = z.object({
	// startAt: z.number().nonnegative().optional(),
	// endAt: z.number().positive().optional(),
	// null is an explicit clear; an omitted field leaves the current track untouched.
	subtitleUrl: SubtitleUrlSchema.nullable().optional(),
});

/**
 * Bounds only; the room validates the URLs and MIME types itself, because a WebSocket
 * playNow request never passes through this schema. Keeping the limits here too gives
 * REST callers a clear 400 before a request reaches the room.
 */
const MediaAccessSchema = z
	.object({
		referrerPolicy: z.literal("no-referrer").optional(),
		requiresOriginReferer: z.boolean().optional(),
		containerMismatch: z.boolean().optional(),
	})
	.optional();

const ClientVideoMetadataSchema = z.object({
	title: z.string().min(1).max(MAX_CLIENT_METADATA_TITLE_LENGTH),
	description: z.string().max(MAX_CLIENT_METADATA_DESCRIPTION_LENGTH).optional(),
	length: z.number().finite().min(0).max(MAX_CLIENT_METADATA_LENGTH_SECONDS).optional(),
	mime: z.string().min(1).max(100),
	thumbnail: z.string().max(MAX_CLIENT_METADATA_THUMBNAIL_LENGTH).optional(),
	width: z.number().int().min(1).max(16384).optional(),
	height: z.number().int().min(1).max(16384).optional(),
	isLive: z.boolean().optional(),
	cors: z.boolean().optional(),
	mediaAccess: MediaAccessSchema,
});

const VideoAddSchema = VideoIdSchema.extend(QueueItemExtrasSchema.shape).extend({
	metadata: ClientVideoMetadataSchema.optional(),
});

const VideoSourceAddSchema = VideoIdSchema.extend({
	metadata: ClientVideoMetadataSchema.optional(),
});

export const OttApiRequestVoteSchema = z.object({
	...VideoIdSchema.shape,
});

export const OttApiRequestAddToQueueSchema = z.union([
	z.object({
		videos: z.array(VideoAddSchema).max(HARD_MAX_QUEUE_ITEMS),
	}),
	VideoAddSchema,
	z.object({
		url: z.string().min(1).max(MAX_VIDEO_ID_LENGTH),
	}),
]);

export const OttApiRequestRemoveFromQueueSchema = z.object({
	...VideoIdSchema.shape,
});

export const OttApiRequestUpdateQueueItemSchema = VideoIdSchema.extend(
	QueueItemExtrasSchema.shape,
).extend({
	source: VideoSourceAddSchema.optional(),
});

export const OttApiRequestAccountRecoveryStartSchema = z.union([
	z.object({
		email: z.string().email().min(3),
	}),
	z.object({
		username: z.string(),
	}),
]);

export const OttApiRequestAccountRecoveryVerifySchema = z.object({
	verifyKey: z.string(),
	newPassword: z.string(),
});

export const OttApiRequestAccountUpdateSchema = z
	.object({
		email: z.string().email().min(3).optional(),
		currentPassword: z.string().optional(),
		newPassword: z.string().optional(),
		bio: z.string().max(160).optional(),
		profileHidden: z.boolean().optional(),
	})
	.refine(
		body =>
			body.email !== undefined ||
			body.newPassword !== undefined ||
			body.bio !== undefined ||
			body.profileHidden !== undefined,
		{
			message: "At least one field must be provided",
		},
	);

export const PushSubscriptionSchema = z.object({
	endpoint: z
		.string()
		.min(1)
		.max(2048)
		.refine(isAllowedPushEndpoint, "endpoint must be an allowed Web Push URL"),
	keys: z.object({
		p256dh: z.string().min(1).max(255),
		auth: z.string().min(1).max(255),
	}),
});

export const NotificationPreferencesSchema = z
	.object({
		screeningReminders: z.boolean().optional(),
		roomActivity: z.boolean().optional(),
		locale: z
			.string()
			.min(2)
			.max(16)
			.regex(/^[a-zA-Z-]+$/)
			.optional(),
	})
	.strict();

export const ReportSchema = z
	.object({
		targetType: z.enum(["user", "room", "note", "chat"]),
		targetId: z.string().min(1).max(256),
		reason: z.enum(["spam", "harassment", "impersonation", "content", "other"]),
		details: z.string().max(1000).optional(),
	})
	.strict();

export const UpdateReportStatusSchema = z
	.object({
		status: z.enum(["open", "resolved", "dismissed"]),
	})
	.strict();

export const MarkNotificationsReadSchema = z.union([
	z.object({ all: z.literal(true) }).strict(),
	z.object({ ids: z.array(z.number().int().positive()).min(1).max(100) }).strict(),
]);

export const PushSubscriptionDeleteSchema = z.object({
	endpoint: z.string().min(1).max(2048),
});

const GrantSchema = z.tuple([z.nativeEnum(Role), z.number().int().min(0).max(0xffffffff)]);

/**
 * A room's shared danmaku track. Only a structured source is accepted — the girigiri
 * play-page path or a danmu-api episode id — so a client can never point the room at an
 * arbitrary URL.
 */
export const RoomDanmakuSourceSchema = z.object({
	videoUrl: z.string().min(1).max(2048),
	provider: z.enum(["danmu-api", "girigiri"]),
	label: z.string().min(1).max(200),
	page: z
		.string()
		.regex(/^\/playGV\d{1,10}-\d{1,3}-\d{1,4}\/$/, "invalid play page")
		.optional(),
	episodeId: z.union([z.string().min(1).max(64), z.number().int()]).optional(),
	offset: z.number().finite().min(-600).max(600),
});

export const RoomSettingsSchema = z
	.object({
		title: z
			.string()
			.max(254)
			.refine(title => !title.includes("\n") && !title.includes("\r"), {
				message: "title must not contain newlines",
			})
			.optional(),
		description: z.string().max(5000).optional(),
		visibility: z.nativeEnum(Visibility).optional(),
		queueMode: z.nativeEnum(QueueMode).optional(),
		grants: z.array(GrantSchema).optional(),
		autoSkipSegmentCategories: z.array(CategorySchema).optional(),
		restoreQueueBehavior: z.nativeEnum(BehaviorOption).optional(),
		enableVoteSkip: z.boolean().optional(),
		bufferGateMode: z.nativeEnum(BufferGateMode).optional(),
		danmakuSource: RoomDanmakuSourceSchema.nullable().optional(),
	})
	.strict();

export const ClaimSchema = z.object({
	claim: z.boolean(),
	claimSecret: z.string().min(1).max(256).optional(),
});

export const OttApiRequestPatchRoomSchema = z.union([RoomSettingsSchema, ClaimSchema]);

export const RoomPasswordSetSchema = z.object({
	password: z.string().min(4).max(64).nullable(),
});

export const RoomPasswordVerifySchema = z.object({
	password: z.string().min(1).max(64),
});

const CUSTOM_MEDIA_SOURCE_CONTENT_TYPES = [
	"video/mp4",
	"video/x-matroska",
	"video/webm",
	"video/ogg",
	// "audio/aac",
	// "audio/mp4",
	// "audio/mpeg",
	// "audio/ogg",
] as const;

const CustomMediaSourceSchema = z.object({
	url: z
		.string()
		.url("source url must be a valid URL")
		.refine(isHttpOrHttpsUrl, "source url must use http or https"),
	contentType: z.enum(CUSTOM_MEDIA_SOURCE_CONTENT_TYPES, {
		error: `contentType must be one of: ${CUSTOM_MEDIA_SOURCE_CONTENT_TYPES.join(", ")}`,
	}),
	quality: z
		.number({ error: "quality must be a number" })
		.positive("quality must be positive")
		.finite("quality must be finite"),
	bitrate: z
		.number({ error: "bitrate must be a number" })
		.positive("bitrate must be positive")
		.finite("bitrate must be finite")
		.optional(),
});

// const CustomMediaAudioTrackSchema = z.object({
// 	label: z.string().min(1, "label must not be empty"),
// 	language: z
// 		.string()
// 		.min(2, "language must be at least 2 characters")
// 		.max(20, "language must be at most 20 characters"),
// 	url: z.string().url("audio track url must be a valid URL"),
// 	contentType: z
// 		.string({ invalid_type_error: "contentType must be a string" })
// 		.startsWith("audio", "contentType must be an audio MIME type"),
// });

const CustomMediaTextTrackSchema = z.object({
	url: z
		.string()
		.url("text track url must be a valid URL")
		.refine(isHttpOrHttpsUrl, "text track url must use http or https"),
	contentType: z.enum(["text/vtt", "text/x-ssa"], {
		error: "contentType must be text/vtt or text/x-ssa",
	}),
	name: z
		.string()
		.min(1, "name must not be empty")
		.max(20, "name must be at most 20 characters")
		.optional(),
	// If kind is "subtitles", srclang must be defined
	srclang: z
		.string()
		.min(2, "srclang must be at least 2 characters")
		.max(8, "srclang must be at most 8 characters"),
	default: z.boolean().optional(),
});

export const CustomMediaManifestSchema = z.object({
	title: z
		.string()
		.min(1, "title must not be empty")
		.max(100, "title must be at most 100 characters"),
	duration: z
		.number({ error: "duration must be a number" })
		.nonnegative("duration must be non-negative")
		.finite("duration must be finite"),
	live: z.boolean().optional().default(false),
	thumbnail: z
		.string()
		.url("thumbnail must be a valid URL")
		.refine(isHttpOrHttpsUrl, "thumbnail must use http or https")
		.optional(),
	sources: z.array(CustomMediaSourceSchema).min(1, "at least one source is required"),
	// audioTracks: z.array(CustomMediaAudioTrackSchema).optional(),
	textTracks: z.array(CustomMediaTextTrackSchema).optional(),
});

export type CustomMediaManifest = z.infer<typeof CustomMediaManifestSchema>;
