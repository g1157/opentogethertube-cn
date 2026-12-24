import { RoomRequestType } from "ott-common/models/messages.js";
import type { PermissionName } from "ott-common/permissions.js";
import type { Room } from "./room.js";

type RequestRoutes = {
	[T in RoomRequestType]: { handler: keyof Room; permission: PermissionName | null };
};

// Null means no blanket grant. Contextual checks (e.g. promotion and undo) stay in the handlers.
export const roomRequests = {
	[RoomRequestType.JoinRequest]: { handler: "joinRoom", permission: null },
	[RoomRequestType.LeaveRequest]: { handler: "leaveRoom", permission: null },
	[RoomRequestType.PlaybackRequest]: { handler: "playback", permission: "playback.play-pause" },
	[RoomRequestType.SkipRequest]: { handler: "skip", permission: "playback.skip" },
	[RoomRequestType.SeekRequest]: { handler: "seek", permission: "playback.seek" },
	[RoomRequestType.AddRequest]: { handler: "addToQueue", permission: "manage-queue.add" },
	[RoomRequestType.UpdateQueueItemRequest]: {
		handler: "updateQueueItem",
		permission: "manage-queue.edit",
	},
	[RoomRequestType.RemoveRequest]: {
		handler: "removeFromQueue",
		permission: "manage-queue.remove",
	},
	[RoomRequestType.OrderRequest]: { handler: "reorderQueue", permission: "manage-queue.order" },
	[RoomRequestType.VoteRequest]: { handler: "vote", permission: "manage-queue.vote" },
	[RoomRequestType.PromoteRequest]: { handler: "promoteUser", permission: null },
	[RoomRequestType.UpdateUser]: { handler: "updateUser", permission: null },
	[RoomRequestType.ChatRequest]: { handler: "chat", permission: "chat" },
	[RoomRequestType.UndoRequest]: { handler: "undo", permission: null },
	[RoomRequestType.ApplySettingsRequest]: { handler: "applySettings", permission: null },
	[RoomRequestType.PlayNowRequest]: { handler: "playNow", permission: "manage-queue.play-now" },
	[RoomRequestType.ShuffleRequest]: { handler: "shuffle", permission: "manage-queue.order" },
	[RoomRequestType.PlaybackSpeedRequest]: {
		handler: "setPlaybackSpeed",
		permission: "playback.speed",
	},
	[RoomRequestType.RestoreQueueRequest]: { handler: "restoreQueue", permission: null },
	[RoomRequestType.KickRequest]: { handler: "kickUser", permission: "manage-users.kick" },
	[RoomRequestType.TemporaryPlaybackSpeedRequest]: {
		handler: "setTemporaryPlaybackSpeed",
		permission: null,
	},
	[RoomRequestType.AddNoteRequest]: {
		handler: "addNote",
		permission: "configure-room.set-notes",
	},
	[RoomRequestType.DeleteNoteRequest]: {
		handler: "deleteNote",
		permission: "configure-room.set-notes",
	},
	[RoomRequestType.MuteUserRequest]: {
		handler: "muteUser",
		permission: "manage-users.mute",
	},
	[RoomRequestType.TransferOwnershipRequest]: {
		handler: "transferOwnership",
		permission: null,
	},
} as const satisfies RequestRoutes;
