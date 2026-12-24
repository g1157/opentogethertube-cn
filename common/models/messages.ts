import type { Category, Segment } from "sponsorblock-api";
import type { MediaLabel } from "../media-label.js";
import type {
	ClientId,
	ClientInfo,
	QueueMode,
	RoomUserInfo,
	Visibility,
	PlayerStatus,
	Role,
	RoomEventContext,
	RoomSettings,
	RoomDanmakuSource,
	AuthToken,
	BehaviorOption,
	BufferGateMode,
	PlaybackDiagnostics,
} from "./types.js";
import type { QueueItem, QueueItemExtras, VideoId, VideoAdd, VideoSourceAdd } from "./video.js";

export const QUIET_REACTIONS = ["heart", "laugh", "wow", "clap", "popcorn"] as const;
export type QuietReactionKind = (typeof QUIET_REACTIONS)[number];

export type ServerMessage =
	| ServerMessageSync
	| ServerMessageUnload
	| ServerMessageChat
	| ServerMessageChatHistory
	| ServerMessageOwnershipTransfer
	| ServerMessageReaction
	| ServerMessageEvent
	| ServerMessageEventCustom
	| ServerMessageAnnouncement
	| ServerMessageUser
	| ServerMessageYou
	| ServerMessageError
	| ServerMessageNotes
	| ServerMessageVoice
	| ServerMessageSignal
	| ServerMessagePong;

export type ServerMessageActionType = ServerMessage["action"];

interface ServerMessageBase {
	action: string;
}

export interface ServerMessageSync extends ServerMessageBase {
	action: "sync";
	name?: string;
	title?: string;
	description?: string;
	isTemporary?: boolean;
	visibility?: Visibility;
	queueMode?: QueueMode;
	isPlaying?: boolean;
	playbackPosition?: number;
	/**
	 * The server's clock (`Date.now()`) at the instant `playbackPosition` was sampled.
	 * Optional so a client keeps working against a server that does not send it; a client
	 * that has it (and a measured clock offset) anchors the position at the server's clock
	 * instead of at the moment the message happened to arrive.
	 */
	serverTime?: number;
	/** Monotonic id of the last explicit seek; a change forces a hard seek. */
	seekId?: number;
	/** The room remains paused while this viewer prepares the saved playback position. */
	playbackPreparation?: PlaybackPreparation | null;
	currentSource?: QueueItem | null;
	/** Derived when a video changes. Null disables bookmarking, absent on older servers. */
	bookmarkSource?: string | null;
	queue?: QueueItem[];
	prevQueue?: QueueItem[] | null;
	grants?: [Role, number][];
	playbackSpeed?: number;
	temporaryPlaybackSpeed?: TemporaryPlaybackSpeed | null;
	voteCounts?: [string, number][];
	hasOwner?: boolean;
	enableVoteSkip?: boolean;
	bufferGateMode?: BufferGateMode;
	votesToSkip?: string[];
	autoSkipSegmentCategories?: Category[];
	videoSegments?: Segment[];
	restoreQueueBehavior?: BehaviorOption;
	danmakuSource?: RoomDanmakuSource | null;
	hasPassword?: boolean;
}

/**
 * The server has unloaded the room, and all clients should be disconnected, and not try to reconnect.
 * This message is not actually sent through the websocket, but instead tells the client manager to disconnect all clients
 * with the appropriate status code.
 */
export interface ServerMessageUnload extends ServerMessageBase {
	action: "unload";
}

export interface ServerMessageChat extends ServerMessageBase {
	action: "chat";
	id?: string;
	from: RoomUserInfo;
	text: string;
	timestamp?: number;
}

/** Recent room chat replayed once to a joining viewer; never part of `sync` or storage. */
export interface ServerMessageChatHistory extends ServerMessageBase {
	action: "chat-history";
	messages: {
		id: string;
		from: RoomUserInfo;
		text: string;
		timestamp: number;
	}[];
}

/** Ownership transfer state sent only to the two participants involved. */
export interface ServerMessageOwnershipTransfer extends ServerMessageBase {
	action: "ownership-transfer";
	state: "offered" | "accepted" | "declined" | "cancelled" | "expired";
	from: RoomUserInfo;
	to?: RoomUserInfo;
	/** When the offer expires, in epoch milliseconds. Only present on offered/expired messages. */
	expiresAt?: number;
}

/** Ephemeral ambient reaction broadcast to the room; never persisted to chat history. */
export interface ServerMessageReaction extends ServerMessageBase {
	action: "reaction";
	from: Pick<RoomUserInfo, "id" | "name">;
	reaction: QuietReactionKind;
	timestamp: number;
}

export interface ServerMessageEvent extends ServerMessageBase {
	action: "event";
	request: RoomRequest;
	user: Pick<RoomUserInfo, "name" | "isLoggedIn"> & { id?: ClientId };
	additional: RoomEventContext;
}

export interface ServerMessageEventCustom extends ServerMessageBase {
	action: "eventcustom";
	text: string;
	duration?: number;
}

export interface ServerMessageAnnouncement extends ServerMessageBase {
	action: "announcement";
	text: string;
}

export interface ServerMessageUser extends ServerMessageBase {
	action: "user";
	update: UserUpdate;
}

export interface ServerMessageYou extends ServerMessageBase {
	action: "you";
	info: {
		id: ClientId;
	};
}

/**
 * A request from this client failed. The connection stays open; clients should map the
 * stable `name` to a localized message and only use `message` for debugging.
 */
export interface ServerMessageError extends ServerMessageBase {
	action: "error";
	name: string;
	message?: string;
	/** When a mute expires, in epoch milliseconds, for ChatMutedException. */
	until?: number;
}

/** A bookmark uses a room-specific fingerprint. Never copy a signed media URL into notes. */
export interface RoomMoment {
	bookmark?: { source: string; position: number; media?: MediaLabel };
	/** UTC Unix milliseconds, displayed in the viewer's local time. */
	startsAt?: number;
}

/** The server, not the author, supplies the authoritative position. */
export interface RoomMomentRequest {
	source?: string;
	startsAt?: number;
}

/**
 * A room note. Notes are append-only: they can be added and removed, never edited.
 */
export interface RoomNote {
	moment?: RoomMoment;
	id: number;
	authorName: string;
	/** Whether the author was signed in; lets clients filter blocked accounts without matching guests. */
	authorIsLoggedIn?: boolean;
	text: string;
	/** ISO string; the shared layer avoids Date serialization differences. */
	createdAt: string;
}

/**
 * The complete note list. It is sent when a client joins and after every change,
 * instead of riding along in `sync` (the list is variable length).
 */
export interface ServerMessageNotes extends ServerMessageBase {
	action: "notes";
	/** Echoed only on the corresponding append. Null on other snapshots; absent on old servers. */
	submissionId?: string | null;
	notes: RoomNote[];
	maxNotes: number;
	maxLength: number;
}

/**
 * An ICE server handed to clients by the server, so TURN credentials never reach the client bundle.
 */
export interface RtcIceServer {
	urls: string | string[];
	username?: string;
	credential?: string;
}

/** Mirrors RTCIceCandidateInit without depending on DOM types in shared code. */
export interface VoiceIceCandidate {
	candidate: string;
	sdpMid?: string | null;
	sdpMLineIndex?: number | null;
	usernameFragment?: string | null;
}

export type VoiceSignalPayload =
	| { kind: "offer"; sdp: string }
	| { kind: "answer"; sdp: string }
	| { kind: "candidate"; candidate: VoiceIceCandidate };

export type VoiceDeniedReason = "disabled" | "room-full" | "too-many-rooms" | "budget";

/**
 * The authoritative list of clients currently in voice in a room. Sent when a client joins the
 * room and whenever the list changes, so clients never infer presence from user join/leave events.
 */
export interface ServerMessageVoice extends ServerMessageBase {
	action: "voice";
	participants: ClientId[];
	iceServers: RtcIceServer[];
	/** Maximum simultaneous voice participants per room; 0 means unlimited. */
	maxParticipants: number;
	/** False when relay servers were withheld to stay inside the usage budget. */
	relay: boolean;
	/** Set only on the reply to a join request the server refused. */
	denied?: VoiceDeniedReason;
}

/** An offer, answer or ICE candidate relayed from another client in the same room. */
export interface ServerMessageSignal extends ServerMessageBase {
	action: "signal";
	from: ClientId;
	signal: VoiceSignalPayload;
}

/**
 * Reply to a latency probe. The server echoes the client's own send timestamp, so the
 * client can estimate the round trip without either side sharing a clock.
 */
export interface ServerMessagePong extends ServerMessageBase {
	action: "pong";
	t0: number;
	/**
	 * The server's clock when the reply was built. Optional for older servers: without it
	 * the client can measure a round trip but not its own offset from the server's clock.
	 */
	serverTime?: number;
}

export type UserUpdate =
	| {
			kind: "init";
			value: RoomUserInfo[];
	  }
	| {
			// can be used to update an existing user, or add a new user
			kind: "update";
			value: PartialUserInfo;
	  }
	| {
			kind: "remove";
			value: ClientId;
	  };

export type PartialUserInfo = Required<Pick<RoomUserInfo, "id">> &
	Partial<Omit<RoomUserInfo, "id">>;

/** @deprecated: should no longer be used */
export interface UserInfo extends RoomUserInfo {
	grants: number;
}

export type ClientMessage =
	| ClientMessageKickMe
	| ClientMessagePlayerStatus
	| ClientMessageDiagnostics
	| ClientMessageAuthenticate
	| ClientMessageReauthenticate
	| ClientMessageNotify
	| ClientMessageRoomRequest
	| ClientMessageReaction
	| ClientMessageVoice
	| ClientMessageSignal
	| ClientMessagePing;

interface ClientMessageBase {
	action: string;
}

export interface ClientMessageKickMe extends ClientMessageBase {
	action: "kickme";
	reason?: number;
}

/**
 * Inform the server of the client's video player status.
 */
export interface ClientMessagePlayerStatus extends ClientMessageBase {
	action: "status";
	status: PlayerStatus;
	/** Sent only after local playback has produced a frame for this preparation. */
	playbackPrepared?: PlaybackPrepared;
	/** Ephemeral per-viewer health snapshot; the server logs it when a gate engages. */
	diagnostics?: PlaybackDiagnostics;
}

/**
 * The periodic health snapshot, separate from the status message so it never changes the
 * playback state the buffer gate reads. On a buffering transition it is sent immediately,
 * before the debounced status update, so the gate's engage log already has the why.
 */
export interface ClientMessageDiagnostics extends ClientMessageBase {
	action: "diagnostics";
	diagnostics: PlaybackDiagnostics;
}

export interface PlaybackPreparation {
	id: string;
	/** The first eligible viewer; kept for older clients and for telemetry. */
	clientId: ClientId;
	video: VideoId;
	position: number;
	/** Viewers that must report ready before the room starts, snapshotted at round start. */
	eligible?: ClientId[];
	/** Readiness reports received for this round. */
	ready?: PlaybackReadyInfo[];
	/** Wall-clock (server) deadline for waiting for all eligible viewers. */
	deadlineAt?: number;
	/** Wall-clock (server) deadline for forcing playback even when nobody is ready. */
	hardDeadlineAt?: number;
	/** When set, clients may start at this server time; the room clock starts with it. */
	startAt?: number | null;
	/** "partial" started without everyone, "none" is waiting for a manual start, "forced" timed out. */
	fallback?: "partial" | "none" | "forced" | null;
}

export interface PlaybackReadyInfo {
	clientId: ClientId;
	firstFrame: boolean;
	bufferAhead: number | null;
	at: number;
}

export interface PlaybackPrepared {
	id: string;
	position: number;
	rttMs?: number;
	/** Media duration measured by the client; fills a missing source length. */
	durationSeconds?: number;
	/** Seconds buffered ahead of the first frame; omitted by older clients. */
	bufferAhead?: number | null;
	/** Whether the client actually rendered a frame. Older clients imply true. */
	firstFrame?: boolean;
	playerKind?: "native" | "embedded";
	visible?: boolean;
	/** The client could not prepare; the room should not wait for it. */
	failed?: boolean;
	reason?: string;
}

export interface ClientMessageAuthenticate extends ClientMessageBase {
	action: "auth";
	token: AuthToken;
}

/**
 * Re-authenticate an established socket with a fresh token.
 *
 * Logging in (or claiming a room) rotates the token, but the open socket keeps the
 * identity it authenticated with. Re-authenticating updates the identity in place:
 * the viewer stays in the room, keeps their place in the queue and picks up their new
 * role, instead of leaving and rejoining the room.
 */
export interface ClientMessageReauthenticate extends ClientMessageBase {
	action: "reauthenticate";
	token: AuthToken;
}

/**
 * Used to notify the monolith of events that occur on the client that imply a change in state that needs to be propagated to other clients.
 *
 * Currently only used to notify the monolith of a username change.
 */
export interface ClientMessageNotify extends ClientMessageBase {
	action: "notify";
	message: "usernameChanged";
}

export interface ClientMessageRoomRequest extends ClientMessageBase {
	action: "req";
	request: RoomRequest;
}

/** Send an ephemeral quiet reaction to everyone in the current room. */
export interface ClientMessageReaction extends ClientMessageBase {
	action: "reaction";
	reaction: QuietReactionKind;
}

/** Ask the server to add or remove this client from the room's voice participants. */
export interface ClientMessageVoice extends ClientMessageBase {
	action: "voice";
	joined: boolean;
}

/** A WebRTC offer, answer or ICE candidate addressed to one other client in the same room. */
export interface ClientMessageSignal extends ClientMessageBase {
	action: "signal";
	to: ClientId;
	signal: VoiceSignalPayload;
}

/**
 * Latency probe. `t0` is the sending client's clock; the server echoes it back in a
 * `pong`, and the sending client turns the difference into a round-trip estimate. The
 * estimate lets room sync account for the time a sync message spends in flight.
 */
export interface ClientMessagePing extends ClientMessageBase {
	action: "ping";
	t0: number;
}

/**
 * Provides a user's authorization for a room request. This is NOT safe to send to the client.
 */
export interface RoomRequestAuthorization {
	token: AuthToken;
	clientId?: ClientId;
}

/**
 * When a room request is authorized, this information can be safely derived from the token. This information is safe to send to the client.
 */
export interface RoomRequestContext {
	username: string;
	role: Role;
	/** If the user is connected to the room, then we can use it's client id to identify the websocket connection. */
	clientId?: ClientId;
	auth?: RoomRequestAuthorization;
}

export type RoomRequest =
	| JoinRequest
	| LeaveRequest
	| PlaybackRequest
	| SkipRequest
	| SeekRequest
	| AddRequest
	| RemoveRequest
	| OrderRequest
	| VoteRequest
	| PromoteRequest
	| UpdateUser
	| ChatRequest
	| UndoRequest
	| ApplySettingsRequest
	| PlayNowRequest
	| ShuffleRequest
	| PlaybackSpeedRequest
	| RestoreQueueRequest
	| KickRequest
	| UpdateQueueItemRequest
	| TemporaryPlaybackSpeedRequest
	| AddNoteRequest
	| DeleteNoteRequest
	| MuteUserRequest
	| TransferOwnershipRequest;

export enum RoomRequestType {
	JoinRequest,
	LeaveRequest,
	PlaybackRequest,
	SkipRequest,
	SeekRequest,
	AddRequest,
	RemoveRequest,
	OrderRequest,
	VoteRequest,
	PromoteRequest,
	UpdateUser,
	ChatRequest,
	UndoRequest,
	ApplySettingsRequest,
	PlayNowRequest,
	ShuffleRequest,
	PlaybackSpeedRequest,
	RestoreQueueRequest,
	KickRequest,
	UpdateQueueItemRequest,
	TemporaryPlaybackSpeedRequest,
	AddNoteRequest,
	DeleteNoteRequest,
	MuteUserRequest,
	TransferOwnershipRequest,
}

export interface RoomRequestBase {
	type: RoomRequestType;
}

export interface JoinRequest extends RoomRequestBase {
	type: RoomRequestType.JoinRequest;
	info: ClientInfo;
	/** Set by the client when this connection is a reconnect of an existing session. */
	reconnect?: boolean;
}

export interface LeaveRequest extends RoomRequestBase {
	type: RoomRequestType.LeaveRequest;
}

export interface PlaybackRequest extends RoomRequestBase {
	type: RoomRequestType.PlaybackRequest;
	state: boolean;
}

export interface SkipRequest extends RoomRequestBase {
	type: RoomRequestType.SkipRequest;
}

export interface SeekRequest extends RoomRequestBase {
	type: RoomRequestType.SeekRequest;
	value: number;
	/** Reject a bookmark click in flight across a source change. */
	bookmarkSource?: string;
}

export interface AddRequest extends RoomRequestBase {
	type: RoomRequestType.AddRequest;
	video?: VideoAdd;
	videos?: VideoAdd[];
	url?: string;
}

export interface RemoveRequest extends RoomRequestBase {
	type: RoomRequestType.RemoveRequest;
	video: VideoId;
}

export interface UpdateQueueItemRequest extends RoomRequestBase {
	type: RoomRequestType.UpdateQueueItemRequest;
	video: VideoId;
	update: QueueItemExtras & { source?: VideoSourceAdd };
}

export interface OrderRequest extends RoomRequestBase {
	type: RoomRequestType.OrderRequest;
	fromIdx: number;
	toIdx: number;
}

export interface VoteRequest extends RoomRequestBase {
	type: RoomRequestType.VoteRequest;
	video: VideoId;
	add: boolean;
}

export interface PromoteRequest extends RoomRequestBase {
	type: RoomRequestType.PromoteRequest;
	targetClientId: ClientId;
	role: Role;
}

/**
 * Request that the client manager pull new information about the user, and inform rooms.
 */
export interface UpdateUser extends RoomRequestBase {
	type: RoomRequestType.UpdateUser;
	info: ClientInfo;
	playbackPrepared?: PlaybackPrepared;
}

export interface ChatRequest extends RoomRequestBase {
	type: RoomRequestType.ChatRequest;
	text: string;
}

export interface UndoRequest extends RoomRequestBase {
	type: RoomRequestType.UndoRequest;
	event: ServerMessageEvent;
}

export interface ApplySettingsRequest extends RoomRequestBase {
	type: RoomRequestType.ApplySettingsRequest;
	settings: Partial<RoomSettings>;
}

/**
 * Request that the room play a video immediately, pushing the current video to the queue. If the video is already in the queue, it will be removed from the queue and start playing. If the video is already playing, this will be ignored.
 */
export interface PlayNowRequest extends RoomRequestBase {
	type: RoomRequestType.PlayNowRequest;
	video: VideoAdd;
}

export interface ShuffleRequest extends RoomRequestBase {
	type: RoomRequestType.ShuffleRequest;
}

export interface PlaybackSpeedRequest extends RoomRequestBase {
	type: RoomRequestType.PlaybackSpeedRequest;
	speed: number;
}

/** A room-wide speed override owned by one connected viewer's current gesture. */
export interface TemporaryPlaybackSpeed {
	clientId: ClientId;
	gestureId: string;
	speed: number;
}

export interface TemporaryPlaybackSpeedRequest extends RoomRequestBase {
	type: RoomRequestType.TemporaryPlaybackSpeedRequest;
	action: "start" | "renew" | "stop";
	gestureId: string;
	video: VideoId;
}

export interface RestoreQueueRequest extends RoomRequestBase {
	type: RoomRequestType.RestoreQueueRequest;
	discard?: boolean;
}

/** Append a note to the room's shared, append-only list. */
export interface AddNoteRequest extends RoomRequestBase {
	type: RoomRequestType.AddNoteRequest;
	/** One random id per submission, never stored with the note. */
	submissionId?: string;
	text: string;
	moment?: RoomMomentRequest;
}

/** Remove one note. Any viewer with the notes permission may delete any note. */
export interface DeleteNoteRequest extends RoomRequestBase {
	type: RoomRequestType.DeleteNoteRequest;
	noteId: number;
}

export interface KickRequest extends RoomRequestBase {
	type: RoomRequestType.KickRequest;
	clientId: ClientId;
}

/** Temporarily block a viewer from sending chat messages and reactions. */
export interface MuteUserRequest extends RoomRequestBase {
	type: RoomRequestType.MuteUserRequest;
	clientId: ClientId;
	action: "mute" | "unmute";
	/** Required for mute; forbidden for unmute. */
	durationSeconds?: 300 | 900 | 3600;
}

/** Offer, cancel, accept or decline a room ownership transfer. */
export interface TransferOwnershipRequest extends RoomRequestBase {
	type: RoomRequestType.TransferOwnershipRequest;
	action: "offer" | "cancel" | "accept" | "decline";
	/** Required for offer; forbidden for every other action. */
	targetClientId?: ClientId;
}
