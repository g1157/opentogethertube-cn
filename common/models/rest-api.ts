import type { Grants } from "../permissions.js";
import type { ServerMessageEvent } from "./messages.js";
import type { BehaviorOption, QueueMode, RoomSettings, RoomUserInfo, Visibility } from "./types.js";
import type { QueueItem, Video } from "./video.js";
import type { Category } from "sponsorblock-api";
import type {
	OttApiRequestRoomCreateSchema,
	OttApiRequestVoteSchema,
	OttApiRequestAddToQueueSchema,
	OttApiRequestRemoveFromQueueSchema,
	OttApiRequestUpdateQueueItemSchema,
	OttApiRequestAccountRecoveryStartSchema,
	OttApiRequestAccountRecoveryVerifySchema,
	OttApiRequestAccountUpdateSchema,
	OttApiRequestPatchRoomSchema,
	ClaimSchema,
	RoomSettingsSchema,
	OttApiRequestRoomGenerateSchema,
} from "./zod-schemas.js";
import type { z } from "zod";

export type OttResponseBody<T = unknown, E extends OttApiError = OttApiError> =
	OttSuccessResponseBody<T> | OttErrorResponseBody<E>;

export type OttSuccessResponseBody<T = undefined> = T & {
	success: true;
};

/**
 * Used for /api/data endpoints.
 */
export type OttStaticDataResponseBody<T> = T;

export interface OttErrorResponseBody<E extends OttApiError = OttApiError> {
	success: false;
	error: E;
}

export interface OttApiError {
	name: string;
	message: string;
}

/** Endpoint: `/api/room/generate` */
export type OttApiRequestRoomGenerate = z.infer<typeof OttApiRequestRoomGenerateSchema>;

export interface OttApiResponseRoomGenerate {
	room: string;
}

/** Endpoint: `/api/room/create` */
export type OttApiRequestRoomCreate = z.infer<typeof OttApiRequestRoomCreateSchema>;

/** Endpoint: `/api/room/create` */
export type OttApiResponseRoomCreate = {
	/** One-time claim secret for a new permanent room; shown only in this response. */
	claimSecret?: string;
};

/** Endpoint: `GET /api/room/:name` */
export interface OttApiResponseGetRoom extends RoomSettings {
	name: string;
	title: string;
	description: string;
	isTemporary: boolean;
	visibility: Visibility;
	queueMode: QueueMode;
	queue: QueueItem[];
	hasOwner: boolean;
	grants: Grants;
	autoSkipSegmentCategories: Category[];
	restoreQueueBehavior: BehaviorOption;
	users: RoomUserInfo[];
}

export type OttApiRequestPatchRoom = z.infer<typeof OttApiRequestPatchRoomSchema>;

export interface OttApiRequestUndo {
	event: ServerMessageEvent;
}

export type OttApiRequestAddToQueue = z.infer<typeof OttApiRequestAddToQueueSchema>;

export type OttApiRequestRemoveFromQueue = z.infer<typeof OttApiRequestRemoveFromQueueSchema>;

export type OttApiRequestUpdateQueueItem = z.infer<typeof OttApiRequestUpdateQueueItemSchema>;

export interface AddPreviewFailure {
	/** 1-based line number in the submitted input. */
	line: number;
	error: {
		name: string;
		message: string;
	};
}

export type OttApiResponseAddPreview = {
	result: Video[];
	highlighted?: Video;
	failures?: AddPreviewFailure[];
};

export type OttApiRequestVote = z.infer<typeof OttApiRequestVoteSchema>;

export type OttApiRequestAccountRecoveryStart = z.infer<
	typeof OttApiRequestAccountRecoveryStartSchema
>;

export type OttApiRequestAccountRecoveryVerify = z.infer<
	typeof OttApiRequestAccountRecoveryVerifySchema
>;

export type OttApiRequestAccountUpdate = z.infer<typeof OttApiRequestAccountUpdateSchema>;

export interface OttApiResponseAccount {
	username: string;
	email: string | null;
	discordLinked: boolean;
	hasPassword: boolean;
	avatarUrl: string | null;
	bio: string | null;
	profileHidden: boolean;
}

export interface ReportItem {
	id: number;
	reporterId: number;
	targetType: string;
	targetId: string;
	reason: string;
	details: string;
	status: string;
	createdAt: string;
	resolvedAt: string | null;
}

export interface CoWatcherItem {
	username: string;
	avatarUrl: string | null;
	sharedRooms: number;
	lastSeenAt: number;
}

export interface PublicUserProfile {
	username: string;
	avatarUrl: string | null;
	bio: string | null;
	memberSince: number | null;
	profileHidden: boolean;
	ownedRooms: RoomListItem[];
}

export interface RoomOwnerSummary {
	username: string;
	avatarUrl: string | null;
}

export interface OttApiResponseNotificationPreferences {
	screeningReminders: boolean;
	roomActivity: boolean;
	locale?: string;
}

export interface OttApiResponseMarkNotificationsRead {
	updated: number;
}

export interface NotificationItem {
	id: number;
	type: string;
	title: string;
	body: string;
	url: string;
	readAt: string | null;
	createdAt: string;
}

export interface OttApiResponseNotificationsList {
	notifications: NotificationItem[];
	unreadCount: number;
}

export interface OttApiResponseRoomFollow {
	following: boolean;
}

export interface OttApiResponsePushConfig {
	enabled: boolean;
	publicKey: string | null;
	leadMinutes: number;
}

export type OttClaimRequest = z.infer<typeof ClaimSchema>;

export type OttSettingsRequest = z.infer<typeof RoomSettingsSchema>;

export interface RoomListItem {
	name: string;
	title: string;
	description: string;
	isTemporary: boolean;
	visibility: Visibility;
	queueMode: QueueMode;
	currentSource: Video | null;
	users: number;
	/** Whether visitors must enter a room password; never carries the hash itself. */
	hasPassword?: boolean;
	/**
	 * Whether the room is playing right now. Only a loaded room can answer this; saved rooms that
	 * are not loaded omit it, and readers must treat a missing value as "not playing".
	 */
	isPlaying?: boolean;
	/** Public summary of the room owner, when the room is owned by a registered account. */
	owner?: RoomOwnerSummary | null;
}
