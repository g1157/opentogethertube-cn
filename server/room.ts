import { randomUUID } from "node:crypto";
import permissions, { type GrantMask, Grants } from "ott-common/permissions.js";
import { redisClient } from "./redisclient.js";
import { getLogger } from "./logger.js";
import type winston from "winston";
import type {
	AddNoteRequest,
	AddRequest,
	ApplySettingsRequest,
	ChatRequest,
	JoinRequest,
	LeaveRequest,
	OrderRequest,
	PlaybackRequest,
	PromoteRequest,
	RemoveRequest,
	RoomRequest,
	RoomRequestBase,
	SeekRequest,
	ServerMessage,
	ServerMessageSync,
	SkipRequest,
	UndoRequest,
	UpdateUser,
	VoteRequest,
	PlayNowRequest,
	RoomRequestAuthorization,
	RoomRequestContext,
	ShuffleRequest,
	PlaybackSpeedRequest,
	KickRequest,
	UpdateQueueItemRequest,
	TemporaryPlaybackSpeed,
	TemporaryPlaybackSpeedRequest,
	PlaybackPreparation,
	PlaybackPrepared,
	DeleteNoteRequest,
	RoomNote,
	ServerMessageNotes,
	ServerMessageEvent,
} from "ott-common/models/messages.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import _ from "lodash";
import InfoExtract from "./infoextractor.js";
import { videoFromClientMetadata } from "./client-media-metadata.js";
import usermanager from "./usermanager.js";
import {
	type ClientInfo,
	QueueMode,
	Visibility,
	type RoomOptions,
	type RoomUserInfo,
	Role,
	type ClientId,
	PlayerStatus,
	type RoomEventContext,
	type RoomSettings,
	type RoomDanmakuSource,
	type AuthToken,
	BehaviorOption,
	BufferGateMode,
	type PlaybackDiagnostics,
} from "ott-common/models/types.js";
import type { User } from "./models/user.js";
import type {
	QueueItem,
	QueueItemExtras,
	Video,
	VideoAdd,
	VideoId,
} from "ott-common/models/video.js";
import dayjs, { type Dayjs } from "dayjs";
import type { PickFunctions } from "ott-common/typeutils.js";
import { replacer } from "ott-common/serialize.js";
import {
	ClientNotFoundInRoomException,
	FeatureDisabledException,
	ImpossiblePromotionException,
	NoteNotFoundException,
	NoteTooLongException,
	TooManyNotesException,
	VideoAlreadyQueuedException,
	VideoNotFoundException,
	UnsupportedSubtitleType,
	UnsupportedSubtitleUrl,
	BadApiArgumentException,
	UndoEventUnavailable,
} from "./exceptions.js";
import storage from "./storage.js";
import tokens, { type SessionInfo } from "./auth/tokens.js";
import { OttException } from "ott-common/exceptions.js";
import { fetchSegments } from "./sponsorblock.js";
import {
	ResponseError as SponsorblockResponseError,
	type Segment,
	type Category,
} from "sponsorblock-api";
import { VideoQueue } from "./videoqueue.js";
import { Counter } from "prom-client";
import roommanager from "./roommanager.js";
import { calculateCurrentPosition } from "ott-common/timestamp.js";
import type { RestoreQueueRequest } from "ott-common/models/messages.js";
import { undoEventSchema } from "./ws-schemas.js";
import { type Result, countEligibleVoters, err, ok, voteSkipThreshold } from "ott-common";
import type { ClientManagerCommand } from "./clientmanager.js";
import { canKickUser } from "ott-common/userutils.js";
import { getSubtitleFormatFromUrl, isPublicSubtitleUrl } from "ott-common/subtitles.js";
import { assertPublicMediaUrl } from "./ffprobe.js";
import { conf } from "./ott-config.js";
import {
	ALL_SKIP_CATEGORIES,
	TEMPORARY_PLAYBACK_SPEED,
	TEMPORARY_PLAYBACK_SPEED_LEASE_MS,
	BUFFER_GATE_MAX_WAIT_MS,
	BUFFER_GATE_START_GRACE_MS,
	BUFFER_GATE_COOLDOWN_MS,
	MAX_NOTES_PER_ROOM,
	MAX_NOTE_LENGTH,
	MAX_CHAT_MESSAGE_LENGTH,
	MAX_QUEUE_ITEMS,
	MAX_SEEK_SECONDS,
	MAX_VIDEO_ID_LENGTH,
	PLAYBACK_READY_WAIT_MS,
	PLAYBACK_HARD_FALLBACK_MS,
	PLAYBACK_START_LEAD_MS,
	POSITION_CHECKPOINT_MS,
	playbackReadyBufferSeconds,
} from "ott-common/constants.js";
import { Mutex } from "@divine/synchronization";

const TEMPORARY_PLAYBACK_GESTURE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
/**
 * A hidden tab's 5 s heartbeat is itself throttled (often to once a minute), so a short
 * freshness window would bring its buffering report back into the gate. When a genuinely
 * fresh hidden report arrives it still excludes the viewer until they return.
 */
const BUFFER_GATE_DIAGNOSTICS_MAX_AGE_MS = 90_000;
const NATIVE_ODYSEE_MIME_REGEX = /video\/mp4|application\/(?:vnd\.apple\.mpegurl|x-mpegURL)/;
/** How many recent room events stay available for undo. */
const RECENT_EVENTS_LIMIT = 20;
/**
 * How long a leave event waits before it is published. A viewer who refreshes the page
 * or whose connection drops for a moment comes back within this window, and the room
 * should not announce that they left and returned.
 */
const LEAVE_EVENT_GRACE_MS = 5000;

/**
 * Represents a User from the Room's perspective.
 */
export class RoomUser {
	id: ClientId;
	token: AuthToken;
	user_id?: number;
	unregisteredUsername = "";
	user: User | null;
	playerStatus: PlayerStatus = PlayerStatus.none;
	/** Latest ephemeral health snapshot; logged when this viewer holds the gate. */
	diagnostics?: PlaybackDiagnostics;

	constructor(id: ClientId, token: AuthToken) {
		this.id = id;
		this.token = token;
		this.user = null;
	}

	public get isLoggedIn(): boolean {
		return !!this.user_id;
	}

	public get username(): string {
		if (this.isLoggedIn && this.user) {
			return this.user.username;
		} else {
			return this.unregisteredUsername;
		}
	}

	public async updateInfo(info: ClientInfo): Promise<void> {
		if (info.user_id) {
			// Cached lookup: status heartbeats call this every few seconds per viewer.
			const user = await usermanager.getUserCachedById(info.user_id);
			this.user_id = info.user_id;
			this.user = user;
		} else if (info.username) {
			this.unregisteredUsername = info.username;
			this.user_id = undefined;
			this.user = null;
		}
		if (info.status) {
			this.playerStatus = info.status;
		}
		if (info.diagnostics) {
			// Server time is what freshness checks use; a client clock may be far off.
			this.diagnostics = { ...info.diagnostics, receivedAt: Date.now() };
		}
	}
}

/**
 * Things that Rooms need to remember, but can safely be forgotten when the room is unloaded.
 * This rule does not necessarily apply to inherited fields.
 */
export interface RoomState extends RoomOptions, RoomStateComputed {
	currentSource: QueueItem | null;
	queue: VideoQueue;
	isPlaying: boolean;
	playbackPosition: number;
	/** Monotonic id for explicit seeks; lets clients seek hard instead of bending. */
	seekId: number;
	playbackSpeed: number;
	temporaryPlaybackSpeed: TemporaryPlaybackSpeed | null;
	playbackPreparation: PlaybackPreparation | null;
	resumeOnNextJoin: boolean;
	users: RoomUserInfo[];
	votes: Map<string, Set<ClientId>>;
	votesToSkip: Set<ClientId>;
	videoSegments: Segment[];
}

export type RoomStateFromRedis = Omit<RoomState, "userRoles" | "grants"> & {
	grants: [Role, GrantMask][];
	userRoles: [Role, number[]][];
};

export interface RoomStateComputed {
	hasOwner: boolean;
	hasPassword: boolean;
	voteCounts: Map<string, number>;
}

// Only these should be sent to clients, all others should be considered unsafe
export type RoomStateSyncable = Omit<
	RoomState,
	| "owner"
	| "passwordHash"
	| "votes"
	| "userRoles"
	| "users"
	| "resumeOnNextJoin"
	| "permissionsRevision"
>;

// Only these should be stored in redis
export type RoomStateStorable = Omit<
	RoomState,
	| "hasOwner"
	| "votes"
	| "voteCounts"
	| "users"
	| "votesToSkip"
	| "temporaryPlaybackSpeed"
	| "playbackPreparation"
> & { _playbackStart: Dayjs | null };

const syncableProps: (keyof RoomStateSyncable)[] = [
	"name",
	"title",
	"description",
	"isTemporary",
	"visibility",
	"queueMode",
	"currentSource",
	"queue",
	"isPlaying",
	"playbackPosition",
	"seekId",
	"playbackSpeed",
	"temporaryPlaybackSpeed",
	"playbackPreparation",
	"grants",
	"hasOwner",
	"hasPassword",
	"voteCounts",
	"videoSegments",
	"autoSkipSegmentCategories",
	"prevQueue",
	"restoreQueueBehavior",
	"enableVoteSkip",
	"bufferGateMode",
	"danmakuSource",
	"votesToSkip",
];

const storableProps: (keyof RoomStateStorable)[] = [
	"name",
	"title",
	"description",
	"isTemporary",
	"visibility",
	"queueMode",
	"currentSource",
	"queue",
	"isPlaying",
	"playbackPosition",
	"playbackSpeed",
	"resumeOnNextJoin",
	"grants",
	"userRoles",
	"owner",
	"_playbackStart",
	"videoSegments",
	"autoSkipSegmentCategories",
	"prevQueue",
	"restoreQueueBehavior",
	"enableVoteSkip",
	"bufferGateMode",
	"danmakuSource",
	"permissionsRevision",
];

/** Only these should be stored in persistent storage */
export type RoomStatePersistable = Omit<
	RoomState,
	| "isTemporary"
	| "currentSource"
	| "queue"
	| "isPlaying"
	| "playbackPosition"
	| "playbackSpeed"
	| "temporaryPlaybackSpeed"
	| "playbackPreparation"
	| "resumeOnNextJoin"
	| "users"
	| "votes"
	| "videoSegments"
	| "hasOwner"
	| "voteCounts"
	| "votesToSkip"
>;

type RoomDirtyProp = keyof RoomStateSyncable | "userRoles";

export class Room implements RoomState {
	_name = "";
	_title = "";
	_description = "";
	_visibility: Visibility = Visibility.Unlisted;
	_queueMode: QueueMode = QueueMode.Manual;
	isTemporary = false;
	_owner: User | null = null;
	grants: Grants = new Grants();
	userRoles: Map<Role, Set<number>>;
	_autoSkipSegmentCategories = Array.from(ALL_SKIP_CATEGORIES);
	restoreQueueBehavior: BehaviorOption = BehaviorOption.Always;
	_enableVoteSkip: boolean = false;
	_bufferGateMode = BufferGateMode.Off;
	/** The danmaku track this room shares; null when nobody set one. */
	_danmakuSource: RoomDanmakuSource | null = null;
	/**
	 * Viewers whose wait limit ran out. They must report ready before the room holds for
	 * them again; otherwise a viewer who is permanently stuck would put the room into a
	 * 15s paused / 30s playing loop for as long as they stay.
	 */
	private bufferGateExhausted: Set<ClientId> = new Set();
	/**
	 * A viewer that refreshes the page or loses the network for a moment should not look
	 * like they left and came back: the room would show "X left" and "X joined" to
	 * everyone else. The leave event waits a moment, and a join with the same session
	 * token cancels it. The user list itself is not delayed: the viewer disappears from
	 * it right away and the event is only the notification.
	 */
	private pendingLeaveEvents = new Map<AuthToken, ReturnType<typeof setTimeout>>();
	/** Argon2 hash of the room password; null when the room has no password. Never synced. */
	passwordHash: string | null = null;

	public get hasPassword(): boolean {
		return !!this.passwordHash;
	}

	public setPasswordHash(hash: string | null): void {
		this.passwordHash = hash;
		this.markDirty("hasPassword");
	}
	/** Which round of default-permission additions the stored grants already know about. */
	permissionsRevision: number | undefined = undefined;
	private bufferGate: {
		startedAt: number;
		waitingOn: ClientId[];
		pausedByGate: boolean;
	} | null = null;
	private lastPlayAt = -Infinity;
	private bufferGateCooldownUntil = -Infinity;
	/**
	 * A room rebuilt from storage has no playback intent: only the Redis snapshot remembers
	 * whether it was playing, so a restored queue is a list, not an instruction to play.
	 */
	private restoredFromStorage = false;

	_currentSource: QueueItem | null = null;
	queue: VideoQueue;
	_prevQueue: QueueItem[] | null = null;
	_isPlaying = false;
	_playbackPosition = 0;
	/** Monotonic id for explicit seeks; not persisted, but synced with the position. */
	seekId = 0;
	_playbackSpeed = 1;
	private temporarySpeed: (TemporaryPlaybackSpeed & { previousSpeed: number }) | null = null;
	private temporarySpeedTimer: ReturnType<typeof setTimeout> | null = null;
	private playbackStartTimer: ReturnType<typeof setTimeout> | null = null;
	/**
	 * The start timer is relative (monotonic) and therefore survives a wall-clock jump.
	 * Its callback sets this before the Date-based guard runs, so a backward jump cannot
	 * make the room wait for wall time to catch up.
	 */
	private playbackStartTimerDue = false;
	/**
	 * When the Redis snapshot last captured the playback position. A room that just plays
	 * never dirties a storable field, so without this checkpoint the only snapshot was the
	 * one from the last pause or seek and a crash lost everything since.
	 */
	private lastPositionCheckpoint = 0;
	playbackPreparation: PlaybackPreparation | null = null;
	resumeOnNextJoin = false;
	realusers: RoomUser[] = [];
	/**
	 * Map of videos in the format service + id to a set of client votes.
	 */
	votes: Map<string, Set<ClientId>> = new Map();
	_videoSegments: Segment[] = [];
	votesToSkip: Set<string> = new Set();

	_dirty: Set<RoomDirtyProp> = new Set();
	/** A vote or queue change since the last vote-mode sort; survives the dirty-set cleanup. */
	private queueOrderDirty = true;
	/** Events this room published recently; undo may only replay one of these. */
	private recentEvents: ServerMessageEvent[] = [];
	private readonly syncLock = new Mutex();
	log: winston.Logger;
	_playbackStart: Dayjs | null = null;
	_keepAlivePing: Dayjs;
	/**
	 * Used to defer grabbing sponsorblock segments to keep video dequeueing from blocking.
	 */
	wantSponsorBlock = false;
	private sponsorBlockFetch: Promise<void> | null = null;
	private sponsorBlockRequestId = 0;
	dontSkipSegmentsUntil: number | null = null;
	loadEpoch: number = -1;

	constructor(options: Partial<RoomOptions> & { resumeOnNextJoin?: boolean }) {
		this.log = getLogger(`room/${options.name}`);
		this.queue = new VideoQueue();
		this.userRoles = new Map([
			[Role.TrustedUser, new Set()],
			[Role.Moderator, new Set()],
			[Role.Administrator, new Set()],
		]);
		this.owner = null;
		this._keepAlivePing = dayjs();

		Object.assign(
			this,
			_.pick(
				options,
				"name",
				"title",
				"description",
				"visibility",
				"queueMode",
				"isTemporary",
				"owner",
				"currentSource",
				"queue",
				"playbackPosition",
				"isPlaying",
				"playbackSpeed",
				"autoSkipSegmentCategories",
				"prevQueue",
				"restoreQueueBehavior",
				"enableVoteSkip",
				"bufferGateMode",
				"danmakuSource",
				"passwordHash",
				"votesToSkip",
			),
		);
		this.resumeOnNextJoin = options.resumeOnNextJoin === true;
		if (this.restoreQueueBehavior === BehaviorOption.Never) {
			this.prevQueue = null;
		}
		if (Array.isArray(this.queue)) {
			this.queue = new VideoQueue(this.queue);
		}
		if (
			this.currentSource === null &&
			this.queue.length === 0 &&
			this.restoreQueueBehavior === BehaviorOption.Always &&
			this.prevQueue
		) {
			// unsafe enqueue to avoid event loop load
			// safe because we're in the constructor
			this.queue.items.push(...this.prevQueue);
			this.markDirty("queue");
			this.prevQueue = null;
			// The queue came from storage and nothing said the room was playing: it comes back
			// paused, so the first update tick must not dequeue and start playing it.
			this.restoredFromStorage = true;
		}
		if (options.grants instanceof Grants) {
			this.grants = options.grants;
		} else if (options.grants) {
			this.grants = new Grants(options.grants);
		}
		if (!(this.grants instanceof Grants)) {
			this.grants = new Grants(this.grants);
		} else if (this.grants instanceof Number) {
			this.grants = new Grants();
		}
		if (!this.grants) {
			this.grants = new Grants();
		}
		// A saved room keeps the grant masks it was created with, so a permission added to
		// the defaults afterwards would stay denied in every existing room. The revision
		// the snapshot was saved under tells us which additions it has not seen yet.
		this.permissionsRevision =
			typeof options.permissionsRevision === "number" ? options.permissionsRevision : 0;
		if (this.permissionsRevision < permissions.ROOM_PERMISSIONS_REVISION) {
			permissions.applyPermissionAdditions(this.grants, this.permissionsRevision);
			this.permissionsRevision = permissions.ROOM_PERMISSIONS_REVISION;
			// The grants and their revision form one checkpoint, including after a cold DB load.
			this.markDirty("grants");
		}
		if (options.userRoles) {
			if (options.userRoles instanceof Map) {
				this.userRoles = options.userRoles;
			} else {
				this.log.warn("userRoles was not an instance of Map");
				for (let role = Role.TrustedUser; role <= Role.Administrator; role++) {
					if (options.userRoles[role]) {
						this.userRoles.set(role, new Set(options.userRoles[role]));
					}
				}
			}
		}
		// eslint-disable-next-line @typescript-eslint/ban-ts-comment
		// @ts-expect-error
		if (options._playbackStart) {
			// eslint-disable-next-line @typescript-eslint/ban-ts-comment
			// @ts-expect-error
			this._playbackStart = dayjs(options._playbackStart);
		}
		if (Array.isArray(this.votesToSkip)) {
			this.votesToSkip = new Set(this.votesToSkip);
		} else {
			this.votesToSkip = new Set();
		}

		this.queue.onDirty(() => {
			this.markDirty("queue");
			this.queueOrderDirty = true;
		});
	}

	public get name(): string {
		return this._name;
	}

	public set name(value: string) {
		this._name = value;
		this.markDirty("name");
	}

	public get title(): string {
		return this._title;
	}

	public set title(value: string) {
		this._title = value;
		this.markDirty("title");
	}

	public get description(): string {
		return this._description;
	}

	public set description(value: string) {
		this._description = value;
		this.markDirty("description");
	}

	public get visibility(): Visibility {
		return this._visibility;
	}

	public set visibility(value: Visibility) {
		this._visibility = value;
		this.markDirty("visibility");
	}

	public get queueMode(): QueueMode {
		return this._queueMode;
	}

	public set queueMode(value: QueueMode) {
		this._queueMode = value;
		this.queueOrderDirty = true;
		this.markDirty("queueMode");
	}

	public get autoSkipSegmentCategories(): Category[] {
		return this._autoSkipSegmentCategories;
	}

	public set autoSkipSegmentCategories(value: Category[]) {
		this._autoSkipSegmentCategories = value;
		this.markDirty("autoSkipSegmentCategories");
	}

	public get currentSource(): QueueItem | null {
		return this._currentSource;
	}

	public set currentSource(value: QueueItem | null) {
		// Status from the previous video must never resume a replacement source.
		this.bufferGate = null;
		// A new video deserves a fresh read of everyone's readiness.
		this.bufferGateExhausted.clear();
		this.lastPlayAt = Date.now();
		this.endTemporaryPlaybackSpeed();
		this.cancelPlaybackPreparation();
		this._currentSource = value;
		this.markDirty("currentSource");
	}

	public get isPlaying(): boolean {
		return this._isPlaying;
	}

	public set isPlaying(value: boolean) {
		if (!value) {
			this.endTemporaryPlaybackSpeed();
		}
		this._isPlaying = value;
		this.markDirty("isPlaying");
	}

	public get playbackPosition(): number {
		return this._playbackPosition;
	}

	public set playbackPosition(value: number) {
		this._playbackPosition = value;
		this.markDirty("playbackPosition");
	}

	public get playbackSpeed(): number {
		return this._playbackSpeed;
	}

	public set playbackSpeed(value: number) {
		this._playbackSpeed = value;
		this.markDirty("playbackSpeed");
	}

	public get temporaryPlaybackSpeed(): TemporaryPlaybackSpeed | null {
		if (!this.temporarySpeed) {
			return null;
		}
		const { clientId, gestureId, speed } = this.temporarySpeed;
		return { clientId, gestureId, speed };
	}

	public get owner(): User | null {
		return this._owner;
	}

	public set owner(value: User | null) {
		this._owner = value;
		this.markDirty("hasOwner");
	}

	public get videoSegments(): Segment[] {
		return this._videoSegments;
	}

	public set videoSegments(value: Segment[]) {
		this._videoSegments = value;
		this.markDirty("videoSegments");
	}

	public get prevQueue(): QueueItem[] | null {
		return this._prevQueue;
	}

	public set prevQueue(value: QueueItem[] | null) {
		if (value === null && this._prevQueue === null) {
			return;
		}
		this._prevQueue = value;
		this.markDirty("prevQueue");
	}

	public get enableVoteSkip(): boolean {
		return this._enableVoteSkip;
	}

	public set enableVoteSkip(value: boolean) {
		this._enableVoteSkip = value;
		this.markDirty("enableVoteSkip");
	}

	public get bufferGateMode(): BufferGateMode {
		return this._bufferGateMode;
	}

	public set bufferGateMode(value: BufferGateMode) {
		this._bufferGateMode = value;
		this.markDirty("bufferGateMode");
	}

	public get danmakuSource(): RoomDanmakuSource | null {
		return this._danmakuSource;
	}

	public set danmakuSource(value: RoomDanmakuSource | null) {
		this._danmakuSource = value;
		this.markDirty("danmakuSource");
	}

	public get bufferingGateHeld(): boolean {
		return this.bufferGate?.pausedByGate === true;
	}

	private async releaseBufferGate(timedOut = false): Promise<void> {
		const gate = this.bufferGate;
		this.bufferGate = null;
		if (!gate) {
			return;
		}
		if (timedOut) {
			this.bufferGateCooldownUntil = Date.now() + BUFFER_GATE_COOLDOWN_MS;
			// Only a solo room needs this: the same single viewer would otherwise put the
			// room into a permanent 15s paused / 30s playing loop. In a shared room the
			// opt-in setting keeps its meaning (wait again after the cooldown).
			if (this.realusers.length === 1) {
				for (const id of gate.waitingOn) {
					this.bufferGateExhausted.add(id);
				}
			}
		}
		this.log.info(`buffer gate released${timedOut ? " after the wait limit" : ""}`);
		if (
			gate.pausedByGate &&
			!this.isPlaying &&
			this.realusers.length > 0 &&
			this.currentSource &&
			!this.playbackPreparation
		) {
			await this.play();
		}
	}

	/**
	 * A one-line, bounded view of why the waiting viewers are buffering. This is the
	 * difference between "we are waiting for X" and knowing whether X is on a 1 Mbps link,
	 * has a 2 s RTT, is in a hidden tab, or is dropping decoded frames.
	 */
	private bufferGateDiagnostics(waiting: RoomUser[]): string {
		const now = Date.now();
		return JSON.stringify(
			waiting.map(user => {
				const d = user.diagnostics;
				return {
					user: user.username,
					sampleAgeMs: d ? now - (d.receivedAt ?? d.sampledAt) : null,
					hidden: d?.hidden,
					paused: d?.paused,
					bufferAhead: d?.bufferAhead,
					bufferGrowth: d?.bufferGrowth,
					readyState: d?.readyState,
					networkState: d?.networkState,
					wsRttMs: d?.wsRttMs,
					netType: d?.connectionEffectiveType,
					downlinkMbps: d?.connectionDownlinkMbps,
					netRttMs: d?.connectionRttMs,
					hlsBandwidthKbps: d?.hlsBandwidthKbps,
					totalFrames: d?.totalFrames,
					droppedFrames: d?.droppedFrames,
					autoplayBlocked: d?.autoplayBlocked,
					errorCode: d?.errorCode,
				};
			}),
		);
	}

	private async evaluateBufferGate(): Promise<void> {
		if (this.bufferGate && Date.now() - this.bufferGate.startedAt >= BUFFER_GATE_MAX_WAIT_MS) {
			await this.releaseBufferGate(true);
			return;
		}
		// A solo room gates regardless of the setting: holding the clock for its only viewer
		// costs nobody, and letting it run ahead would skip the stalled span on recovery.
		// The opt-in setting decides who gets held up in a shared room.
		const soloViewer = this.realusers.length === 1;
		if (
			(this.bufferGateMode !== BufferGateMode.Pause && !soloViewer) ||
			this.temporarySpeed ||
			this.playbackPreparation ||
			!this.currentSource
		) {
			await this.releaseBufferGate();
			return;
		}
		const eligible = this.realusers.filter(user =>
			this.grants.granted(this.getRole(user), "playback.play-pause"),
		);
		// Only explicit buffering can hold the room: none/error are not a readiness vote.
		// A single viewer counts too, but someone whose wait already ran out must report
		// ready first — otherwise the hold would repeat forever.
		const waiting = eligible.filter(user => {
			if (
				user.playerStatus !== PlayerStatus.buffering ||
				this.bufferGateExhausted.has(user.id)
			) {
				return false;
			}
			// A background tab can buffer for a long time while its viewer is doing something
			// else. With an up-to-date hidden=true report it must not pause the foreground
			// audience; when it returns and reports hidden=false it can hold the room again.
			const diagnostics = user.diagnostics;
			if (
				diagnostics?.hidden === true &&
				Date.now() - (diagnostics.receivedAt ?? 0) <= BUFFER_GATE_DIAGNOSTICS_MAX_AGE_MS
			) {
				return false;
			}
			return true;
		});
		if (waiting.length === 0) {
			await this.releaseBufferGate();
			return;
		}
		// Evaluate an existing hold even though it deliberately paused the room clock.
		if (this.bufferGate) {
			this.bufferGate.waitingOn = waiting.map(user => user.id);
			return;
		}
		if (
			!this.isPlaying ||
			Date.now() - this.lastPlayAt < BUFFER_GATE_START_GRACE_MS ||
			Date.now() < this.bufferGateCooldownUntil
		) {
			return;
		}
		this.bufferGate = {
			startedAt: Date.now(),
			waitingOn: waiting.map(user => user.id),
			pausedByGate: true,
		};
		this.log.info(
			`buffer gate engaged: holding playback for ${waiting
				.map(user => user.username)
				.join(", ")}; diagnostics=${this.bufferGateDiagnostics(waiting)}`,
		);
		await this.pause(true);
	}

	get users(): RoomUserInfo[] {
		const infos: RoomUserInfo[] = [];
		for (const user of this.realusers) {
			const info: RoomUserInfo = {
				id: user.id,
				name: user.username,
				isLoggedIn: user.isLoggedIn,
				status: user.playerStatus,
				role: this.getRole(user),
			};
			infos.push(info);
		}
		return infos;
	}

	private markDirty(prop: RoomDirtyProp): void {
		this._dirty.add(prop);
		this.throttledSync();
	}

	private cleanDirty() {
		this._dirty.clear();
		this.queue.clean();
	}

	private clearQueueItemTrim(queueItem: QueueItem): QueueItem {
		const { startAt: _startAt, endAt: _endAt, ...queueItemWithoutTrim } = queueItem;
		return queueItemWithoutTrim;
	}

	async dequeueNext() {
		await this.releaseBufferGate();
		this.log.debug(`dequeuing next video. mode: ${this.queueMode}`);
		if (this.enableVoteSkip) {
			this.votesToSkip.clear();
			this.markDirty("votesToSkip");
		}

		if (this.currentSource !== null) {
			counterSecondsWatched
				.labels({ service: this.currentSource.service })
				.inc(this.calcDurationFromPlaybackStart());
			if (this.queueMode === QueueMode.Dj) {
				this.log.debug(`queue in dj mode, restarting current item`);
				this.currentSource = this.clearQueueItemTrim(this.currentSource);
				this.playbackPosition = 0;
				this._playbackStart = dayjs();
				if (!this.isPlaying) {
					// Starting the clock alone is not enough; the room must actually be playing.
					await this.play();
				}
				return;
			} else if (this.queueMode === QueueMode.Loop) {
				this.log.debug(`queue in loop mode, requeuing current item`);
				// The dequeue below restores the cap; this internal path is allowed one
				// transient overflow so a full queue keeps looping.
				await this.queue.enqueueOverflow(this.clearQueueItemTrim(this.currentSource));
			}
		}
		if (this.queue.length > 0) {
			this.log.debug(`queue has items in it, dequeuing`);

			await this.queue.dequeue(item => {
				this.currentSource = item ?? null;
			});
			this.playbackPosition = this.currentSource?.startAt ?? 0;
			this._playbackStart = dayjs();
			if (this.videoSegments.length > 0) {
				this.videoSegments = [];
			}
			if (this.currentSource) {
				// Votes for the dequeued video have nowhere to go; drop them so the
				// vote map cannot grow without bound over a room's lifetime.
				this.votes.delete(this.currentSource.service + this.currentSource.id);
				this.markDirty("voteCounts");
			}
			if (this.restoredFromStorage) {
				// Nothing to resume from: a restored room hands the item over paused so a viewer
				// can continue watching deliberately instead of missing the opening.
				this._playbackStart = null;
			} else if (this.canHoldPlaybackForPreparation()) {
				// Holding is what keeps the next episode's opening intact: the clock only starts
				// once a viewer has the first frame up.
				this.holdPlaybackForPreparation();
			} else if (!this.isPlaying) {
				// A dequeue into an idle room (first video added, playNow, skip while paused)
				// implies the intent to play; starting only the clock leaves the room stuck paused.
				await this.play();
			}
		} else if (this.currentSource !== null) {
			this.log.debug(`queue is empty, but currentSource is not, clearing currentSource`);
			if (this.isPlaying) {
				this.isPlaying = false;
			}
			this.playbackPosition = 0;
			this._playbackStart = dayjs();
			this.currentSource = null;
		}

		if (
			conf.get("video.sponsorblock.enabled") &&
			this.autoSkipSegmentCategories.length > 0 &&
			this.currentSource
		) {
			this.wantSponsorBlock = true;
		}
		if (!this.currentSource && this.videoSegments.length > 0) {
			this.videoSegments = [];
		}
		this.playbackSpeed = 1;

		this.log.debug(`Dirty props: ${Array.from(this._dirty)}`);
	}

	/**
	 * Publish a message to the client manager. These messages get broadcasted to all the clients connected, and joined to this room.
	 * @param msg The message to publish.
	 */
	async publish(msg: ServerMessage): Promise<void> {
		roommanager.publish(this.name, msg);
	}

	/**
	 * Send a command to the ClientManager. This is used for things like kicking users, or sending a message to a specific client.
	 */
	async command(cmd: ClientManagerCommand): Promise<void> {
		roommanager.command(this.name, cmd);
	}

	async publishRoomEvent(
		request: RoomRequest,
		context: RoomRequestContext,
		additional?: RoomEventContext,
		knownUser?: RoomUserInfo,
	): Promise<void> {
		if (context.clientId === undefined) {
			this.log.warn("context.clientId was undefined, not publishing event");
			return;
		}
		// A delayed event outlives the viewer it is about, so it carries the user info
		// with it instead of looking it up again.
		let user = knownUser;
		if (!user) {
			try {
				user = this.getUserInfo(context.clientId);
			} catch {
				this.log.warn("Could not find the client for a room event, not publishing");
				return;
			}
		}
		const message: ServerMessageEvent = {
			action: "event",
			request,
			user,
			additional: additional ?? {},
		};
		// Keep a bounded, server-owned copy for undo: a client echo is matched against
		// these, and the recorded copy (never the echo) is what a matching undo applies.
		this.recentEvents.push(_.cloneDeep(message));
		if (this.recentEvents.length > RECENT_EVENTS_LIMIT) {
			this.recentEvents.shift();
		}
		await this.publish(message);
	}

	isOwner(user: RoomUser): boolean {
		return !!user.user && !!this.owner && user.user.id === this.owner.id;
	}

	get hasOwner(): boolean {
		return !!this.owner;
	}

	getRole(user?: RoomUser): Role {
		if (!user) {
			return Role.UnregisteredUser;
		}
		if (this.isOwner(user)) {
			return Role.Owner;
		}
		if (user.user) {
			for (let i = Role.Administrator; i >= Role.TrustedUser; i--) {
				if (this.userRoles.get(i)?.has(user.user.id)) {
					return i;
				}
			}
		}
		if (user.isLoggedIn) {
			return Role.RegisteredUser;
		} else {
			return Role.UnregisteredUser;
		}
	}

	async getRoleFromToken(token: AuthToken): Promise<Role> {
		const session = await tokens.getSessionInfo(token);
		return this.getRoleFromSession(session);
	}

	getRoleFromSession(session: SessionInfo): Role {
		if (session && "user_id" in session) {
			if (this.owner && this.owner.id === session.user_id) {
				return Role.Owner;
			}
			for (let i = Role.Administrator; i >= Role.TrustedUser; i--) {
				if (this.userRoles.get(i)?.has(session.user_id)) {
					return i;
				}
			}
			return Role.RegisteredUser;
		} else {
			return Role.UnregisteredUser;
		}
	}

	getUser(client: ClientId): RoomUser | undefined {
		for (const user of this.realusers) {
			if (user.id === client) {
				return user;
			}
		}
	}

	getUserFromToken(token: AuthToken): RoomUser | undefined {
		for (const user of this.realusers) {
			if (user.token === token) {
				return user;
			}
		}
	}

	getUserInfo(client: ClientId): RoomUserInfo {
		for (const user of this.users) {
			if (user.id === client) {
				return user;
			}
		}
		throw new Error("Client not found");
	}

	async getUserInfoFromToken(
		token: AuthToken,
	): Promise<Pick<RoomUserInfo, "name" | "isLoggedIn">> {
		if (!token) {
			throw new Error("token is a required parameter.");
		}
		const session: SessionInfo = await tokens.getSessionInfo(token);
		if (!session) {
			this.log.error("Session info for auth token was not found.");
			throw new Error("Session info not found.");
		}
		if (session.isLoggedIn) {
			const user = await usermanager.getUser({ id: session.user_id });
			return {
				name: user.username,
				isLoggedIn: true,
			};
		} else {
			return {
				name: session.username,
				isLoggedIn: false,
			};
		}
	}

	getClientIdFromToken(token: AuthToken): Result<ClientId, ClientNotFoundInRoomException> {
		for (const user of this.realusers) {
			if (user.token === token) {
				return ok(user.id);
			}
		}
		return err(new ClientNotFoundInRoomException(this.name));
	}

	/** Get how much time (in seconds) has elapsed, in terms of where the playback head should be, since playback started. Returns 0 if the media is not playing. */
	calcDurationFromPlaybackStart(): number {
		if (this._playbackStart !== null) {
			return calculateCurrentPosition(this._playbackStart, dayjs(), 0, this.playbackSpeed);
		} else {
			return 0;
		}
	}

	get realPlaybackPosition(): number {
		if (this._playbackStart && this.isPlaying) {
			return this.playbackPosition + this.calcDurationFromPlaybackStart();
		} else {
			return this.playbackPosition;
		}
	}

	get voteCounts(): Map<string, number> {
		const counts = new Map();
		for (const [vid, votes] of this.votes.entries()) {
			counts.set(vid, votes.size);
		}
		return counts;
	}

	public async update(): Promise<void> {
		// RoomManager already ticks once per second; no detached gate timers to leak on unload.
		await this.evaluateBufferGate();
		// A room that simply plays never dirties a storable field, so the snapshot would still
		// describe the last pause. Check pointing on a schedule bounds what a crash can lose.
		// Not every tick: the debounce is 5 s and the payload is the whole storable state.
		if (this.isPlaying && Date.now() - this.lastPositionCheckpoint >= POSITION_CHECKPOINT_MS) {
			this.lastPositionCheckpoint = Date.now();
			this.saveStateToRedisDebounced();
		}
		if (this.playbackPreparation) {
			this.refreshPlaybackPreparation();
			const preparation = this.playbackPreparation;
			if (
				preparation &&
				(preparation.startAt === undefined || preparation.startAt === null)
			) {
				const now = Date.now();
				if (this.allEligibleReady(preparation)) {
					this.schedulePlaybackStart(null);
				} else if (now >= (preparation.deadlineAt ?? Infinity)) {
					const readyCount = preparation.ready?.length ?? 0;
					if (readyCount > 0) {
						this.schedulePlaybackStart("partial");
					} else if (now >= (preparation.hardDeadlineAt ?? Infinity)) {
						this.schedulePlaybackStart("forced");
					} else if (preparation.fallback !== "none") {
						preparation.fallback = "none";
						this.markDirty("playbackPreparation");
					}
				}
			}
			const startAt = this.playbackPreparation?.startAt;
			const startDue =
				startAt !== undefined &&
				startAt !== null &&
				(this.playbackStartTimerDue || Date.now() >= startAt);
			if (startDue) {
				await this.startPreparedPlayback();
			}
		}
		if (this.temporarySpeed) {
			const owner = this.getUser(this.temporarySpeed.clientId);
			if (!owner || !this.grants.granted(this.getRole(owner), "playback.speed")) {
				this.endTemporaryPlaybackSpeed();
			}
		}
		if (this.currentSource === undefined) {
			this.currentSource = null; // sanity check
		}

		const current = this.currentSource;
		// An unknown length is not an end: live media and sources whose probe failed have
		// none, and reading it as 0 made the next tick dequeue them right after starting.
		const currentEnd = current?.endAt ?? current?.length;
		const currentHasEnd =
			!current?.isLive &&
			typeof currentEnd === "number" &&
			Number.isFinite(currentEnd) &&
			currentEnd > 0;
		const currentEnded =
			current !== null &&
			this.isPlaying &&
			currentHasEnd &&
			this.realPlaybackPosition > currentEnd;

		if (current !== null && currentEnded) {
			counterMediaWatched.labels({ service: current.service }).inc();
		}
		if ((current === null && this.queue.length > 0) || currentEnded) {
			await this.dequeueNext();
		}

		if (
			this.realusers.length > 0 &&
			this._keepAlivePing.add(conf.get("room.unload_after") * 0.9, "second").isBefore(dayjs())
		) {
			this._keepAlivePing = dayjs();
			await redisClient.expire(
				`room:${this.name.toLowerCase()}`,
				conf.get("room.expire_after"),
			);
		}

		// Sort queue according to queue mode. A tick with no vote or queue change would
		// otherwise re-sort (and serialize) the whole queue every second for nothing.
		if (this.queueMode === QueueMode.Vote && this.queueOrderDirty) {
			await this.queue.orderBy(
				[
					video => {
						const votes = this.votes.get(video.service + video.id);
						return votes ? votes.size : 0;
					},
				],
				["desc"],
			);
			// Clear after the sort: orderBy's own markDirty must not schedule another one.
			this.queueOrderDirty = false;
		}

		if (conf.get("video.sponsorblock.enabled") && this.autoSkipSegmentCategories.length > 0) {
			if (this.wantSponsorBlock && !this.sponsorBlockFetch) {
				this.wantSponsorBlock = false;
				// External metadata must not stall this room's clock or the other rooms' ticks.
				this.sponsorBlockFetch = this.refreshSponsorBlockSegments();
			}

			if (
				this.dontSkipSegmentsUntil &&
				this.realPlaybackPosition >= this.dontSkipSegmentsUntil
			) {
				this.dontSkipSegmentsUntil = null;
			}

			if (
				this.isPlaying &&
				this.videoSegments.length > 0 &&
				this.dontSkipSegmentsUntil === null
			) {
				const segment = this.getSegmentForTime(this.realPlaybackPosition);
				if (segment && this.autoSkipSegmentCategories.includes(segment.category)) {
					this.log.silly(`Segment ${segment.category} is now playing, skipping`);
					this.seekRaw(segment.endTime);
					await this.publish({
						action: "eventcustom",
						text: `Skipped ${segment.category}`,
					});
				}
			}
		}
	}

	throttledSync = _.debounce(
		() =>
			// eslint-disable-next-line promise/prefer-await-to-then -- Debounced background saves must handle their own rejection.
			this.sync().catch(error => {
				// syncDirty retains the checkpoint; the room manager will retry it.
				this.log.error(`Background room checkpoint failed: ${error}`);
			}),
		50,
		{ trailing: true },
	);

	/**
	 * Serialize the room's state so that it can be stored in redis
	 */
	public serializeState(): string {
		const state: RoomStateStorable = _.pick(this, ...storableProps);
		// The stored `playbackPosition` is only re-anchored by flushPlaybackPosition (pause,
		// seek, speed change), so a snapshot taken while playing carried the position from the
		// last pause. A process killed by the OOM killer then restored the room minutes behind.
		// Always write where the room actually is, the same way syncableState does.
		const now = dayjs();
		state.playbackPosition = this.realPlaybackPosition;
		if (this.isPlaying) {
			// A restored room adds everything between `_playbackStart` and load time to the
			// stored position. The position above is sampled now, so the anchor has to be now
			// too; keeping the anchor of the last pause/seek counted that span twice.
			state._playbackStart = now;
		}
		if (this.bufferingGateHeld) {
			// Preserve playback intent through a crash without persisting the transient hold.
			state.resumeOnNextJoin = true;
		}
		if (this.temporarySpeed) {
			// A crash/restart must never turn a held gesture into a permanent speed setting.
			state.playbackSpeed = this.temporarySpeed.previousSpeed;
			state._playbackStart = this.isPlaying ? now : null;
		}
		if (state.owner) {
			// The owner row includes the argon2 hash and salt. Redundant in Redis (the
			// room only needs the id to re-link the owner), and Redis leaks are far more
			// common than Postgres leaks; never store password material here.
			state.owner = { id: state.owner.id } as typeof state.owner;
		}

		return JSON.stringify(state, replacer);
	}

	public syncableState(): RoomStateSyncable {
		const sync = _.pick(this, syncableProps);
		sync.playbackPosition = this.realPlaybackPosition;
		return sync;
	}

	/**
	 * The playback position together with the server-clock instant it was sampled at, taken
	 * from one call so the two always describe the same moment. A sync message carries both
	 * (see `ServerMessageSync.serverTime`): without the timestamp a client can only guess
	 * how long the message spent in flight before it read it.
	 */
	public playbackClock(): { playbackPosition: number; serverTime: number } {
		const serverTime = Date.now();
		return { playbackPosition: this.realPlaybackPosition, serverTime };
	}

	public serializeSyncableState(): string {
		const state: RoomStateSyncable = this.syncableState();

		return JSON.stringify(state, replacer);
	}

	private async saveStateToRedis(): Promise<void> {
		this.log.debug("saving full state in redis");
		await redisClient.set(`room:${this.name.toLowerCase()}`, this.serializeState(), {
			EX: conf.get("room.expire_after"),
		});
	}

	saveStateToRedisDebounced = _.debounce(
		() =>
			// eslint-disable-next-line promise/prefer-await-to-then -- A timer-triggered save has nobody to hand its rejection to.
			this.saveStateToRedis().catch(error => {
				// The dirty set was already cleared, so the next markDirty retries the save.
				this.log.error(`Background room state save failed: ${error}`);
			}),
		5000,
	);

	/** Save the current item with its position, followed by the remaining queue. */
	public queueSnapshot(): QueueItem[] | null {
		const items = this.queue.items.map(item => ({ ...item }));
		if (this.currentSource) {
			items.unshift({ ...this.currentSource, startAt: this.realPlaybackPosition });
		}
		if (items.length > 0) {
			return items;
		}
		return this.prevQueue?.map(item => ({ ...item })) ?? null;
	}

	public async sync(): Promise<void> {
		await this.syncLock.protect(() => this.syncDirty());
	}

	private async syncDirty(): Promise<void> {
		if (this._dirty.size === 0) {
			return;
		}

		this.log.debug(`synchronizing dirty props: ${Array.from(this._dirty).toString()}`);

		let msg: ServerMessageSync = {
			action: "sync",
		};

		const state: RoomStateSyncable = this.syncableState();
		const clock = this.playbackClock();
		// hasOwner is the safe sync field, while the snapshot stores the owner identity.
		const isAnyDirtyStorable =
			this._dirty.has("hasOwner") ||
			Array.from(this._dirty).some(prop => storableProps.includes(prop as any));

		msg = Object.assign(msg, _.pick(state, Array.from(this._dirty)));
		if (
			["currentSource", "isPlaying", "playbackSpeed", "playbackPosition"].some(prop =>
				this._dirty.has(prop as RoomDirtyProp),
			)
		) {
			// A client anchors its clock on the position a sync carries. A message that changes
			// the source or the clock without one made it re-anchor around its old position, so
			// a metadata-only update moved every viewer by its own drift. This is outgoing only:
			// the dirty set and the persisted snapshot are unchanged.
			msg.playbackPosition = clock.playbackPosition;
			// The matching sample instant, so an arriving message does not become the anchor.
			// A position that is dirty on its own (an explicit seek) needs it most: that is the
			// message every viewer is supposed to land on the same frame for.
			msg.serverTime = clock.serverTime;
		}
		const persistentSettings: (keyof RoomStatePersistable)[] = [
			"title",
			"description",
			"visibility",
			"queueMode",
			"autoSkipSegmentCategories",
			"grants",
			"userRoles",
			"owner",
			"prevQueue",
			"restoreQueueBehavior",
			"enableVoteSkip",
			"bufferGateMode",
			"danmakuSource",
		];
		const settings: Partial<RoomStatePersistable> = _.pick(
			this,
			persistentSettings.filter(prop => this._dirty.has(prop as RoomDirtyProp)),
		);
		if (this._dirty.has("grants")) {
			settings.permissionsRevision = this.permissionsRevision;
		}
		if (this._dirty.has("hasOwner")) {
			settings.owner = this.owner;
		}
		if (
			["queue", "currentSource", "isPlaying", "playbackPosition", "prevQueue"].some(prop =>
				this._dirty.has(prop as keyof RoomStateSyncable),
			)
		) {
			settings.prevQueue = this.queueSnapshot();
		}
		// New changes arriving during I/O must remain dirty for the next checkpoint.
		const dirty = new Set(this._dirty);
		this.cleanDirty();
		try {
			if (isAnyDirtyStorable) {
				await this.saveStateToRedisDebounced();
			}
			// Persist durable permanent-room state before broadcasting so a transient Postgres
			// outage does not repeatedly broadcast `seekId` to clients while retrying the write.
			if (!this.isTemporary && !_.isEmpty(settings)) {
				const persisted = await storage.updateRoom({ name: this.name, ...settings });
				if (!persisted) {
					throw new Error("Failed to persist permanent room state");
				}
			}
			if (!_.isEmpty(msg)) {
				this.log.debug("sending sync message");
				await this.publish(msg);
			}
		} catch (error) {
			for (const prop of dirty) {
				this._dirty.add(prop);
			}
			throw error;
		}
	}

	public cancelPendingPersistence(): void {
		this.throttledSync.cancel();
		this.saveStateToRedisDebounced.cancel();
	}

	public async syncUser(info: RoomUserInfo): Promise<void> {
		this.log.debug(`syncing user: ${info.name}`);
		await this.publish({
			action: "user",
			update: {
				kind: "update",
				value: info,
			},
		});
	}

	public async onBeforeUnload(): Promise<void> {
		this.sponsorBlockRequestId++;
		this.clearPlaybackStartTimer();
		this.endTemporaryPlaybackSpeed();
		// A room that goes away must not publish a leave event afterwards.
		for (const timer of this.pendingLeaveEvents.values()) {
			clearTimeout(timer);
		}
		this.pendingLeaveEvents.clear();
		if (!this.isTemporary) {
			// A preparation belongs to a connection, but its paused resume intent may survive in Redis.
			this.pausePlaybackClock();
			// Force a final checkpoint through the same lock as background saves.
			this.markDirty("currentSource");
		}
		this.throttledSync.cancel();
		try {
			await this.sync();
			await this.saveStateToRedisDebounced.flush();
		} finally {
			this.cancelPendingPersistence();
		}
	}

	/**
	 * If true, the room is stale, and should be unloaded.
	 */
	get isStale(): boolean {
		const staleTime = dayjs().diff(this._keepAlivePing, "seconds");
		return staleTime > conf.get("room.unload_after");
	}

	public isVideoInQueue(video: VideoId): boolean {
		if (
			this.currentSource &&
			this.currentSource.service === video.service &&
			this.currentSource.id === video.id
		) {
			return true;
		}
		return this.queue.contains(video);
	}

	/**
	 * Grabs video segments from Sponsorblock for the current video.
	 */
	async fetchSponsorBlockSegments(): Promise<void> {
		const requestId = ++this.sponsorBlockRequestId;
		const source = this.currentSource;
		if (!source || source.service !== "youtube") {
			if (this.videoSegments.length > 0) {
				this.videoSegments = [];
			}
			return;
		}
		this.log.info(`fetching sponsorblock segments for ${source.service}:${source.id}`);
		const segments = await fetchSegments(source.id);
		if (this.currentSource === source && this.sponsorBlockRequestId === requestId) {
			this.videoSegments = segments;
		}
	}

	private async refreshSponsorBlockSegments(): Promise<void> {
		try {
			await this.fetchSponsorBlockSegments();
		} catch (e) {
			if (e instanceof SponsorblockResponseError) {
				if (e.status === 404) {
					this.log.debug("No sponsorblock segments available for this video.");
				} else {
					this.log.error(
						`Failed to grab sponsorblock segments: ${e.name} ${e.status} ${e.message}`,
					);
				}
			} else {
				this.log.error(`Failed to grab sponsorblock segments: ${String(e)}`);
			}
		} finally {
			this.sponsorBlockFetch = null;
		}
	}

	/** Updates playbackPosition according to the computed value, and resets _playbackStart */
	flushPlaybackPosition(): void {
		counterSecondsWatched
			.labels({ service: this.currentSource?.service })
			.inc(this.calcDurationFromPlaybackStart());
		this.playbackPosition = this.realPlaybackPosition;
		this._playbackStart = dayjs();
	}

	getSegmentForTime(time: number): Segment | undefined {
		for (const segment of this.videoSegments) {
			if (time >= segment.startTime && time <= segment.endTime) {
				return segment;
			}
		}
	}

	public async deriveRequestContext(
		authorization: RoomRequestAuthorization,
	): Promise<RoomRequestContext> {
		// A cached member is an identity, not proof that its session still exists.
		const session = await tokens.getSessionInfo(authorization.token);
		if (!session) {
			throw new Error("Invalid token, unauthorized request");
		}
		if (authorization.clientId) {
			const user = this.getUser(authorization.clientId);
			const sessionMatchesMember =
				user !== undefined &&
				user.token === authorization.token &&
				(session.isLoggedIn
					? user.user_id === session.user_id
					: user.user_id === undefined);
			if (user && sessionMatchesMember) {
				return {
					username: user.username,
					role: this.getRole(user),
					clientId: authorization.clientId,
					auth: authorization,
				};
			}
		}

		// the user is not in the room, but they may have a valid session

		let username: string;
		if (session.isLoggedIn) {
			const user = await usermanager.getUser({ id: session.user_id });
			username = user.username;
		} else {
			username = session.username;
		}

		return {
			username,
			role: this.getRoleFromSession(session),
			clientId: authorization.clientId,
			auth: authorization,
		};
	}

	public async processUnauthorizedRequest(
		request: RoomRequest,
		authorization: RoomRequestAuthorization,
	): Promise<void> {
		if (!authorization.clientId) {
			const id = this.getClientIdFromToken(authorization.token);
			if (id.ok) {
				authorization.clientId = id.value;
			}
		}
		await this.processRequest(request, await this.deriveRequestContext(authorization));
	}

	/** Process the room request, but unsafely trust the client id of the room request */
	public async processRequestUnsafe(request: RoomRequest, clientid: ClientId): Promise<void> {
		const userInfo = this.getUserInfo(clientid);
		await this.processRequest(request, {
			username: userInfo.name,
			role: userInfo.role,
			clientId: clientid,
		});
	}

	public async processRequest(request: RoomRequest, context: RoomRequestContext): Promise<void> {
		counterRoomRequests.labels({ type: RoomRequestType[request.type] }).inc();
		const permissions = new Map([
			[RoomRequestType.PlaybackRequest, "playback.play-pause"],
			[RoomRequestType.SkipRequest, "playback.skip"],
			[RoomRequestType.SeekRequest, "playback.seek"],
			[RoomRequestType.AddRequest, "manage-queue.add"],
			[RoomRequestType.UpdateQueueItemRequest, "manage-queue.edit"],
			[RoomRequestType.RemoveRequest, "manage-queue.remove"],
			[RoomRequestType.OrderRequest, "manage-queue.order"],
			[RoomRequestType.VoteRequest, "manage-queue.vote"],
			[RoomRequestType.ChatRequest, "chat"],
			[RoomRequestType.PlayNowRequest, "manage-queue.play-now"],
			[RoomRequestType.ShuffleRequest, "manage-queue.order"],
			[RoomRequestType.PlaybackSpeedRequest, "playback.speed"],
			[RoomRequestType.KickRequest, "manage-users.kick"],
			[RoomRequestType.AddNoteRequest, "configure-room.set-notes"],
			[RoomRequestType.DeleteNoteRequest, "configure-room.set-notes"],
		]);
		const permission = permissions.get(request.type);
		if (permission) {
			this.grants.check(context.role, permission);
		}

		this.log.debug(
			`processing request: ${request.type} for ${context.username} (client: ${context.clientId})`,
		);

		type RoomRequestHandlers = Omit<
			PickFunctions<Room, RoomRequestBase, RoomRequestContext>,
			"processRequest" | "publishRoomEvent"
		>;
		const handlers: Record<RoomRequestType, keyof RoomRequestHandlers | null> = {
			[RoomRequestType.JoinRequest]: "joinRoom",
			[RoomRequestType.LeaveRequest]: "leaveRoom",
			[RoomRequestType.PlaybackRequest]: "playback",
			[RoomRequestType.SkipRequest]: "skip",
			[RoomRequestType.SeekRequest]: "seek",
			[RoomRequestType.AddRequest]: "addToQueue",
			[RoomRequestType.UpdateQueueItemRequest]: "updateQueueItem",
			[RoomRequestType.RemoveRequest]: "removeFromQueue",
			[RoomRequestType.OrderRequest]: "reorderQueue",
			[RoomRequestType.VoteRequest]: "vote",
			[RoomRequestType.PromoteRequest]: "promoteUser",
			[RoomRequestType.UpdateUser]: "updateUser",
			[RoomRequestType.ChatRequest]: "chat",
			[RoomRequestType.UndoRequest]: "undo",
			[RoomRequestType.ApplySettingsRequest]: "applySettings",
			[RoomRequestType.PlayNowRequest]: "playNow",
			[RoomRequestType.ShuffleRequest]: "shuffle",
			[RoomRequestType.PlaybackSpeedRequest]: "setPlaybackSpeed",
			[RoomRequestType.RestoreQueueRequest]: "restoreQueue",
			[RoomRequestType.KickRequest]: "kickUser",
			[RoomRequestType.TemporaryPlaybackSpeedRequest]: "setTemporaryPlaybackSpeed",
			[RoomRequestType.AddNoteRequest]: "addNote",
			[RoomRequestType.DeleteNoteRequest]: "deleteNote",
		};

		const handler = handlers[request.type];
		if (handler) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			await this[handler](request as any, context);
		} else {
			this.log.error(`No room request handler: ${request.type}`);
		}
	}

	public getGrantsForUser(id: ClientId): GrantMask {
		const user = this.getUser(id);
		if (!user) {
			return 0;
		}
		return this.grants.getMask(this.getRole(user));
	}

	public async setGrants(grants: Grants): Promise<void> {
		this.grants.setAllGrants(grants);
		this.markDirty("grants");
		await this.evaluateBufferGate();
	}

	public async play(): Promise<void> {
		if (this.bufferGate) {
			// A viewer explicitly chose to continue; do not immediately recapture playback.
			this.bufferGate = null;
			this.bufferGateCooldownUntil = Date.now() + BUFFER_GATE_COOLDOWN_MS;
			this.log.info("buffer gate released: playback was continued manually");
		}
		this.cancelPlaybackPreparation();
		this.restoredFromStorage = false;
		if (this.isPlaying) {
			this.log.silly("already playing");
			return;
		}
		this.log.debug("playback started");
		this.lastPlayAt = Date.now();
		this.isPlaying = true;
		this._playbackStart = dayjs();
	}

	public async pause(byBufferGate = false): Promise<void> {
		if (!byBufferGate) {
			// A manual pause revokes the gate's right to restart playback.
			this.bufferGate = null;
		}
		// An explicit pause cancels even a preparation that has not started the clock yet.
		this.cancelPlaybackPreparation();
		this.pausePlaybackClock();
	}

	private pausePlaybackClock(): void {
		this.endTemporaryPlaybackSpeed();
		if (!this.isPlaying) {
			this.log.silly("already paused");
			return;
		}
		this.log.debug("playback paused");
		this.flushPlaybackPosition();
		this._playbackStart = null;
		this.isPlaying = false;
	}

	private cancelPlaybackPreparation(): void {
		this.clearPlaybackStartTimer();
		if (this.playbackPreparation) {
			this.playbackPreparation = null;
			this.markDirty("playbackPreparation");
		}
		if (this.resumeOnNextJoin) {
			this.resumeOnNextJoin = false;
			// This also checkpoints the private Redis-only resume intent.
			this.markDirty("isPlaying");
		}
	}

	private clearPlaybackStartTimer(): void {
		if (this.playbackStartTimer) {
			clearTimeout(this.playbackStartTimer);
			this.playbackStartTimer = null;
		}
		this.playbackStartTimerDue = false;
	}

	/** The viewers who can report readiness for a held source, snapshotted at round start. */
	private eligiblePreparers(): RoomUser[] {
		return this.realusers.filter(user =>
			this.grants.granted(this.getRole(user), "playback.play-pause"),
		);
	}

	private playbackEligibleIds(preparation: PlaybackPreparation): ClientId[] {
		const eligible = preparation.eligible ?? [preparation.clientId];
		return eligible.filter(id => {
			const user = this.getUser(id);
			return !!user && this.grants.granted(this.getRole(user), "playback.play-pause");
		});
	}

	private allEligibleReady(preparation: PlaybackPreparation): boolean {
		const eligible = this.playbackEligibleIds(preparation);
		if (eligible.length === 0) {
			return false;
		}
		const ready = new Set((preparation.ready ?? []).map(report => report.clientId));
		return eligible.every(id => ready.has(id));
	}

	private readyBufferIsEnough(
		preparation: PlaybackPreparation,
		prepared: PlaybackPrepared,
	): boolean {
		if (prepared.bufferAhead === undefined || prepared.bufferAhead === null) {
			// Older clients only report the first frame. Accept them rather than deadlocking
			// a mixed-version room; new clients always include the buffer runway.
			return true;
		}
		return prepared.bufferAhead >= playbackReadyBufferSeconds(preparation.video.service);
	}

	private schedulePlaybackStart(fallback: PlaybackPreparation["fallback"]): void {
		const preparation = this.playbackPreparation;
		if (!preparation || (preparation.startAt !== undefined && preparation.startAt !== null)) {
			return;
		}
		const now = Date.now();
		const eligible = this.playbackEligibleIds(preparation);
		preparation.fallback = fallback;
		this.clearPlaybackStartTimer();
		if (eligible.length <= 1) {
			// A single viewer has nobody to wait for; there is no reason to add the lead.
			preparation.startAt = now;
			this.playbackStartTimerDue = true;
			this.markDirty("playbackPreparation");
			void this.startPreparedPlayback();
			return;
		}
		preparation.startAt = now + PLAYBACK_START_LEAD_MS;
		this.markDirty("playbackPreparation");
		this.playbackStartTimer = setTimeout(() => {
			this.playbackStartTimerDue = true;
			void this.startPreparedPlayback();
		}, PLAYBACK_START_LEAD_MS);
		this.playbackStartTimer.unref?.();
	}

	private async startPreparedPlayback(): Promise<void> {
		const preparation = this.playbackPreparation;
		if (!preparation || preparation.startAt === undefined || preparation.startAt === null) {
			return;
		}
		if (!this.playbackStartTimerDue && Date.now() + 50 < preparation.startAt) {
			return;
		}
		const startAt = preparation.startAt;
		counterPlaybackStart.inc({
			result: preparation.fallback ?? "all-ready",
			service: preparation.video.service,
		});
		this.clearPlaybackStartTimer();
		this.playbackPreparation = null;
		this.resumeOnNextJoin = false;
		// The visitor asked for this item explicitly (playNow, or a prepared dequeue), so
		// the storage-restored "hand it over paused" marker must not survive into the next
		// dequeue and freeze the clock there. Only play() used to clear it, which the
		// prepared-start path never reaches.
		this.restoredFromStorage = false;
		this.playbackPosition = preparation.position;
		this.isPlaying = true;
		// A prepared start is still a fresh play for the buffer gate: without this, a
		// readiness round longer than the start grace lets the first buffering report pause
		// the video again immediately.
		this.lastPlayAt = Date.now();
		this._playbackStart = dayjs(startAt);
		this.markDirty("playbackPreparation");
		this.markDirty("isPlaying");
		this.markDirty("playbackPosition");
	}

	private dropPlaybackParticipant(clientId: ClientId): void {
		const preparation = this.playbackPreparation;
		if (!preparation) {
			return;
		}
		const eligible = preparation.eligible ?? [preparation.clientId];
		if (!eligible.includes(clientId)) {
			return;
		}
		preparation.eligible = eligible.filter(id => id !== clientId);
		preparation.ready = (preparation.ready ?? []).filter(
			report => report.clientId !== clientId,
		);
		if (preparation.eligible.length === 0) {
			// Keep the round visible so the room can show an explicit start button and
			// eventually force playback; cancelling here would leave a paused room with no
			// explanation and no exit.
			preparation.fallback = "none";
			this.markDirty("playbackPreparation");
			return;
		}
		preparation.clientId = preparation.eligible[0];
		this.markDirty("playbackPreparation");
		if (this.allEligibleReady(preparation)) {
			this.schedulePlaybackStart(null);
		}
	}

	private refreshPlaybackPreparation(): void {
		const preparation = this.playbackPreparation;
		if (!preparation) {
			return;
		}
		const eligible = this.playbackEligibleIds(preparation);
		const previous = preparation.eligible ?? [preparation.clientId];
		const changed =
			eligible.length !== previous.length ||
			eligible.some((id, index) => id !== previous[index]);
		if (!changed) {
			return;
		}
		preparation.eligible = eligible;
		preparation.ready = (preparation.ready ?? []).filter(report =>
			eligible.includes(report.clientId),
		);
		if (eligible.length === 0) {
			// No eligible viewer and nobody in the room can even start playback: there is
			// nothing the button could do. If a permitted viewer is still present but was
			// removed after a failure, keep the round so the button can start the room.
			if (this.eligiblePreparers().length === 0) {
				this.cancelPlaybackPreparation();
				return;
			}
			preparation.fallback = "none";
			this.markDirty("playbackPreparation");
			return;
		}
		preparation.clientId = eligible[0];
		this.markDirty("playbackPreparation");
	}

	/**
	 * Whether a new source can wait for the first frame: only sources with a real player can be
	 * positioned and confirmed, and someone present has to be able to prime it.
	 */
	private canHoldPlaybackForPreparation(): boolean {
		return this.canPreparePlayback() && this.eligiblePreparers().length > 0;
	}

	/**
	 * A new source must not run its clock while everyone is still loading it — the room would
	 * resume seconds into the video and every viewer would seek past the opening. Hold the
	 * clock at the source's start position and let the priming handshake start it.
	 */
	private holdPlaybackForPreparation(): void {
		this.endTemporaryPlaybackSpeed();
		this._playbackStart = null;
		this.isPlaying = false;
		this.resumeOnNextJoin = true;
		// Checkpoints both the paused clock and the Redis-only resume intent.
		this.markDirty("isPlaying");
		this.prepareEmptyRoomPlayback();
	}

	/** Marks a room rebuilt from storage: no playback intent survives outside Redis. */
	public restoreFromStorage(): void {
		this.restoredFromStorage = true;
	}

	/**
	 * Keeps the room where its snapshot left it. The snapshot's anchor is the save time, so a
	 * room restored minutes later would otherwise count the process downtime as watching.
	 */
	public reanchorRestoredPlayback(): void {
		if (this.isPlaying) {
			this._playbackStart = dayjs();
		}
	}

	private canPreparePlayback(): boolean {
		const source = this.currentSource;
		if (!source || source.isLive) {
			return false;
		}
		return (
			["direct", "googledrive", "hls", "reddit", "tubi", "pluto", "dash"].includes(
				source.service,
			) ||
			(source.service === "odysee" && !!source.mime?.match(NATIVE_ODYSEE_MIME_REGEX))
		);
	}

	/** Also protect older Redis snapshots, or a play request sent while the room was empty. */
	public holdEmptyPlaybackForJoin(skipForReconnect = false): void {
		if (
			this.realusers.length > 0 ||
			skipForReconnect ||
			(!this.isPlaying && !this.bufferingGateHeld) ||
			!this.canPreparePlayback()
		) {
			return;
		}
		this.bufferGate = null;
		this.pausePlaybackClock();
		this.resumeOnNextJoin = true;
		this.markDirty("isPlaying");
	}

	/** Hold the saved position until the eligible viewers have rendered playback. */
	private prepareEmptyRoomPlayback(): void {
		if (
			!this.resumeOnNextJoin ||
			this.isPlaying ||
			this.playbackPreparation ||
			!this.canPreparePlayback() ||
			!this.currentSource ||
			!Number.isFinite(this.playbackPosition) ||
			this.playbackPosition < 0
		) {
			return;
		}
		const eligible = this.eligiblePreparers().map(user => user.id);
		if (eligible.length === 0) {
			return;
		}
		// A fresh round starts clean; an old start timer must not carry its due flag into it.
		this.clearPlaybackStartTimer();
		const now = Date.now();
		this.playbackPreparation = {
			id: randomUUID(),
			clientId: eligible[0],
			video: { service: this.currentSource.service, id: this.currentSource.id },
			position: this.playbackPosition,
			eligible,
			ready: [],
			deadlineAt: now + PLAYBACK_READY_WAIT_MS,
			hardDeadlineAt: now + PLAYBACK_HARD_FALLBACK_MS,
			startAt: null,
			fallback: null,
		};
		this._playbackStart = null;
		this.markDirty("playbackPreparation");
	}

	private async finishPlaybackPreparation(
		clientId: ClientId,
		status: PlayerStatus | undefined,
		prepared: PlaybackPrepared | undefined,
	): Promise<void> {
		const preparation = this.playbackPreparation;
		if (
			!preparation ||
			!prepared ||
			typeof prepared.id !== "string" ||
			prepared.id !== preparation.id ||
			!this.playbackEligibleIds(preparation).includes(clientId) ||
			this.currentSource?.service !== preparation.video.service ||
			this.currentSource?.id !== preparation.video.id ||
			this.playbackPosition !== preparation.position ||
			this.isPlaying
		) {
			return;
		}
		if (prepared.failed || prepared.visible === false) {
			this.dropPlaybackParticipant(clientId);
			return;
		}
		this.notePreparedDuration(preparation, prepared);
		if (
			status !== PlayerStatus.ready ||
			prepared.firstFrame === false ||
			!Number.isFinite(prepared.position) ||
			prepared.position < 0 ||
			Math.abs(prepared.position - preparation.position) > 1 ||
			!this.readyBufferIsEnough(preparation, prepared)
		) {
			return;
		}
		preparation.ready = (preparation.ready ?? []).filter(
			report => report.clientId !== clientId,
		);
		preparation.ready.push({
			clientId,
			firstFrame: true,
			bufferAhead: prepared.bufferAhead ?? null,
			at: Date.now(),
		});
		this.markDirty("playbackPreparation");
		if (this.allEligibleReady(preparation)) {
			this.schedulePlaybackStart(null);
		}
	}

	/**
	 * Play or pause the video, depending on the desired state. Handles PlaybackRequest.
	 */
	public async playback(request: PlaybackRequest, context: RoomRequestContext): Promise<void> {
		if (request.state) {
			await this.play();
		} else {
			await this.pause();
		}
		await this.publishRoomEvent(request, context);
	}

	public async skip(request: SkipRequest, context: RoomRequestContext): Promise<void> {
		if (!this.currentSource) {
			return;
		}

		let shouldSkip = false;
		if (this.enableVoteSkip) {
			if (context.clientId) {
				if (this.votesToSkip.has(context.clientId)) {
					this.log.debug(`removing vote to skip from ${context.clientId}`);
					this.votesToSkip.delete(context.clientId);
				} else {
					this.log.debug(`adding vote to skip from ${context.clientId}`);
					this.votesToSkip.add(context.clientId);
				}
				this.markDirty("votesToSkip");
			}

			const eligibleUsers = countEligibleVoters(
				this.realusers.map(u => this.getUserInfo(u.id)),
				this.grants,
			);
			if (this.votesToSkip.size >= voteSkipThreshold(eligibleUsers)) {
				this.log.debug("vote threshold met, skipping video");
				shouldSkip = true;
			}
		} else {
			shouldSkip = true;
		}

		if (shouldSkip) {
			const current = this.currentSource;
			const prevPosition = this.realPlaybackPosition;
			counterMediaSkipped.labels({ service: this.currentSource.service }).inc();
			// Awaiting matters: dequeueNext publishes the queue change, and a floating
			// call used to race the event order and swallow its rejections.
			await this.dequeueNext();
			await this.publishRoomEvent(request, context, { video: current, prevPosition });
			this.videoSegments = [];
		}
	}

	/**
	 * Seek to the specified position in the video. This does the bare minimum to maintain state and record metrics.
	 */
	private seekRaw(value: number): void {
		this.cancelPlaybackPreparation();
		counterSecondsWatched
			.labels({ service: this.currentSource?.service })
			.inc(this.calcDurationFromPlaybackStart());
		this.playbackPosition = value;
		this._playbackStart = dayjs();
		this.seekId++;
		this.markDirty("seekId");
	}

	/**
	 * Seek to the specified position in the video.
	 */
	public async seek(request: SeekRequest, context: RoomRequestContext): Promise<void> {
		if (request.value === undefined || request.value === null) {
			this.log.error("seek value was undefined or null");
			return;
		}
		if (
			typeof request.value !== "number" ||
			!Number.isFinite(request.value) ||
			request.value < 0 ||
			request.value > MAX_SEEK_SECONDS
		) {
			throw new BadApiArgumentException(
				"value",
				`Expected a finite seek position between 0 and ${MAX_SEEK_SECONDS}`,
			);
		}
		const prev = this.realPlaybackPosition;
		this.seekRaw(request.value);
		await this.publishRoomEvent(request, context, { prevPosition: prev });

		const segment = this.getSegmentForTime(this.playbackPosition);
		if (segment !== undefined) {
			this.dontSkipSegmentsUntil = segment.endTime;
		} else {
			this.dontSkipSegmentsUntil = null;
		}
	}

	/**
	 * Reject subtitle URLs that the viewers' browsers should not be told to load: the
	 * extension picks the renderer, and the public-URL check keeps a queue item from
	 * pointing every viewer at their own network.
	 */
	private async assertUsableSubtitleUrl(subtitleUrl: string): Promise<void> {
		if (getSubtitleFormatFromUrl(subtitleUrl) === null) {
			throw new UnsupportedSubtitleType();
		}
		if (!isPublicSubtitleUrl(subtitleUrl)) {
			throw new UnsupportedSubtitleUrl();
		}
		// The syntactic check cannot see a public-looking name that resolves to loopback or
		// a LAN address (nip.io and friends). Resolve it here, before every viewer's browser
		// is told to load it. The raw DNS error is not exposed to the room.
		try {
			await assertPublicMediaUrl(subtitleUrl);
		} catch {
			throw new UnsupportedSubtitleUrl();
		}
	}

	private assertUsableVideoId(video: Partial<VideoId> | null | undefined): void {
		if (
			!video ||
			typeof video.service !== "string" ||
			typeof video.id !== "string" ||
			video.id.length === 0 ||
			video.id.length > MAX_VIDEO_ID_LENGTH
		) {
			throw new BadApiArgumentException("video", "Invalid video id");
		}
	}

	/**
	 * Resolve a batch without losing the request order. Metadata-bearing items skip the
	 * adapter entirely; everyone else still goes through the same admission path as before.
	 */
	private async resolveAddedVideos(videos: VideoAdd[]): Promise<Video[]> {
		const supplied = videos.map(video => videoFromClientMetadata(video));
		if (supplied.every(video => video === undefined)) {
			// Strip arbitrary client-supplied fields before bulk extraction so WS/REST
			// callers cannot inject unvalidated metadata into non-cache-safe services.
			const sanitized = videos.map(video => ({
				service: video.service,
				id: video.id,
				...(typeof video.subtitleUrl === "string"
					? { subtitleUrl: video.subtitleUrl }
					: {}),
			}));
			return InfoExtract.getManyVideoInfo(sanitized);
		}
		return Promise.all(
			videos.map(async (request, index) => {
				const video =
					supplied[index] ??
					(await InfoExtract.getVideoInfo(request.service, request.id));
				if (supplied[index] && request.subtitleUrl) {
					video.subtitleUrl = request.subtitleUrl;
				}
				return video;
			}),
		);
	}

	/**
	 * Add the video to the queue. Should only be called after permissions have been checked.
	 * @param request
	 */
	public async addToQueue(request: AddRequest, context: RoomRequestContext): Promise<void> {
		if (
			request.url !== undefined &&
			(typeof request.url !== "string" || request.url.length > MAX_VIDEO_ID_LENGTH)
		) {
			throw new BadApiArgumentException("url", "Invalid video URL");
		}
		if (request.video) {
			this.assertUsableVideoId(request.video);
		}
		if (request.videos !== undefined) {
			if (!Array.isArray(request.videos)) {
				throw new BadApiArgumentException("videos", "Expected an array");
			}
			for (const video of request.videos) {
				this.assertUsableVideoId(video);
			}
		}
		const requestedItems = Array.isArray(request.videos)
			? request.videos.length
			: request.video || request.url
				? 1
				: 0;
		if (requestedItems > 0 && this.queue.length + requestedItems > MAX_QUEUE_ITEMS) {
			throw new BadApiArgumentException(
				"queue",
				`The queue cannot hold more than ${MAX_QUEUE_ITEMS} items`,
			);
		}

		if (request.url) {
			const adapter = InfoExtract.getServiceAdapterForURL(request.url);
			request.video = {} as VideoId;
			request.video.service = adapter.serviceId;
			request.video.id = adapter.getVideoId(request.url);
			this.assertUsableVideoId(request.video);
		}

		if (request.video) {
			if (this.isVideoInQueue(request.video)) {
				throw new VideoAlreadyQueuedException();
			}

			// A browser that can reach the source itself (a LAN Emby server, a signed URL)
			// supplies the metadata; never make the server fetch a source it cannot reach.
			const suppliedVideo = videoFromClientMetadata(request.video);
			const video: Video =
				suppliedVideo ??
				(await InfoExtract.getVideoInfo(request.video.service, request.video.id));
			if (video === undefined) {
				this.log.error("video was undefined, which is bad");
				throw new Error("video was undefined");
			}
			if (request.video.subtitleUrl) {
				await this.assertUsableSubtitleUrl(request.video.subtitleUrl);
				video.subtitleUrl = request.video.subtitleUrl;
			}
			// Re-check after async resolution to prevent concurrent duplicate inserts.
			if (this.isVideoInQueue(video)) {
				throw new VideoAlreadyQueuedException();
			}
			await this.queue.enqueue(video);
			// Do not log the id: client-supplied playback URLs may contain access tokens.
			this.log.info(`Video added: ${video.service} (${video.id.length} chars)`);
			this.prevQueue = null;
			await this.publishRoomEvent(request, context, { video });
			counterMediaQueued.labels({ service: video.service }).inc();
		} else if (request.videos) {
			const videos = await this.resolveAddedVideos(request.videos);
			const seen = new Set<string>();
			for (let i = 0; i < videos.length; i++) {
				const video = videos[i];
				if (video === undefined) {
					this.log.error("video was undefined, which is bad");
					throw new Error("video was undefined");
				}
				// Batch adds keep the request's extras on non-cache-safe services; validate
				// them here too so the REST schema is not the only gate.
				if (video.subtitleUrl) {
					await this.assertUsableSubtitleUrl(video.subtitleUrl);
				}
				const key = `${video.service}:${video.id}`;
				if (seen.has(key) || this.isVideoInQueue(video)) {
					videos.splice(i--, 1);
				} else {
					seen.add(key);
				}
			}
			// Final duplicate check right before enqueue after all subtitle awaits settle.
			const uniqueVideos = videos.filter(video => !this.isVideoInQueue(video));
			if (uniqueVideos.length === 0) {
				throw new VideoAlreadyQueuedException();
			}

			await this.queue.enqueue(...uniqueVideos);
			this.log.info(`added ${uniqueVideos.length} videos`);
			await this.publishRoomEvent(request, context, { videos: uniqueVideos });
			for (const vid of uniqueVideos) {
				counterMediaQueued.labels({ service: vid.service }).inc();
			}
		} else {
			this.log.error("Invalid parameters for AddRequest");
			return;
		}
	}

	public async updateQueueItem(
		request: UpdateQueueItemRequest,
		context: RoomRequestContext,
	): Promise<void> {
		// The WS envelope is passthrough, so this is the only gate between a client and
		// Object.assign on a queue item. Never spread the patch: build the allowed fields.
		const update: Partial<QueueItemExtras> = {};
		if (Object.hasOwn(request.update, "subtitleUrl")) {
			const subtitleUrl = (request.update as { subtitleUrl?: string | null }).subtitleUrl;
			if (typeof subtitleUrl === "string" && subtitleUrl !== "") {
				await this.assertUsableSubtitleUrl(subtitleUrl);
				update.subtitleUrl = subtitleUrl;
			} else {
				// null (or an empty string from an older client) is an explicit clear;
				// assigning undefined removes the track, while an omitted field is a no-op.
				update.subtitleUrl = undefined;
			}
		}
		const target = await this.queue.update(request.video, update, () => this.currentSource);
		if (target === this.currentSource) {
			// Extras do not select a new source: keep the clock and preparation generation.
			this.markDirty("currentSource");
		}
		// Same reason as addToQueue: the id may be a token-bearing playback URL.
		this.log.info(
			`Queue item updated: ${request.video.service} (${request.video.id.length} chars)`,
		);
		await this.publishRoomEvent(request, context);
	}

	public async removeFromQueue(
		request: RemoveRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (!this.queue.contains(request.video)) {
			throw new VideoNotFoundException();
		}
		// remove the item from the queue
		const [matchIdx, removed] = await this.queue.evict(request.video);
		this.log.info(`Video removed: ${removed.service} (${removed.id.length} chars)`);
		this.votes.delete(request.video.service + request.video.id);
		this.markDirty("voteCounts");
		await this.publishRoomEvent(request, context, { video: removed, queueIdx: matchIdx });
	}

	public async reorderQueue(request: OrderRequest, context: RoomRequestContext): Promise<void> {
		if (
			!Number.isInteger(request.fromIdx) ||
			!Number.isInteger(request.toIdx) ||
			request.fromIdx < 0 ||
			request.toIdx < 0
		) {
			throw new BadApiArgumentException(
				"indices",
				"Expected non-negative integer queue positions",
			);
		}
		await this.queue.move(request.fromIdx, request.toIdx);
	}

	public async joinRoom(request: JoinRequest, context: RoomRequestContext): Promise<void> {
		if (!context.auth?.token) {
			this.log.error("Received a join request without an auth token");
			throw new Error("No auth token");
		}
		this.holdEmptyPlaybackForJoin(request.reconnect === true);
		const user = new RoomUser(request.info.id, context.auth?.token);
		await user.updateInfo(request.info);
		this.realusers.push(user);
		if (
			request.reconnect === true &&
			this.resumeOnNextJoin &&
			this.realusers.length === 1 &&
			this.grants.granted(context.role, "playback.play-pause") &&
			this.canPreparePlayback()
		) {
			// The room saved its resume intent for this returning viewer; resuming immediately
			// beats forcing them through the priming handshake again (which can stall entirely
			// in a throttled background tab). Clients self-align to the authoritative position.
			this.resumeOnNextJoin = false;
			this.markDirty("isPlaying");
			await this.play();
			this.markDirty("playbackPosition");
		} else {
			this.prepareEmptyRoomPlayback();
		}
		this.log.info(`${user.username} joined the room`);
		// A refresh or a short network drop reconnects with the same session token. That
		// is a resume, not a new arrival: nobody needs to be told that the viewer left
		// and came back.
		const resumed = this.noteJoin(context.auth?.token, user.id);
		if (!resumed) {
			await this.publishRoomEvent(request, context);
		}
		// The joining client receives the authoritative position directly from the client
		// manager after this request; publishing it here would seek every other viewer.
		await this.syncUser(this.getUserInfo(user.id));
	}

	/**
	 * Remember a session that just joined and cancel a leave event that is still
	 * waiting for it. Returns true when the join continues an earlier session.
	 */
	private noteJoin(token?: AuthToken, clientId?: ClientId): boolean {
		if (!token) {
			return false;
		}
		const pending = this.pendingLeaveEvents.get(token);
		if (pending) {
			// The viewer left a moment ago and is already back: that was a refresh or a
			// network blip, not a departure.
			clearTimeout(pending);
			this.pendingLeaveEvents.delete(token);
			return true;
		}
		// Another tab of the same browser is already in the room; the session did not
		// arrive, so there is nothing to announce.
		return this.sessionInRoom(token, clientId);
	}

	/** Whether a session (browser tab or login) still has a connection in this room. */
	private sessionInRoom(token: AuthToken, except?: ClientId): boolean {
		return this.realusers.some(user => user.token === token && user.id !== except);
	}

	/**
	 * Publish the leave event, unless the viewer is about to come back.
	 */
	private async publishLeaveEvent(
		request: LeaveRequest,
		context: RoomRequestContext,
		user: RoomUserInfo,
		token?: AuthToken,
	): Promise<void> {
		if (!token) {
			await this.publishRoomEvent(request, context, { user });
			return;
		}
		if (this.sessionInRoom(token, context.clientId)) {
			// The session is still here (a refresh or a second tab): nobody left.
			return;
		}
		const timer = setTimeout(() => {
			this.pendingLeaveEvents.delete(token);
			if (this.sessionInRoom(token)) {
				// They came back while the event was waiting.
				return;
			}
			void this.publishRoomEvent(request, context, { user }, user);
		}, LEAVE_EVENT_GRACE_MS);
		timer.unref?.();
		this.pendingLeaveEvents.set(token, timer);
	}

	public async leaveRoom(request: LeaveRequest, context: RoomRequestContext): Promise<void> {
		if (context.clientId === undefined) {
			throw new Error("context.clientId was undefined");
		}
		if (this.temporarySpeed?.clientId === context.clientId) {
			this.endTemporaryPlaybackSpeed();
		}
		const removed = this.getUserInfo(context.clientId);
		// The event waits a moment: a viewer who refreshes the page or whose network
		// blips comes straight back, and nobody needs to be told that they left.
		await this.publishLeaveEvent(
			request,
			context,
			removed,
			this.getUser(context.clientId)?.token,
		);

		if (this.enableVoteSkip) {
			this.votesToSkip.delete(context.clientId);
			this.markDirty("votesToSkip");
		}

		if (this.queueMode === QueueMode.Vote) {
			this.log.debug(`removing votes for leaving client ${context.clientId}`);
			this.votes.forEach(value => {
				if (value.delete(removed.id)) {
					this.markDirty("voteCounts");
				}
			});
		}
		for (let i = 0; i < this.realusers.length; i++) {
			if (this.realusers[i].id === context.clientId) {
				this.realusers.splice(i--, 1);
				// sending the user update to remove the user is handled by clientmanager
				break;
			}
		}
		if (this.realusers.length === 0) {
			const shouldResume =
				this.isPlaying ||
				this.bufferingGateHeld ||
				this.playbackPreparation !== null ||
				this.resumeOnNextJoin;
			await this.releaseBufferGate();
			this.pausePlaybackClock();
			this.cancelPlaybackPreparation();
			this.resumeOnNextJoin = shouldResume && this.canPreparePlayback();
			this.markDirty("isPlaying");
			this._keepAlivePing = dayjs();
			await this.sync();
			await this.saveStateToRedisDebounced.flush();
		} else if (this.playbackPreparation) {
			const eligible = this.playbackPreparation.eligible ?? [
				this.playbackPreparation.clientId,
			];
			if (eligible.includes(context.clientId)) {
				// Rebuild the round so a stale acknowledgement cannot be attributed to the
				// replacement viewer. The remaining viewers get a fresh deadline.
				this.cancelPlaybackPreparation();
				this.resumeOnNextJoin = true;
				this.markDirty("isPlaying");
				this.prepareEmptyRoomPlayback();
			}
		}
		await this.evaluateBufferGate();
	}

	/**
	 * A Direct/HLS/DASH source whose probe failed has no length, so the room cannot see the
	 * end and the next queue item never starts. The native player knows the duration by the
	 * time it reports a first frame; accept it only for the source this round is preparing,
	 * and only while the source still has no usable length. The object is mutated in place:
	 * assigning `currentSource` would cancel the round that is reporting it.
	 */
	private notePreparedDuration(
		preparation: PlaybackPreparation,
		prepared: PlaybackPrepared,
	): void {
		const duration = prepared.durationSeconds;
		if (duration === undefined || !Number.isFinite(duration) || duration <= 0) {
			return;
		}
		const source = this.currentSource;
		if (
			!source ||
			source.isLive ||
			source.service !== preparation.video.service ||
			source.id !== preparation.video.id
		) {
			return;
		}
		const current = source.length;
		if (typeof current === "number" && Number.isFinite(current) && current > 0) {
			return;
		}
		source.length = duration;
		this.markDirty("currentSource");
	}

	public async updateUser(request: UpdateUser, context: RoomRequestContext): Promise<void> {
		this.log.debug(`User was updated: ${request.info.id} ${JSON.stringify(request.info)}`);
		for (let i = 0; i < this.realusers.length; i++) {
			const member = this.realusers[i];
			if (member.id !== request.info.id) {
				continue;
			}
			// A status/diagnostics heartbeat arrives every few seconds per viewer, but only the
			// fields in RoomUserInfo are visible to others. Broadcasting the full room user on
			// every heartbeat turned into n²/5 messages per second in an n-viewer room.
			const before = _.cloneDeep(this.getUserInfo(member.id));
			await member.updateInfo(request.info);
			// A viewer who recovered re-arms the gate for them.
			if (request.info.status && request.info.status !== PlayerStatus.buffering) {
				this.bufferGateExhausted.delete(request.info.id);
			}
			const after = this.getUserInfo(member.id);
			if (!_.isEqual(before, after)) {
				await this.syncUser(after);
			}
			await this.finishPlaybackPreparation(
				request.info.id,
				request.info.status,
				request.playbackPrepared,
			);
			break;
		}
		await this.evaluateBufferGate();
	}

	public async chat(request: ChatRequest, context: RoomRequestContext): Promise<void> {
		if (context.clientId === undefined) {
			throw new Error("context.clientId was undefined");
		}
		if (typeof request.text !== "string") {
			throw new BadApiArgumentException("text", "Expected a string");
		}
		if (request.text.length > MAX_CHAT_MESSAGE_LENGTH) {
			throw new BadApiArgumentException(
				"text",
				`Expected at most ${MAX_CHAT_MESSAGE_LENGTH} characters`,
			);
		}
		const user = this.getUserInfo(context.clientId);
		await this.publish({
			action: "chat",
			from: user,
			text: request.text,
		});
	}

	/** The full note list: sent on join and after every change instead of riding in `sync`. */
	public buildNotesMessage(notes: RoomNote[]): ServerMessageNotes {
		return {
			action: "notes",
			notes,
			maxNotes: MAX_NOTES_PER_ROOM,
			maxLength: MAX_NOTE_LENGTH,
		};
	}

	public async publishNotes(): Promise<void> {
		const notes = await storage.listNotes(this.name);
		await this.publish(this.buildNotesMessage(notes));
	}

	public async addNote(request: AddNoteRequest, context: RoomRequestContext): Promise<void> {
		if (this.isTemporary) {
			throw new FeatureDisabledException("notes are only available in permanent rooms");
		}
		if (context.clientId === undefined) {
			throw new Error("context.clientId was undefined");
		}
		const text = typeof request.text === "string" ? request.text.trim() : "";
		if (text.length === 0) {
			return;
		}
		if (text.length > MAX_NOTE_LENGTH) {
			throw new NoteTooLongException(MAX_NOTE_LENGTH);
		}
		if ((await storage.countNotes(this.name)) >= MAX_NOTES_PER_ROOM) {
			throw new TooManyNotesException(MAX_NOTES_PER_ROOM);
		}
		const user = this.getUserInfo(context.clientId);
		await storage.addNote(this.name, user.name, context.clientId, text);
		await this.publishNotes();
	}

	public async deleteNote(
		request: DeleteNoteRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (this.isTemporary) {
			throw new FeatureDisabledException("notes are only available in permanent rooms");
		}
		if (!Number.isInteger(request.noteId)) {
			throw new BadApiArgumentException("noteId", "Expected an integer note id");
		}
		if (!(await storage.deleteNote(this.name, request.noteId))) {
			throw new NoteNotFoundException();
		}
		await this.publishNotes();
	}

	public async undo(request: UndoRequest, context: RoomRequestContext): Promise<void> {
		const validation = undoEventSchema.safeParse(request.event);
		if (!validation.success) {
			throw new BadApiArgumentException("event", "Invalid undo event");
		}
		// An undo echo is matched against the events this room actually published, and the
		// recorded copy is what gets applied. A forged event — an arbitrary video, or extra
		// fields the room never sent — has nothing to match and is rejected instead of
		// being written into the room state.
		const event = this.findRecentEvent(request.event);
		if (!event) {
			throw new UndoEventUnavailable();
		}
		switch (event.request.type) {
			case RoomRequestType.SeekRequest:
				if (event.additional.prevPosition !== undefined) {
					await this.processRequest(
						{
							type: event.request.type,
							value: event.additional.prevPosition,
						},
						context,
					);
				}
				break;
			case RoomRequestType.SkipRequest:
				// Undo events arrive from the client. Check every operation they can cause.
				this.grants.check(context.role, "playback.skip");
				this.grants.check(context.role, "playback.seek");
				this.grants.check(context.role, "manage-queue.add");
				this.grants.check(context.role, "manage-queue.play-now");
				if (this.currentSource && !this.queue.contains(this.currentSource)) {
					await this.queue.pushTop(this.currentSource);
				}
				if (event.additional.video && event.additional.prevPosition !== undefined) {
					this.currentSource = event.additional.video;
					this.playbackPosition = event.additional.prevPosition;
					// Reset the anchor: keeping the old anchor made the restored position
					// keep drifting forward by everything that elapsed since the skip.
					this._playbackStart = dayjs();
				}
				break;
			case RoomRequestType.AddRequest: {
				this.grants.check(context.role, "manage-queue.remove");
				const added =
					event.additional.videos ?? (event.request.video ? [event.request.video] : []);
				const queuedToRemove = added.filter(video => this.queue.contains(video));
				const matchesCurrent =
					this.currentSource !== null &&
					added.some(
						video =>
							video.service === this.currentSource?.service &&
							video.id === this.currentSource?.id,
					);
				if (queuedToRemove.length > 0) {
					for (const video of queuedToRemove) {
						const removeReq: RemoveRequest = {
							type: RoomRequestType.RemoveRequest,
							video,
						};
						await this.processRequest(removeReq, context);
					}
				}
				if (matchesCurrent) {
					this.grants.check(context.role, "playback.skip");
					this.currentSource = null;
				}
				break;
			}
			case RoomRequestType.RemoveRequest:
				this.grants.check(context.role, "manage-queue.add");
				this.grants.check(context.role, "manage-queue.order");
				if (event.additional.video && event.additional.queueIdx !== undefined) {
					await this.queue.insert(event.additional.video, event.additional.queueIdx);
				}
				break;
			default:
				this.log.error(`Event ${event.request.type} is not undoable, ignoring`);
				break;
		}
		// One undo per published event: a replay of the same echo must not apply twice.
		const appliedIndex = this.recentEvents.indexOf(event);
		if (appliedIndex >= 0) {
			this.recentEvents.splice(appliedIndex, 1);
		}
	}

	/**
	 * Match a client-echoed undo event against the recent events this room published.
	 * Only the fields undo applies are compared; an echo that adds or alters fields
	 * misses every candidate rather than slipping through, because the recorded copy
	 * (not the echo) is what a matching undo applies.
	 */
	private findRecentEvent(echo: ServerMessageEvent): ServerMessageEvent | undefined {
		const fields = (event: ServerMessageEvent) => ({
			type: event.request.type,
			additional: _.pick(event.additional, ["video", "videos", "prevPosition", "queueIdx"]),
			video: (event.request as { video?: unknown }).video,
		});
		const wanted = fields(echo);
		return this.recentEvents.find(candidate => _.isEqual(fields(candidate), wanted));
	}

	public async vote(request: VoteRequest, context: RoomRequestContext): Promise<void> {
		if (!context.clientId) {
			throw new OttException("Can't vote if not connected to room.");
		}
		if (!this.queue.contains(request.video)) {
			// Accepting votes for arbitrary service/id pairs would grow the vote map forever.
			throw new VideoNotFoundException();
		}
		const key = request.video.service + request.video.id;
		if (this.votes.has(key)) {
			const votes = this.votes.get(key)!;
			if (request.add) {
				votes.add(context.clientId);
			} else {
				votes.delete(context.clientId);
			}
		} else {
			if (request.add) {
				this.votes.set(key, new Set([context.clientId]));
			}
			// TODO: throw exceptions for invalid votes instead of ignoring them
			// else {
			// 	throw new VoteNotFoundException();
			// }
		}
		this.queueOrderDirty = true;
		this.markDirty("voteCounts");
	}

	public async promoteUser(request: PromoteRequest, context: RoomRequestContext): Promise<void> {
		if (
			!Number.isInteger(request.role) ||
			request.role < Role.RegisteredUser ||
			request.role > Role.Administrator
		) {
			throw new BadApiArgumentException(
				"role",
				"Expected an assignable registered-user role",
			);
		}
		const targetUser = this.getUser(request.targetClientId);
		if (!targetUser) {
			throw new OttException("Client not found.");
		}
		this.log.info(
			`${context.username} is attempting to promote ${targetUser.username} to role ${request.role}`,
		);

		let perm: string | undefined;
		switch (request.role) {
			case Role.Administrator:
				perm = "manage-users.promote-admin";
				break;
			case Role.Moderator:
				perm = "manage-users.promote-moderator";
				break;
			case Role.TrustedUser:
				perm = "manage-users.promote-trusted-user";
				break;
			default:
				break;
		}
		if (perm) {
			this.grants.check(context.role, perm);
		}
		const targetCurrentRole = this.getRole(targetUser);
		if (request.role < targetCurrentRole) {
			let demotePerm;
			switch (targetCurrentRole) {
				case Role.Administrator:
					demotePerm = "manage-users.demote-admin";
					break;
				case Role.Moderator:
					demotePerm = "manage-users.demote-moderator";
					break;
				case Role.TrustedUser:
					demotePerm = "manage-users.demote-trusted-user";
					break;
				default:
					this.log.error(`Can't demote ${permissions.ROLE_NAMES[targetCurrentRole]}`);
					throw new ImpossiblePromotionException();
			}
			this.grants.check(context.role, demotePerm);
		}

		if (targetCurrentRole === Role.UnregisteredUser || targetCurrentRole === Role.Owner) {
			throw new ImpossiblePromotionException();
		}
		if (request.role === targetCurrentRole) {
			// A no-op role assignment has no permission branch above; reject it so guests
			// cannot trigger DB writes or user-update broadcasts.
			throw new ImpossiblePromotionException();
		}
		if (targetUser.user_id !== undefined) {
			for (let i = Role.Administrator; i >= Role.TrustedUser; i--) {
				const set = this.userRoles.get(i);
				if (set) {
					if (set.has(targetUser.user_id)) {
						set.delete(targetUser.user_id);
					}
					this.userRoles[i] = Array.from(set);
				}
			}
			if (request.role >= Role.TrustedUser) {
				this.userRoles.get(request.role)?.add(targetUser.user_id);
			}
			this.markDirty("userRoles");
		}
		await this.syncUser(this.getUserInfo(targetUser.id));
		if (!this.isTemporary) {
			try {
				await storage.updateRoom({ name: this.name, userRoles: this.userRoles });
			} catch (err: unknown) {
				if (err instanceof Error) {
					this.log.error(`Failed to update room: ${err.message} ${err.stack}`);
				} else {
					// eslint-disable-next-line @typescript-eslint/restrict-template-expressions
					this.log.error(
						`Failed to update room, and the error thrown was not Error: ${err}`,
					);
				}
			}
		}
	}

	public async applySettings(
		request: ApplySettingsRequest,
		context: RoomRequestContext,
	): Promise<void> {
		const propsToPerms: Record<keyof Omit<RoomSettings, "grants">, string> = {
			title: "configure-room.set-title",
			description: "configure-room.set-description",
			visibility: "configure-room.set-visibility",
			queueMode: "configure-room.set-queue-mode",
			autoSkipSegmentCategories: "configure-room.other",
			restoreQueueBehavior: "configure-room.other",
			enableVoteSkip: "configure-room.other",
			bufferGateMode: "configure-room.other",
			danmakuSource: "configure-room.set-danmaku-source",
		};
		const roleToPerms: Record<Exclude<Role, Role.Owner | Role.Administrator>, string> = {
			[Role.UnregisteredUser]: "configure-room.set-permissions.for-all-unregistered-users",
			[Role.RegisteredUser]: "configure-room.set-permissions.for-all-registered-users",
			[Role.TrustedUser]: "configure-room.set-permissions.for-trusted-users",
			[Role.Moderator]: "configure-room.set-permissions.for-moderator",
		};

		// TODO: have clients only send properties that they actually intend to change.
		// For now, we'll determine what the request is trying to change here, and delete the identical fields from the request.
		for (const prop in request.settings) {
			if (Object.hasOwn(propsToPerms, prop)) {
				if (this[prop] === request.settings[prop]) {
					this.log.silly(`deleting ${prop} from request because it did not change`);
					delete request.settings[prop];
				}
			}
		}
		if (request.settings.grants) {
			for (const role of request.settings.grants.getRoles()) {
				if (Object.hasOwn(roleToPerms, role)) {
					if (request.settings.grants.getMask(role) === this.grants.getMask(role)) {
						this.log.silly(
							`deleting permissions for role ${role} from request because it did not change`,
						);
						request.settings.grants.deleteRole(role);
					}
				} else {
					this.log.silly(
						`deleting permissions for role ${role} from request because that role's permissions can't change`,
					);
					request.settings.grants.deleteRole(role);
				}
			}
			if (request.settings.grants.isEmpty) {
				this.log.silly(`deleting grants prop from request because it is empty`);
				delete request.settings.grants;
			}
		}

		// check permissions
		for (const prop in request.settings) {
			if (Object.hasOwn(propsToPerms, prop)) {
				this.grants.check(context.role, propsToPerms[prop]);
			}
		}

		if (request.settings.grants) {
			const newGrants = request.settings.grants;
			for (const role of newGrants.getRoles()) {
				if (Object.hasOwn(roleToPerms, role)) {
					this.grants.check(context.role, roleToPerms[role]);
				}
			}
		}

		let autoSkipSegmentCategoriesChanged = false;
		if (request.settings.autoSkipSegmentCategories) {
			const autoSkipSegmentCategoriesSet = new Set(
				request.settings.autoSkipSegmentCategories,
			);
			if (
				!_.isEqual(autoSkipSegmentCategoriesSet, new Set(this._autoSkipSegmentCategories))
			) {
				request.settings.autoSkipSegmentCategories = ALL_SKIP_CATEGORIES.filter(category =>
					autoSkipSegmentCategoriesSet.has(category),
				);
				autoSkipSegmentCategoriesChanged = true;
			}
		}

		// Now that we've checked permissions, it's now safe to apply the settings.
		if (request.settings.visibility === Visibility.Private && !this.passwordHash) {
			// Keep the "private" badge honest for newly configured rooms; legacy rooms
			// created before this rule keep their current access until changed.
			throw new BadApiArgumentException("visibility", "Private rooms require a password");
		}

		// apply the simple ones
		for (const prop in request.settings) {
			if (Object.hasOwn(propsToPerms, prop)) {
				this[prop] = request.settings[prop];
			}
		}

		// special handling required for permissions
		if (request.settings.grants) {
			for (const role of request.settings.grants.getRoles()) {
				if (Object.hasOwn(roleToPerms, role)) {
					this.grants.setRoleGrants(role, request.settings.grants.getMask(role));
					this.markDirty("grants");
				}
			}
		}

		// go grab segments if being enabled while a video is playing
		if (
			autoSkipSegmentCategoriesChanged &&
			this.autoSkipSegmentCategories.length > 0 &&
			this.videoSegments.length === 0 &&
			this.currentSource
		) {
			this.wantSponsorBlock = true;
		}
		await this.evaluateBufferGate();
	}

	/**
	 * Request that the room play a video immediately, pushing the current video to the queue. If the video is already in the queue, it will be removed from the queue and start playing. If the video is already playing, this will be ignored.
	 */
	public async playNow(request: PlayNowRequest, context: RoomRequestContext): Promise<void> {
		this.assertUsableVideoId(request.video);
		if (
			this.currentSource !== null &&
			this.currentSource.service === request.video.service &&
			this.currentSource.id === request.video.id
		) {
			// already playing, ignore
			return;
		}

		// First, we need to determine what permissions we need to check for this request.
		const alreadyInQueue = this.isVideoInQueue(request.video); // So we don't need to calculate this again later.
		if (alreadyInQueue) {
			this.grants.check(context.role, "manage-queue.order");
		} else {
			this.grants.check(context.role, "manage-queue.add");
			if (this.queue.length >= MAX_QUEUE_ITEMS) {
				throw new BadApiArgumentException(
					"queue",
					`The queue cannot hold more than ${MAX_QUEUE_ITEMS} items`,
				);
			}
		}
		// Validate before evicting the target from the queue: a rejected playNow must not
		// leave the room with the item removed and nothing playing.
		if (request.video.subtitleUrl) {
			await this.assertUsableSubtitleUrl(request.video.subtitleUrl);
		}
		const suppliedVideo = videoFromClientMetadata(request.video);

		let videoToPlay: Video;
		let evictedIdx = -1;
		if (alreadyInQueue) {
			const [idx, item] = await this.queue.evict(request.video);
			evictedIdx = idx;
			videoToPlay = item;
		} else {
			videoToPlay =
				suppliedVideo ??
				(await InfoExtract.getVideoInfo(request.video.service, request.video.id));
		}
		if (request.video.subtitleUrl) {
			videoToPlay.subtitleUrl = request.video.subtitleUrl;
		}
		if (this.currentSource) {
			this.currentSource.startAt = this.realPlaybackPosition;
			try {
				await this.queue.pushTop(this.currentSource);
			} catch (err) {
				if (alreadyInQueue && evictedIdx >= 0) {
					await this.queue.insert(videoToPlay, evictedIdx).catch(() => undefined);
				}
				throw err;
			}
		}
		this.currentSource = videoToPlay;
		this.markDirty("queue");
		this.playbackPosition = 0;
		this._playbackStart = dayjs();
		this.videoSegments = [];
		if (this.canHoldPlaybackForPreparation()) {
			// The replacement source is new to every player, so it waits for the first frame too.
			this.holdPlaybackForPreparation();
		} else if (!this.isPlaying) {
			// playNow implies the intent to play; an idle room must not stay paused on the new video.
			await this.play();
		}
		if (this.autoSkipSegmentCategories.length > 0) {
			this.wantSponsorBlock = true;
		}
	}

	public async shuffle(request: ShuffleRequest, context: RoomRequestContext): Promise<void> {
		this.grants.check(context.role, "manage-queue.order");
		await this.queue.shuffle();
	}

	public async setPlaybackSpeed(
		request: PlaybackSpeedRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (!Number.isFinite(request.speed) || request.speed < 0.25 || request.speed > 4) {
			throw new BadApiArgumentException(
				"speed",
				"Expected a finite playback speed from 0.25 to 4",
			);
		}
		// A later explicit change wins over a previously started long press, including 2x.
		this.endTemporaryPlaybackSpeed(false);
		this.flushPlaybackPosition();
		this.playbackSpeed = request.speed;
	}

	private renewTemporaryPlaybackSpeed(): void {
		if (this.temporarySpeedTimer) {
			clearTimeout(this.temporarySpeedTimer);
		}
		this.temporarySpeedTimer = setTimeout(
			() => this.endTemporaryPlaybackSpeed(),
			TEMPORARY_PLAYBACK_SPEED_LEASE_MS,
		);
		this.temporarySpeedTimer.unref();
	}

	private endTemporaryPlaybackSpeed(restore = true): void {
		if (this.temporarySpeedTimer) {
			clearTimeout(this.temporarySpeedTimer);
			this.temporarySpeedTimer = null;
		}
		const previous = this.temporarySpeed;
		if (!previous) {
			return;
		}
		this.temporarySpeed = null;
		if (restore) {
			this.flushPlaybackPosition();
			this.playbackSpeed = previous.previousSpeed;
		}
		this.markDirty("temporaryPlaybackSpeed");
	}

	public async setTemporaryPlaybackSpeed(
		request: TemporaryPlaybackSpeedRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (
			typeof request.gestureId !== "string" ||
			!TEMPORARY_PLAYBACK_GESTURE_ID_REGEX.test(request.gestureId) ||
			!["start", "renew", "stop"].includes(request.action)
		) {
			throw new BadApiArgumentException(
				"gesture",
				"Invalid temporary playback speed request",
			);
		}
		if (!context.clientId || !this.getUser(context.clientId)) {
			throw new ClientNotFoundInRoomException(this.name);
		}
		const ownsGesture =
			this.temporarySpeed?.clientId === context.clientId &&
			this.temporarySpeed?.gestureId === request.gestureId;
		if (request.action === "stop") {
			// The owner can release a gesture even if their speed permission was revoked.
			if (ownsGesture) {
				this.endTemporaryPlaybackSpeed();
			}
			return;
		}
		this.grants.check(context.role, "playback.speed");
		if (request.action === "renew") {
			// A delayed heartbeat must never restart a cancelled/overridden gesture.
			if (ownsGesture) {
				this.renewTemporaryPlaybackSpeed();
			}
			return;
		}
		if (
			(!this.isPlaying && !this.bufferingGateHeld) ||
			!this.currentSource ||
			!Number.isFinite(this.currentSource.length) ||
			(this.currentSource.length ?? 0) <= 0 ||
			this.currentSource.service !== request.video?.service ||
			this.currentSource.id !== request.video?.id ||
			this.temporarySpeed
		) {
			return;
		}
		await this.releaseBufferGate();
		if (!this.isPlaying) {
			return;
		}
		this.flushPlaybackPosition();
		this.temporarySpeed = {
			clientId: context.clientId,
			gestureId: request.gestureId,
			speed: TEMPORARY_PLAYBACK_SPEED,
			previousSpeed: this.playbackSpeed,
		};
		this.playbackSpeed = TEMPORARY_PLAYBACK_SPEED;
		this.markDirty("temporaryPlaybackSpeed");
		this.renewTemporaryPlaybackSpeed();
	}

	public async restoreQueue(
		request: RestoreQueueRequest,
		context: RoomRequestContext,
	): Promise<void> {
		this.grants.check(
			context.role,
			request.discard ? "manage-queue.remove" : "manage-queue.add",
		);
		if (this.prevQueue === null) {
			throw new Error("No previous queue to restore");
		}

		if (request.discard) {
			this.log.debug("Discarding previous queue");
			this.prevQueue = null;
			return;
		} else {
			if (this.queue.length + this.prevQueue.length > MAX_QUEUE_ITEMS) {
				throw new BadApiArgumentException(
					"queue",
					`The queue cannot hold more than ${MAX_QUEUE_ITEMS} items`,
				);
			}
			await this.queue.enqueue(...this.prevQueue);
			this.prevQueue = null;
		}
	}

	public async kickUser(request: KickRequest, context: RoomRequestContext): Promise<void> {
		const user = this.getUser(request.clientId);
		if (!user) {
			throw new ClientNotFoundInRoomException(this.name);
		}
		if (canKickUser(context.role, this.getRole(user))) {
			this.log.info(`${context.username} is kicking ${user.username}`);
			this.command({ type: "kick", clientId: request.clientId });
		} else {
			this.log.warn(
				`${context.username} tried to kick ${user.username} but failed the role check`,
			);
		}
	}
}

const counterSecondsWatched = new Counter({
	name: "ott_media_seconds_played",
	help: "The number of seconds that media has played. Does not account for how many users were in the room.",
	labelNames: ["service"],
});

const counterMediaQueued = new Counter({
	name: "ott_media_queued",
	help: "The number of items that have been added to queues.",
	labelNames: ["service"],
});

const counterMediaSkipped = new Counter({
	name: "ott_media_skipped",
	help: "The number of items that have been manually skipped by users.",
	labelNames: ["service"],
});

const counterMediaWatched = new Counter({
	name: "ott_media_watched",
	help: "The number of items that have been watched to completion.",
	labelNames: ["service"],
});

const counterRoomRequests = new Counter({
	name: "ott_room_requests_received",
	help: "The number of room requests that have been received",
	labelNames: ["type"],
});

const counterPlaybackStart = new Counter({
	name: "ott_playback_start_total",
	help: "Playback start rounds by how they were released.",
	labelNames: ["result", "service"],
});
