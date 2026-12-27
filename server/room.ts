import permissions, { type GrantMask, Grants } from "ott-common/permissions.js";
import { redisClient } from "./redisclient.js";
import { getLogger } from "./logger.js";
import type winston from "winston";
import { temporaryPasswordKey } from "./room-password.js";
import { RoomBufferGate } from "./room-buffer-gate.js";
import { RoomPersistenceCoordinator } from "./room-persistence.js";
import { RoomPreparationManager } from "./room-preparation.js";
import { RoomSponsorBlockTracker } from "./room-sponsorblock.js";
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
	SeekRequest,
	ServerMessage,
	ServerMessageChat,
	ServerMessageChatHistory,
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
	DeleteNoteRequest,
	RoomMoment,
	ServerMessageNotes,
	ServerMessageEvent,
	MuteUserRequest,
	TransferOwnershipRequest,
	ServerMessageOwnershipTransfer,
} from "ott-common/models/messages.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import _ from "lodash";
import InfoExtract from "./infoextractor.js";
import { videoFromClientMetadata } from "./client-media-metadata.js";
import usermanager from "./usermanager.js";
import { avatarUrlForUser } from "./avatar.js";
import { counterRoomJoined, counterScreeningCreated } from "./metrics.js";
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
	VideoId,
	VideoSourceAdd,
} from "ott-common/models/video.js";
import { mediaLabel, type MediaLabel } from "ott-common/media-label.js";
import dayjs, { type Dayjs } from "dayjs";
import { roomRequests } from "./room-requests.js";
import { replacer } from "ott-common/serialize.js";
import {
	BadApiArgumentException,
	ChatMutedException,
	ClientNotFoundInRoomException,
	FeatureDisabledException,
	NoteNotFoundException,
	NoteTooLongException,
	TooManyNotesException,
	VideoAlreadyQueuedException,
	VideoNotFoundException,
	UndoEventUnavailable,
} from "./exceptions.js";
import storage from "./storage.js";
import tokens, { type SessionInfo } from "./auth/tokens.js";
import {
	InvalidTokenException,
	OttException,
	PermissionDeniedException,
} from "ott-common/exceptions.js";
import type { Segment, Category } from "sponsorblock-api";
import { VideoQueue } from "./videoqueue.js";
import { queueCapacityError } from "./queue-limits.js";
import { Counter } from "prom-client";
import { calculateCurrentPosition } from "ott-common/timestamp.js";
import type { RestoreQueueRequest } from "ott-common/models/messages.js";
import { roomMomentSchema, undoEventSchema } from "./ws-schemas.js";
import { type Result, countEligibleVoters, err, ok, voteSkipThreshold } from "ott-common";
import type { ClientManagerCommand } from "./clientmanager.js";
import { canKickUser, canMuteUser } from "ott-common/userutils.js";
import { createHash } from "node:crypto";
import {
	assertUsableSubtitleUrl,
	assertUsableVideoId,
	prepareQueueRequest,
	resolveAddedVideos,
} from "./queue-admission.js";
import {
	assertAssignableRole,
	authorizeRoleChange,
	prepareAuthorizedSettingsUpdate,
	reassignUserRole,
	resolveRoomRole,
	SETTINGS_PROP_PERMISSIONS,
	SETTINGS_ROLE_PERMISSIONS,
} from "./room-permissions.js";
import {
	buildDirtySyncMessage,
	buildPersistentChanges,
	buildQueueSnapshot,
	buildSyncableState,
	computeBookmarkFingerprint,
	playbackCheckpointProps,
	redisProps,
	serializeRoomState,
	type RoomDirtyProp,
	type RoomProjectionSource,
	type RoomState,
	type RoomStateComputed,
	type RoomStateFromRedis,
	type RoomStatePersistable,
	type RoomStateStorable,
	type RoomStateSyncable,
} from "./room-projection.js";
import { findMatchingRecentEvent } from "./room-undo.js";
import { conf, getRoomQueueLimits } from "./ott-config.js";
import {
	ALL_SKIP_CATEGORIES,
	TEMPORARY_PLAYBACK_SPEED,
	TEMPORARY_PLAYBACK_SPEED_LEASE_MS,
	MAX_NOTES_PER_ROOM,
	MAX_NOTE_LENGTH,
	MAX_CHAT_MESSAGE_LENGTH,
	MAX_CHAT_HISTORY,
	MAX_SEEK_SECONDS,
} from "ott-common/constants.js";
import { Mutex } from "@divine/synchronization";

const TEMPORARY_PLAYBACK_GESTURE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const NOTE_SUBMISSION_ID = /^[a-f0-9]{32}$/;
/** How many recent room events stay available for undo. */
const RECENT_EVENTS_LIMIT = 20;
/**
 * How long a leave event waits before it is published. A viewer who refreshes the page
 * or whose connection drops for a moment comes back within this window, and the room
 * should not announce that they left and returned.
 */
const LEAVE_EVENT_GRACE_MS = 5000;

/** How long an ownership transfer offer stays valid before it expires. */
export const OWNERSHIP_TRANSFER_TTL_MS = 60_000;

interface PendingOwnershipTransfer {
	fromUserId: number;
	fromClientId: ClientId;
	toUserId: number;
	toClientId: ClientId;
	expiresAt: number;
	fromInfo: RoomUserInfo;
	toInfo: RoomUserInfo;
	timer: ReturnType<typeof setTimeout>;
}

interface MutedUserEntry {
	until: number;
	username: string;
	timer: ReturnType<typeof setTimeout>;
}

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
	/** When this viewer joined the room, in epoch milliseconds. */
	joinedAt: number = Date.now();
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

export type {
	RoomState,
	RoomStateComputed,
	RoomStateFromRedis,
	RoomStatePersistable,
	RoomStateStorable,
	RoomStateSyncable,
};

/** Only managed rooms deliver events. Detached snapshots never talk to the live registry. */
export interface RoomOutput {
	publish(roomName: string, message: ServerMessage): void;
	command(roomName: string, command: ClientManagerCommand): void;
}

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
	 * A viewer that refreshes the page or loses the network for a moment should not look
	 * like they left and came back: the room would show "X left" and "X joined" to
	 * everyone else. The leave event waits a moment, and a join with the same session
	 * token cancels it. The user list itself is not delayed: the viewer disappears from
	 * it right away and the event is only the notification.
	 */
	private pendingLeaveEvents = new Map<AuthToken, ReturnType<typeof setTimeout>>();
	/** Recent chat messages kept in memory for viewers who join later. Never synced or persisted. */
	private chatHistory: ServerMessageChatHistory["messages"] = [];
	private nextChatMessageSeq = 0;
	/** In-memory mutes keyed by a stable identity; they do not survive a room reload. */
	private mutedUsers = new Map<string, MutedUserEntry>();
	/** At most one ownership transfer offer may be waiting for acceptance at a time. */
	private pendingOwnershipTransfer: PendingOwnershipTransfer | null = null;
	/** Argon2 hash of the room password; null when the room has no password. Never synced. */
	passwordHash: string | null = null;
	/** SHA-256 hash of the one-time claim secret; never synced or stored in Redis. */
	claimSecretHash: string | null = null;

	public get hasPassword(): boolean {
		return !!this.passwordHash;
	}

	public setPasswordHash(hash: string | null): void {
		this.passwordHash = hash;
		this.markDirty("hasPassword");
	}
	/** Which round of default-permission additions the stored grants already know about. */
	permissionsRevision: number | undefined = undefined;
	private lastPlayAt = -Infinity;
	/**
	 * A room rebuilt from storage has no playback intent: only the Redis snapshot remembers
	 * whether it was playing, so a restored queue is a list, not an instruction to play.
	 */
	private restoredFromStorage = false;

	_currentSource: QueueItem | null = null;
	/** Maximum queue length configured for this room; also passed to the VideoQueue. */
	readonly maxQueueItems: number;
	queue: VideoQueue;
	_prevQueue: QueueItem[] | null = null;
	_isPlaying = false;
	_playbackPosition = 0;
	/** Monotonic id for explicit seeks; not persisted, but synced with the position. */
	seekId = 0;
	_playbackSpeed = 1;
	private temporarySpeed: (TemporaryPlaybackSpeed & { previousSpeed: number }) | null = null;
	private temporarySpeedTimer: ReturnType<typeof setTimeout> | null = null;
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
	// Keep note snapshots and count/insert atomic per room without blocking the playback clock.
	private readonly notesLock = new Mutex();
	private syncScheduled = false;
	private readonly persistence: RoomPersistenceCoordinator;
	readonly saveStateToRedisDebounced: RoomPersistenceCoordinator["saveStateToRedisDebounced"];
	readonly savePrevQueueToStorageDebounced: RoomPersistenceCoordinator["savePrevQueueToStorageDebounced"];
	private readonly bufferGateManager: RoomBufferGate;
	private readonly preparationManager: RoomPreparationManager;
	private readonly sponsorBlock: RoomSponsorBlockTracker;
	log: winston.Logger;
	_playbackStart: Dayjs | null = null;
	_keepAlivePing: Dayjs;
	loadEpoch: number = -1;

	constructor(
		options: Partial<RoomOptions> & { resumeOnNextJoin?: boolean },
		private readonly output?: RoomOutput,
	) {
		this.log = getLogger(`room/${options.name}`);
		const room = this;
		this.persistence = new RoomPersistenceCoordinator({
			get name() {
				return room.name;
			},
			get isTemporary() {
				return room.isTemporary;
			},
			get passwordHash() {
				return room.passwordHash;
			},
			syncLock: this.syncLock,
			log: this.log,
			serializeState: () => this.serializeState(),
			queueSnapshot: () => this.queueSnapshot(),
		});
		this.saveStateToRedisDebounced = this.persistence.saveStateToRedisDebounced;
		this.savePrevQueueToStorageDebounced = this.persistence.savePrevQueueToStorageDebounced;
		this.bufferGateManager = new RoomBufferGate({
			getUsers: () => this.realusers,
			canControlPlayback: user =>
				this.grants.granted(this.getRole(user as RoomUser), "playback.play-pause"),
			hasCurrentSource: () => this.currentSource !== null,
			isPlaying: () => this.isPlaying,
			getBufferGateMode: () => this.bufferGateMode,
			hasTemporarySpeed: () => this.temporarySpeed !== null,
			hasPlaybackPreparation: () => this.playbackPreparation !== null,
			getLastPlayAt: () => this.lastPlayAt,
			log: this.log,
			pauseForGate: () => this.pause(true),
			resumeFromGate: () => this.play(),
		});
		this.preparationManager = new RoomPreparationManager({
			getUsers: () => this.realusers,
			canControlPlayback: user =>
				this.grants.granted(this.getRole(user as RoomUser), "playback.play-pause"),
			getCurrentSource: () => this.currentSource,
			getPlaybackPosition: () => this.playbackPosition,
			isPlaying: () => this.isPlaying,
			isBufferingGateHeld: () => this.bufferingGateHeld,
			getPreparation: () => this.playbackPreparation,
			setPreparation: value => {
				this.playbackPreparation = value;
			},
			getResumeOnNextJoin: () => this.resumeOnNextJoin,
			setResumeOnNextJoin: value => {
				this.resumeOnNextJoin = value;
			},
			markDirty: prop => this.markDirty(prop),
			onClearBufferGate: () => this.bufferGateManager.onEmptyRoomHold(),
			onPauseClock: () => this.pausePlaybackClock(),
			onEndTemporarySpeed: () => this.endTemporaryPlaybackSpeed(),
			onStartPrepared: (position, startAt) => {
				this.playbackPosition = position;
				this.isPlaying = true;
				// A prepared start is still a fresh play for the buffer gate: without this, a
				// readiness round longer than the start grace lets the first buffering report pause
				// the video again immediately.
				this.lastPlayAt = Date.now();
				this._playbackStart = startAt;
			},
			onClearRestoredFromStorage: () => {
				this.restoredFromStorage = false;
			},
			onHoldClock: () => {
				this._playbackStart = null;
				this.isPlaying = false;
			},
			onResetPlaybackStart: () => {
				this._playbackStart = null;
			},
		});
		this.sponsorBlock = new RoomSponsorBlockTracker({
			getCurrentSource: () => this.currentSource,
			isPlaying: () => this.isPlaying,
			getRealPlaybackPosition: () => this.realPlaybackPosition,
			getAutoSkipCategories: () => this.autoSkipSegmentCategories,
			getVideoSegments: () => this.videoSegments,
			setVideoSegments: segments => {
				this.videoSegments = segments;
			},
			seekRaw: position => this.seekRaw(position),
			publishSkipped: category =>
				this.publish({
					action: "eventcustom",
					text: `Skipped ${category}`,
				}),
			log: this.log,
		});
		this.maxQueueItems = getRoomQueueLimits().maxQueueItems;
		this.queue = new VideoQueue(undefined, this.maxQueueItems);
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
				"claimSecretHash",
				"votesToSkip",
			),
		);
		this.claimSecretHash = this.claimSecretHash ?? null;
		this.resumeOnNextJoin = options.resumeOnNextJoin === true;
		if (this.restoreQueueBehavior === BehaviorOption.Never) {
			this.prevQueue = null;
		}
		if (Array.isArray(this.queue)) {
			this.queue = new VideoQueue(this.queue, this.maxQueueItems);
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
		if (!this.isTemporary && Array.isArray(options.prevQueue) && this.restoredFromStorage) {
			this.persistence.recordPersistedQueue(this.queueSnapshot());
		}
	}

	public get playbackSavePending(): boolean {
		return this.persistence.playbackSavePending;
	}

	public set playbackSavePending(value: boolean) {
		this.persistence.playbackSavePending = value;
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
		this.bufferGateManager.onSourceChanged();
		this.lastPlayAt = Date.now();
		this.endTemporaryPlaybackSpeed();
		this.preparationManager.cancel();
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
		return this.bufferGateManager.isHeld;
	}

	public get wantSponsorBlock(): boolean {
		return this.sponsorBlock.wantFetch;
	}

	public set wantSponsorBlock(value: boolean) {
		this.sponsorBlock.wantFetch = value;
	}

	public get dontSkipSegmentsUntil(): number | null {
		return this.sponsorBlock.dontSkipUntil;
	}

	public set dontSkipSegmentsUntil(value: number | null) {
		this.sponsorBlock.dontSkipUntil = value;
	}

	private async releaseBufferGate(timedOut = false): Promise<void> {
		await this.bufferGateManager.release(timedOut);
	}

	private async evaluateBufferGate(): Promise<void> {
		await this.bufferGateManager.evaluate();
	}

	private buildUserInfo(user: RoomUser): RoomUserInfo {
		return {
			id: user.id,
			name: user.username,
			isLoggedIn: user.isLoggedIn,
			status: user.playerStatus,
			role: this.getRole(user),
			avatarUrl: user.isLoggedIn && user.user ? avatarUrlForUser(user.user) : null,
			bio: user.isLoggedIn && user.user ? (user.user.bio ?? null) : null,
			memberSince:
				user.isLoggedIn && user.user?.createdAt ? user.user.createdAt.getTime() : null,
			profileHidden: user.isLoggedIn && user.user ? !!user.user.profileHidden : undefined,
			joinedAt: user.joinedAt,
			mutedUntil: this.getMutedUntilForUser(user),
		};
	}

	get users(): RoomUserInfo[] {
		return this.realusers.map(user => this.buildUserInfo(user));
	}

	private markDirty(prop: RoomDirtyProp): void {
		this._dirty.add(prop);
		if (!this.syncScheduled) {
			this.syncScheduled = true;
			this.throttledSync();
		}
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
		this.output?.publish(this.name, msg);
	}

	/**
	 * Send a command to the ClientManager. This is used for things like kicking users, or sending a message to a specific client.
	 */
	async command(cmd: ClientManagerCommand): Promise<void> {
		this.output?.command(this.name, cmd);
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
		return resolveRoomRole(this.owner?.id, this.userRoles, user.user?.id, user.isLoggedIn);
	}

	async getRoleFromToken(token: AuthToken): Promise<Role> {
		const session = await tokens.getSessionInfo(token);
		return this.getRoleFromSession(session);
	}

	getRoleFromSession(session: SessionInfo): Role {
		const userId = session && "user_id" in session ? session.user_id : undefined;
		return resolveRoomRole(this.owner?.id, this.userRoles, userId, userId !== undefined);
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

	private findUserInfo(client: ClientId): RoomUserInfo | undefined {
		for (const user of this.realusers) {
			if (user.id === client) {
				return this.buildUserInfo(user);
			}
		}
	}

	getUserInfo(client: ClientId): RoomUserInfo {
		const info = this.findUserInfo(client);
		if (!info) {
			throw new Error("Client not found");
		}
		return info;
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
	calcDurationFromPlaybackStart(now = Date.now()): number {
		if (this._playbackStart !== null) {
			return calculateCurrentPosition(this._playbackStart, now, 0, this.playbackSpeed);
		} else {
			return 0;
		}
	}

	get realPlaybackPosition(): number {
		return this.playbackPositionAt(Date.now());
	}

	public playbackPositionAt(now: number): number {
		if (this._playbackStart && this.isPlaying) {
			return this.playbackPosition + this.calcDurationFromPlaybackStart(now);
		} else {
			return this.playbackPosition;
		}
	}

	public temporaryPlaybackPreviousSpeed(): number | null {
		return this.temporarySpeed?.previousSpeed ?? null;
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
		this.persistence.checkpointIfDue(this.isPlaying);
		await this.preparationManager.tick();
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
			const expireAfter = conf.get("room.expire_after");
			await redisClient.expire(`room:${this.name.toLowerCase()}`, expireAfter);
			if (this.isTemporary && this.passwordHash) {
				await redisClient.set(temporaryPasswordKey(this.name), this.passwordHash, {
					EX: expireAfter,
				});
			}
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

		await this.sponsorBlock.tick();
	}

	throttledSync = _.debounce(
		() => {
			this.syncScheduled = false;
			// eslint-disable-next-line promise/prefer-await-to-then -- Debounced background saves must handle their own rejection.
			return this.sync().catch(error => {
				// syncDirty retains the checkpoint; the room manager will retry it.
				this.log.error(`Background room checkpoint failed: ${error}`);
			});
		},
		50,
		{ trailing: true },
	);

	/**
	 * Serialize the room's state so that it can be stored in redis
	 */
	public serializeState(): string {
		return serializeRoomState(this as unknown as RoomProjectionSource);
	}

	// A queue checkpoint rewrites startAt. Only the room and media identity survive
	// that rewrite, title changes and external subtitle replacements.
	public get bookmarkSource(): string | null {
		return this.bookmarkFingerprint(this.currentSource);
	}

	private bookmarkFingerprint(video: QueueItem | null): string | null {
		return computeBookmarkFingerprint(this.name, this.isTemporary, video);
	}

	public syncableState(): RoomStateSyncable {
		return buildSyncableState(this as unknown as RoomProjectionSource);
	}

	/**
	 * The playback position together with the server-clock instant it was sampled at, taken
	 * from one call so the two always describe the same moment. A sync message carries both
	 * (see `ServerMessageSync.serverTime`): without the timestamp a client can only guess
	 * how long the message spent in flight before it read it.
	 */
	public playbackClock(): { playbackPosition: number; serverTime: number } {
		const serverTime = Date.now();
		return { playbackPosition: this.playbackPositionAt(serverTime), serverTime };
	}

	public serializeSyncableState(): string {
		const state: RoomStateSyncable = this.syncableState();

		return JSON.stringify(state, replacer);
	}

	/** Save the current item with its position, followed by the remaining queue. */
	public queueSnapshot(): QueueItem[] | null {
		return buildQueueSnapshot(this);
	}

	public async sync(): Promise<void> {
		await this.syncLock.protect(() => this.syncDirty());
	}

	/**
	 * Keep a temporary room: it becomes permanent under the same name, so the invite link
	 * everyone already has keeps working, and the queue checkpoint is written in the same
	 * step. Saving the row without a checkpoint would produce a room that exists but
	 * remembers nothing, which is worse than not saving it at all.
	 *
	 * Callers are responsible for checking that the requester may do this.
	 */
	public async promote(): Promise<void> {
		if (!this.isTemporary) {
			return;
		}
		const snapshot = this.queueSnapshot();
		const previousQueue = this._prevQueue;
		this.isTemporary = false;
		if (snapshot) {
			// Through the setter on purpose: the Redis snapshot outranks the row when a room is
			// rebuilt, so a checkpoint that only reached Postgres would be shadowed by the
			// temporary room's null prevQueue and the queue would look lost on the next load.
			this.prevQueue = snapshot;
		}
		let saved = false;
		try {
			// Take the same lock the delayed checkpoint uses, so a pending save cannot land
			// between the row being created and the room switching persistence mode.
			saved = await this.syncLock.protect(() => storage.saveRoom(this));
		} catch (error) {
			this.log.error(`Failed to promote room ${this.name}: ${String(error)}`);
		}
		if (!saved) {
			this.isTemporary = true;
			this.prevQueue = previousQueue;
			throw new Error(`Failed to save room ${this.name} to storage`);
		}
		if (snapshot) {
			this.persistence.recordPersistedQueue(snapshot);
		}
		this.markDirty("isTemporary");
		await this.sync();
		// Both stores have to agree before this returns: a room kept now and reloaded a second
		// later must not read the old temporary snapshot.
		await this.saveStateToRedisDebounced.flush();
		// The notes tab is gated on isTemporary, and the note list only ever arrives with a
		// notes message. A viewer who joined before the promote has never seen one.
		await this.notesLock.protect(() => this.publishNotes());
	}

	private persistentChanges(dirty: Set<RoomDirtyProp>): Partial<RoomStatePersistable> {
		return buildPersistentChanges(this as unknown as RoomProjectionSource, dirty);
	}

	private cancelPlaybackSave(): void {
		this.persistence.cancelPlaybackSave();
	}

	private syncChanges(
		dirty: Set<RoomDirtyProp>,
		settings: Partial<RoomStatePersistable>,
	): ServerMessageSync | null {
		return buildDirtySyncMessage(this as unknown as RoomProjectionSource, dirty, settings);
	}

	private async syncDirty(): Promise<void> {
		this.syncScheduled = false;
		if (this._dirty.size === 0) {
			return;
		}
		const dirty = new Set(this._dirty);
		this.log.debug(`synchronizing dirty props: ${Array.from(dirty).toString()}`);
		const settings = this.persistentChanges(dirty);
		const msg = this.syncChanges(dirty, settings);
		// New changes arriving during I/O must remain dirty for the next checkpoint.
		this.cleanDirty();
		try {
			if (Array.from(dirty).some(prop => redisProps.has(prop))) {
				this.persistence.scheduleRedisSave();
			}
			// Persist durable permanent-room state before broadcasting so a transient Postgres
			// outage does not repeatedly broadcast `seekId` to clients while retrying the write.
			if (!_.isEmpty(settings)) {
				const persisted = await storage.updateRoom({ name: this.name, ...settings });
				if (!persisted) {
					throw new Error("Failed to persist permanent room state");
				}
				if ("prevQueue" in settings) {
					this.persistence.recordPersistedQueue(settings.prevQueue ?? null);
					this.cancelPlaybackSave();
				}
			}
			if (
				!this.isTemporary &&
				!("prevQueue" in settings) &&
				playbackCheckpointProps.some(prop => dirty.has(prop))
			) {
				this.persistence.schedulePlaybackSave();
			}
			if (msg) {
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
		this.syncScheduled = false;
		this.throttledSync.cancel();
		this.persistence.cancelPendingPersistence();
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

	public dispose(): void {
		this.sponsorBlock.cancelPending();
		this.preparationManager.clearTimer();
		if (this.temporarySpeedTimer) {
			clearTimeout(this.temporarySpeedTimer);
			this.temporarySpeedTimer = null;
		}
		// A room that goes away must not publish a leave event afterwards.
		for (const timer of this.pendingLeaveEvents.values()) {
			clearTimeout(timer);
		}
		this.pendingLeaveEvents.clear();
		this.clearPendingOwnershipTransfer();
		this.clearMutedUsers();
		this.cancelPendingPersistence();
	}

	public async onBeforeUnload(): Promise<void> {
		this.sponsorBlock.cancelPending();
		this.preparationManager.clearTimer();
		this.endTemporaryPlaybackSpeed();
		// A room that goes away must not publish a leave event afterwards.
		for (const timer of this.pendingLeaveEvents.values()) {
			clearTimeout(timer);
		}
		this.pendingLeaveEvents.clear();
		this.clearPendingOwnershipTransfer();
		this.clearMutedUsers();
		if (!this.isTemporary) {
			// A preparation belongs to a connection, but its paused resume intent may survive in Redis.
			this.pausePlaybackClock();
			// Force a final checkpoint through the same lock as background saves.
			this.markDirty("currentSource");
		}
		this.throttledSync.cancel();
		this.cancelPlaybackSave();
		try {
			await this.sync();
			await this.persistence.flushRedisSave();
		} finally {
			this.dispose();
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
		await this.sponsorBlock.fetchSegments();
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
		return this.sponsorBlock.getSegmentForTime(time);
	}

	public async deriveRequestContext(
		authorization: RoomRequestAuthorization,
	): Promise<RoomRequestContext> {
		if (!authorization?.token) {
			throw new InvalidTokenException();
		}
		// A cached member is an identity, not proof that its session still exists. Missing
		// and expired sessions (getSessionInfo throws when Redis has no entry) are an auth
		// failure, not an unhandled 500.
		let session: SessionInfo;
		try {
			session = await tokens.getSessionInfo(authorization.token);
		} catch {
			throw new InvalidTokenException();
		}
		if (!session) {
			throw new InvalidTokenException();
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
		const route = roomRequests[request.type];
		if (!route) {
			this.log.error("No room request handler: " + request.type);
			return;
		}
		if (route.permission) {
			this.grants.check(context.role, route.permission);
		}

		this.log.debug(
			`processing request: ${request.type} for ${context.username} (client: ${context.clientId})`,
		);

		// The table binds each request discriminant to a compatible handler.
		const handle = this[route.handler] as (
			input: RoomRequest,
			ctx: RoomRequestContext,
		) => Promise<void>;
		await handle.call(this, request, context);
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
		this.bufferGateManager.onManualPlay();
		this.preparationManager.cancel();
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
			this.bufferGateManager.onManualPause();
		}
		// An explicit pause cancels even a preparation that has not started the clock yet.
		this.preparationManager.cancel();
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

	private canHoldPlaybackForPreparation(): boolean {
		return this.preparationManager.canHoldPlayback();
	}

	private holdPlaybackForPreparation(): void {
		this.preparationManager.holdForNewSource();
	}

	/** Marks a room rebuilt from storage: no playback intent survives outside Redis. */
	public restoreFromStorage(): void {
		this.restoredFromStorage = true;
		if (!this.isTemporary && this.restoreQueueBehavior !== BehaviorOption.Never) {
			this.persistence.recordPersistedQueue(this.queueSnapshot());
		}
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

	/** Also protect older Redis snapshots, or a play request sent while the room was empty. */
	public holdEmptyPlaybackForJoin(skipForReconnect = false): void {
		this.preparationManager.holdEmptyPlaybackForJoin(skipForReconnect);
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
		this.preparationManager.cancel();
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
		if (request.bookmarkSource !== undefined) {
			this.checkBookmark(request.bookmarkSource, request.value);
		}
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

		this.sponsorBlock.onSeek(this.playbackPosition);
	}

	/**
	 * Add the video to the queue. Should only be called after permissions have been checked.
	 * @param request
	 */
	public async addToQueue(request: AddRequest, context: RoomRequestContext): Promise<void> {
		prepareQueueRequest(request, this.queue.length, this.maxQueueItems);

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
				await assertUsableSubtitleUrl(request.video.subtitleUrl);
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
			const videos = await resolveAddedVideos(request.videos);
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
					await assertUsableSubtitleUrl(video.subtitleUrl);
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
			this.prevQueue = null;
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

	private async resolveReplacementVideo(source: VideoSourceAdd): Promise<Video> {
		assertUsableVideoId(source);
		const supplied = source.metadata
			? videoFromClientMetadata({
					service: source.service,
					id: source.id,
					metadata: source.metadata,
				})
			: undefined;
		return supplied ?? (await InfoExtract.getVideoInfo(source.service, source.id));
	}

	private buildReplacementItem(
		oldItem: QueueItem,
		video: Video,
		update: Partial<QueueItemExtras>,
		hasSubtitleUpdate: boolean,
	): QueueItem {
		const next: QueueItem = { ...video };
		if (oldItem.startAt !== undefined) {
			next.startAt = oldItem.startAt;
		}
		if (oldItem.endAt !== undefined) {
			next.endAt = oldItem.endAt;
		}
		if (oldItem.subtitleUrl !== undefined) {
			next.subtitleUrl = oldItem.subtitleUrl;
		}
		if (hasSubtitleUpdate) {
			if (update.subtitleUrl === undefined) {
				delete next.subtitleUrl;
			} else {
				next.subtitleUrl = update.subtitleUrl;
			}
		}
		return next;
	}

	private clampReplacementPosition(position: number, item: QueueItem): number {
		if (item.isLive) {
			return 0;
		}
		const max = item.endAt ?? item.length;
		if (!Number.isFinite(max) || !max || max <= 0) {
			return Math.max(0, position);
		}
		return Math.max(0, Math.min(position, Math.max(0, max - 0.1)));
	}

	private async migrateReplacedBookmarks(oldItem: QueueItem, newItem: QueueItem): Promise<void> {
		const oldSource = this.bookmarkFingerprint(oldItem);
		const newSource = this.bookmarkFingerprint(newItem);
		if (!oldSource || !newSource || oldSource === newSource) {
			return;
		}
		const media = mediaLabel(newItem);
		await this.notesLock.protect(async () => {
			const changed = await storage.migrateBookmarkSource(
				this.name,
				oldSource,
				newSource,
				media,
			);
			if (changed > 0) {
				await this.publishNotes();
			}
		});
	}

	public async updateQueueItem(
		request: UpdateQueueItemRequest,
		context: RoomRequestContext,
	): Promise<void> {
		// The WS envelope is passthrough, so this is the only gate between a client and
		// Object.assign on a queue item. Never spread the patch: build the allowed fields.
		const update: Partial<QueueItemExtras> = {};
		const hasSubtitleUpdate = Object.hasOwn(request.update, "subtitleUrl");
		if (hasSubtitleUpdate) {
			const subtitleUrl = (request.update as { subtitleUrl?: string | null }).subtitleUrl;
			if (typeof subtitleUrl === "string" && subtitleUrl !== "") {
				await assertUsableSubtitleUrl(subtitleUrl);
				update.subtitleUrl = subtitleUrl;
			} else {
				// null (or an empty string from an older client) is an explicit clear;
				// assigning undefined removes the track, while an omitted field is a no-op.
				update.subtitleUrl = undefined;
			}
		}

		const sourceUpdate = request.update.source;
		const replacesSource =
			sourceUpdate !== undefined &&
			(sourceUpdate.service !== request.video.service ||
				sourceUpdate.id !== request.video.id);
		if (!replacesSource) {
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
			return;
		}

		assertUsableVideoId(sourceUpdate);
		if (this.isVideoInQueue(sourceUpdate)) {
			throw new VideoAlreadyQueuedException();
		}
		const replacementVideo = await this.resolveReplacementVideo(sourceUpdate);
		const matchesTarget =
			replacementVideo.service === request.video.service &&
			replacementVideo.id === request.video.id;
		if (!matchesTarget && this.isVideoInQueue(replacementVideo)) {
			throw new VideoAlreadyQueuedException();
		}

		const queueIndex = this.queue.findIndex(request.video);
		if (queueIndex >= 0) {
			const oldItem = this.queue.items[queueIndex];
			const nextItem = this.buildReplacementItem(
				oldItem,
				replacementVideo,
				update,
				hasSubtitleUpdate,
			);
			await this.queue.replace(request.video, nextItem);
			await this.migrateReplacedBookmarks(oldItem, nextItem);
		} else if (
			this.currentSource !== null &&
			this.currentSource.service === request.video.service &&
			this.currentSource.id === request.video.id
		) {
			const oldItem = this.currentSource;
			const nextItem = this.buildReplacementItem(
				oldItem,
				replacementVideo,
				update,
				hasSubtitleUpdate,
			);
			const previousPosition = this.realPlaybackPosition;
			const wasPlaying = this.isPlaying;
			if (wasPlaying) {
				this.pausePlaybackClock();
			}
			// Finish the whole state replacement (including dirty markers and the
			// playback state) before awaiting storage work, so throttledSync can never
			// broadcast a half-replaced room.
			this.currentSource = nextItem;
			this.playbackPosition = this.clampReplacementPosition(previousPosition, nextItem);
			this._playbackStart = null;
			this.videoSegments = [];
			this.wantSponsorBlock =
				conf.get("video.sponsorblock.enabled") && this.autoSkipSegmentCategories.length > 0;
			if (wasPlaying) {
				if (this.canHoldPlaybackForPreparation()) {
					this.holdPlaybackForPreparation();
				} else {
					await this.play();
				}
			}
			await this.migrateReplacedBookmarks(oldItem, nextItem);
		} else {
			throw new VideoNotFoundException();
		}

		// Same reason as addToQueue: the id may be a token-bearing playback URL.
		this.log.info(
			`Queue item source replaced: ${request.video.service} -> ${replacementVideo.service} (${replacementVideo.id.length} chars)`,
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
		counterRoomJoined.inc({
			logged_in: String(user.isLoggedIn),
			reconnect: String(request.reconnect === true),
		});
		if (!this.isTemporary && user.isLoggedIn && user.user_id) {
			try {
				await storage.recordRoomVisit(user.user_id, this.name);
			} catch (error) {
				this.log.warn(`Could not record room visit: ${error}`);
			}
		}
		if (
			request.reconnect === true &&
			this.resumeOnNextJoin &&
			this.realusers.length === 1 &&
			this.grants.granted(context.role, "playback.play-pause") &&
			this.preparationManager.canPreparePlayback()
		) {
			// The room saved its resume intent for this returning viewer; resuming immediately
			// beats forcing them through the priming handshake again (which can stall entirely
			// in a throttled background tab). Clients self-align to the authoritative position.
			this.resumeOnNextJoin = false;
			this.markDirty("isPlaying");
			await this.play();
			this.markDirty("playbackPosition");
		} else {
			this.preparationManager.prepareEmptyRoom();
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
		this.cancelOwnershipTransferOnLeave(context.clientId);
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
			this.preparationManager.cancel();
			this.resumeOnNextJoin = shouldResume && this.preparationManager.canPreparePlayback();
			this.markDirty("isPlaying");
			this._keepAlivePing = dayjs();
			await this.sync();
			await this.saveStateToRedisDebounced.flush();
		} else {
			this.preparationManager.handleParticipantLeft(context.clientId);
		}
		await this.evaluateBufferGate();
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
				this.bufferGateManager.clearExhausted(request.info.id);
			}
			const after = this.getUserInfo(member.id);
			if (!_.isEqual(before, after)) {
				await this.syncUser(after);
			}
			await this.preparationManager.finish(
				request.info.id,
				request.info.status,
				request.playbackPrepared,
			);
			break;
		}
		await this.evaluateBufferGate();
	}

	private getMuteIdentityKey(user: RoomUser): string | null {
		if (user.isLoggedIn && user.user_id !== undefined) {
			return `user:${user.user_id}`;
		}
		if (user.token) {
			return `guest:${createHash("sha256").update(user.token, "utf8").digest("hex").slice(0, 32)}`;
		}
		return null;
	}

	private clearMutedUser(key: string): void {
		const entry = this.mutedUsers.get(key);
		if (!entry) {
			return;
		}
		clearTimeout(entry.timer);
		this.mutedUsers.delete(key);
	}

	private getMutedUntilForUser(user: RoomUser): number | null {
		const key = this.getMuteIdentityKey(user);
		if (!key) {
			return null;
		}
		const entry = this.mutedUsers.get(key);
		if (!entry) {
			return null;
		}
		if (entry.until <= Date.now()) {
			this.clearMutedUser(key);
			return null;
		}
		return entry.until;
	}

	private clearMutedUsers(): void {
		for (const entry of this.mutedUsers.values()) {
			clearTimeout(entry.timer);
		}
		this.mutedUsers.clear();
	}

	public getMutedUntil(clientId: ClientId): number | null {
		const user = this.getUser(clientId);
		if (!user) {
			return null;
		}
		return this.getMutedUntilForUser(user);
	}

	private async broadcastMuteState(key: string): Promise<void> {
		for (const user of [...this.realusers]) {
			if (this.getMuteIdentityKey(user) !== key) {
				continue;
			}
			try {
				await this.syncUser(this.getUserInfo(user.id));
			} catch (error) {
				this.log.warn(`Failed to broadcast mute state: ${error}`);
			}
		}
	}

	public async muteUser(request: MuteUserRequest, context: RoomRequestContext): Promise<void> {
		if (typeof request.clientId !== "string" || request.clientId.length === 0) {
			throw new BadApiArgumentException("clientId", "Expected a client id");
		}
		const target = this.getUser(request.clientId);
		if (!target) {
			throw new ClientNotFoundInRoomException(this.name);
		}
		const targetRole = this.getRole(target);
		if (
			context.clientId === target.id ||
			targetRole === Role.Owner ||
			!canMuteUser(context.role, targetRole)
		) {
			this.log.warn(
				`${context.username} tried to ${request.action} ${target.username} but failed the role check`,
			);
			throw new PermissionDeniedException("manage-users.mute");
		}
		const key = this.getMuteIdentityKey(target);
		if (!key) {
			throw new BadApiArgumentException("clientId", "Cannot mute this user");
		}
		if (request.action === "mute") {
			const durationSeconds = request.durationSeconds;
			if (durationSeconds !== 300 && durationSeconds !== 900 && durationSeconds !== 3600) {
				throw new BadApiArgumentException(
					"durationSeconds",
					"Expected 300, 900, or 3600 seconds",
				);
			}
			const durationMs = durationSeconds * 1000;
			const until = Date.now() + durationMs;
			this.clearMutedUser(key);
			const timer = setTimeout(() => {
				const current = this.mutedUsers.get(key);
				if (!current || current.timer !== timer) {
					return;
				}
				this.mutedUsers.delete(key);
				void this.broadcastMuteState(key);
			}, durationMs);
			timer.unref?.();
			this.mutedUsers.set(key, { until, username: target.username, timer });
			this.log.info(
				`${context.username} muted ${target.username} for ${durationSeconds} seconds`,
			);
		} else if (request.action === "unmute") {
			if (request.durationSeconds !== undefined) {
				throw new BadApiArgumentException(
					"durationSeconds",
					"An unmute request must not include a duration",
				);
			}
			this.clearMutedUser(key);
			this.log.info(`${context.username} unmuted ${target.username}`);
		} else {
			throw new BadApiArgumentException("action", "Expected mute or unmute");
		}
		await this.broadcastMuteState(key);
	}

	private getChatHistoryLimit(): number {
		const configured = Number(conf.get("room.chat_history_size"));
		if (!Number.isFinite(configured)) {
			return 50;
		}
		return Math.max(0, Math.min(MAX_CHAT_HISTORY, Math.floor(configured)));
	}

	private recordChatMessage(message: ServerMessageChat): void {
		const limit = this.getChatHistoryLimit();
		if (limit === 0 || !message.id || message.timestamp === undefined) {
			return;
		}
		this.chatHistory.push({
			id: message.id,
			from: { ...message.from },
			text: message.text,
			timestamp: message.timestamp,
		});
		if (this.chatHistory.length > limit) {
			this.chatHistory.splice(0, this.chatHistory.length - limit);
		}
	}

	/** A copy of the recent chat history, bounded by `room.chat_history_size`. */
	public chatHistorySnapshot(): ServerMessageChatHistory {
		const limit = this.getChatHistoryLimit();
		if (limit === 0) {
			return { action: "chat-history", messages: [] };
		}
		return {
			action: "chat-history",
			messages: this.chatHistory.slice(-limit).map(message => ({
				...message,
				from: { ...message.from },
			})),
		};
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
		const mutedUntil = this.getMutedUntil(context.clientId);
		if (mutedUntil !== null) {
			throw new ChatMutedException(mutedUntil);
		}
		const user = this.getUserInfo(context.clientId);
		const timestamp = Date.now();
		const message: ServerMessageChat = {
			action: "chat",
			id: `${timestamp}-${++this.nextChatMessageSeq}`,
			from: user,
			text: request.text,
			timestamp,
		};
		this.recordChatMessage(message);
		await this.publish(message);
	}

	/** The full note list: sent on join and after every change instead of riding in `sync`. */
	private async readNotes(submissionId: string | null = null): Promise<ServerMessageNotes> {
		const notes = this.isTemporary ? [] : await storage.listNotes(this.name);
		// Older notes have only the fingerprint. Enrich a snapshot without rewriting history.
		const missing = notes.filter(note => note.moment?.bookmark && !note.moment.bookmark.media);
		if (missing.length) {
			const labels = new Map<string, MediaLabel>();
			for (const note of notes) {
				const mark = note.moment?.bookmark;
				if (mark?.media) {
					labels.set(mark.source, mark.media);
				}
			}
			for (const video of [
				this.currentSource,
				...this.queue.items,
				...(this.prevQueue ?? []),
			]) {
				const key = this.bookmarkFingerprint(video);
				if (key && !labels.has(key)) {
					const label = mediaLabel(video);
					if (label) {
						labels.set(key, label);
					}
				}
			}
			for (const note of missing) {
				const mark = note.moment!.bookmark!;
				const media = labels.get(mark.source);
				if (media) {
					note.moment = { ...note.moment, bookmark: { ...mark, media } };
				}
			}
		}
		return {
			action: "notes",
			submissionId,
			notes,
			maxNotes: MAX_NOTES_PER_ROOM,
			maxLength: MAX_NOTE_LENGTH,
		};
	}

	public notesSnapshot(): Promise<ServerMessageNotes> {
		return this.notesLock.protect(() => this.readNotes());
	}

	/** Called inside notesLock, including the broadcast, so a slow read cannot undo a later edit. */
	private async publishNotes(submissionId?: string): Promise<void> {
		await this.publish(await this.readNotes(submissionId));
	}

	private checkBookmark(source: string, position: number): void {
		const video = this.currentSource;
		if (!source || source !== this.bookmarkSource || !video) {
			throw new BadApiArgumentException(
				"bookmarkSource",
				"The room is playing a different video",
			);
		}
		const end = Math.min(video.endAt || Infinity, video.length || Infinity);
		if (
			!Number.isFinite(position) ||
			position < 0 ||
			position >= end ||
			position > MAX_SEEK_SECONDS
		) {
			throw new BadApiArgumentException("position", "Invalid bookmark position");
		}
	}

	private captureMoment(input: unknown): RoomMoment {
		const result = roomMomentSchema.safeParse(input);
		if (!result.success) {
			throw new BadApiArgumentException("moment", "Expected a bookmark or a screening time");
		}
		const { source, startsAt } = result.data;
		const moment: RoomMoment = {};
		if (startsAt !== undefined) {
			if (startsAt <= Date.now() || !Number.isFinite(new Date(startsAt).getTime())) {
				throw new BadApiArgumentException("startsAt", "Expected a future screening time");
			}
			moment.startsAt = startsAt;
		}
		if (source) {
			const position = Math.floor(this.realPlaybackPosition);
			this.checkBookmark(source, position);
			const media = mediaLabel(this.currentSource);
			moment.bookmark = { source, position, ...(media && { media }) };
		}
		return moment;
	}

	public async addNote(request: AddNoteRequest, context: RoomRequestContext): Promise<void> {
		if (this.isTemporary) {
			throw new FeatureDisabledException("notes are only available in permanent rooms");
		}
		if (context.clientId === undefined) {
			throw new Error("context.clientId was undefined");
		}
		const text = typeof request.text === "string" ? request.text.trim() : "";
		const moment =
			request.moment === undefined ? undefined : this.captureMoment(request.moment);
		if (text.length === 0 && !moment) {
			return;
		}
		if (text.length > MAX_NOTE_LENGTH) {
			throw new NoteTooLongException(MAX_NOTE_LENGTH);
		}
		const { submissionId } = request;
		if (
			submissionId !== undefined &&
			(typeof submissionId !== "string" || !NOTE_SUBMISSION_ID.test(submissionId))
		) {
			throw new BadApiArgumentException("submissionId", "Expected a 32-digit hex id");
		}
		// Capture the playback point and author at receipt, not after another viewer's I/O.
		const { clientId } = context;
		const user = this.getUserInfo(clientId);
		await this.notesLock.protect(async () => {
			if ((await storage.countNotes(this.name)) >= MAX_NOTES_PER_ROOM) {
				throw new TooManyNotesException(MAX_NOTES_PER_ROOM);
			}
			await storage.addNote(this.name, user.name, clientId, text, moment, user.isLoggedIn);
			if (moment?.startsAt !== undefined) {
				counterScreeningCreated.inc();
			}
			await this.publishNotes(submissionId);
		});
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
		await this.notesLock.protect(async () => {
			if (!(await storage.deleteNote(this.name, request.noteId))) {
				throw new NoteNotFoundException();
			}
			await this.publishNotes();
		});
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
					this.videoSegments = [];
					this.wantSponsorBlock = this.autoSkipSegmentCategories.length > 0;
					// Reset the anchor only when actively playing: a paused room must not advance.
					this._playbackStart = this.isPlaying ? dayjs() : null;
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
				// Check skip permission before mutating any queued items.
				if (matchesCurrent) {
					this.grants.check(context.role, "playback.skip");
				}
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
					this.currentSource = null;
					this.isPlaying = false;
					this.playbackPosition = 0;
					this._playbackStart = null;
					this.videoSegments = [];
					this.preparationManager.cancel();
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

	private findRecentEvent(echo: ServerMessageEvent): ServerMessageEvent | undefined {
		return findMatchingRecentEvent(this.recentEvents, echo);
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
		assertAssignableRole(request.role);
		const targetUser = this.getUser(request.targetClientId);
		if (!targetUser) {
			throw new OttException("Client not found.");
		}
		this.log.info(
			`${context.username} is attempting to promote ${targetUser.username} to role ${request.role}`,
		);

		authorizeRoleChange(this.grants, context.role, this.getRole(targetUser), request.role);
		if (targetUser.user_id !== undefined) {
			reassignUserRole(this.userRoles, targetUser.user_id, request.role);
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

	private clearPendingOwnershipTransfer(): void {
		if (!this.pendingOwnershipTransfer) {
			return;
		}
		clearTimeout(this.pendingOwnershipTransfer.timer);
		this.pendingOwnershipTransfer = null;
	}

	private sendOwnershipTransferState(
		state: ServerMessageOwnershipTransfer["state"],
		pending: PendingOwnershipTransfer,
		from: RoomUserInfo = pending.fromInfo,
		to: RoomUserInfo = pending.toInfo,
		expiresAt?: number,
	): void {
		const message: ServerMessageOwnershipTransfer = {
			action: "ownership-transfer",
			state,
			from,
			to,
			...(expiresAt !== undefined ? { expiresAt } : {}),
		};
		void this.command({ type: "send", clientId: pending.fromClientId, message });
		void this.command({ type: "send", clientId: pending.toClientId, message });
	}

	private cancelPendingOwnershipTransfer(): void {
		const pending = this.pendingOwnershipTransfer;
		if (!pending) {
			return;
		}
		clearTimeout(pending.timer);
		this.pendingOwnershipTransfer = null;
		const from = this.findUserInfo(pending.fromClientId) ?? pending.fromInfo;
		const to = this.findUserInfo(pending.toClientId) ?? pending.toInfo;
		this.sendOwnershipTransferState("cancelled", pending, from, to);
	}

	private cancelOwnershipTransferOnLeave(clientId: ClientId): void {
		const pending = this.pendingOwnershipTransfer;
		if (!pending) {
			return;
		}
		if (pending.fromClientId !== clientId && pending.toClientId !== clientId) {
			return;
		}
		this.cancelPendingOwnershipTransfer();
	}

	private expireOwnershipTransfer(pending: PendingOwnershipTransfer): void {
		if (this.pendingOwnershipTransfer !== pending) {
			return;
		}
		clearTimeout(pending.timer);
		this.pendingOwnershipTransfer = null;
		const from = this.findUserInfo(pending.fromClientId) ?? pending.fromInfo;
		const to = this.findUserInfo(pending.toClientId) ?? pending.toInfo;
		this.sendOwnershipTransferState("expired", pending, from, to, pending.expiresAt);
	}

	public async transferOwnership(
		request: TransferOwnershipRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (request.action === "offer") {
			await this.offerOwnershipTransfer(request, context);
		} else if (request.action === "cancel") {
			this.cancelOwnershipTransfer(context);
		} else if (request.action === "decline") {
			this.declineOwnershipTransfer(context);
		} else if (request.action === "accept") {
			await this.acceptOwnershipTransfer(context);
		} else {
			throw new BadApiArgumentException("action", "Unknown ownership transfer action");
		}
	}

	private async offerOwnershipTransfer(
		request: TransferOwnershipRequest,
		context: RoomRequestContext,
	): Promise<void> {
		if (context.role !== Role.Owner || context.clientId === undefined) {
			throw new PermissionDeniedException("room ownership");
		}
		const initiator = this.getUser(context.clientId);
		if (!initiator || !this.owner || !this.isOwner(initiator)) {
			throw new PermissionDeniedException("room ownership");
		}
		if (typeof request.targetClientId !== "string" || request.targetClientId.length === 0) {
			throw new BadApiArgumentException("targetClientId", "Expected a target client id");
		}
		const target = this.getUser(request.targetClientId);
		if (!target) {
			throw new ClientNotFoundInRoomException(this.name);
		}
		if (target.id === initiator.id || target.user_id === this.owner.id) {
			throw new BadApiArgumentException(
				"targetClientId",
				"Cannot transfer ownership to yourself",
			);
		}
		if (!target.user || target.user_id === undefined) {
			throw new BadApiArgumentException("targetClientId", "Target must be a logged-in user");
		}
		if (this.pendingOwnershipTransfer) {
			this.cancelPendingOwnershipTransfer();
		}
		const fromInfo = this.getUserInfo(initiator.id);
		const toInfo = this.getUserInfo(target.id);
		const expiresAt = Date.now() + OWNERSHIP_TRANSFER_TTL_MS;
		let pending!: PendingOwnershipTransfer;
		pending = {
			fromUserId: this.owner.id,
			fromClientId: initiator.id,
			toUserId: target.user_id,
			toClientId: target.id,
			expiresAt,
			fromInfo,
			toInfo,
			timer: setTimeout(
				() => this.expireOwnershipTransfer(pending),
				OWNERSHIP_TRANSFER_TTL_MS,
			),
		};
		pending.timer.unref?.();
		this.pendingOwnershipTransfer = pending;
		this.sendOwnershipTransferState("offered", pending, fromInfo, toInfo, expiresAt);
		this.log.info(
			`Ownership transfer offered for room ${this.name} from user ${this.owner.id} to user ${target.user_id}`,
		);
	}

	private cancelOwnershipTransfer(context: RoomRequestContext): void {
		const pending = this.pendingOwnershipTransfer;
		if (!pending) {
			throw new BadApiArgumentException("action", "No pending ownership transfer");
		}
		if (context.role !== Role.Owner) {
			throw new PermissionDeniedException("room ownership");
		}
		clearTimeout(pending.timer);
		this.pendingOwnershipTransfer = null;
		const from = this.findUserInfo(pending.fromClientId) ?? pending.fromInfo;
		const to = this.findUserInfo(pending.toClientId) ?? pending.toInfo;
		this.sendOwnershipTransferState("cancelled", pending, from, to);
		this.log.info(`Ownership transfer cancelled for room ${this.name}`);
	}

	private declineOwnershipTransfer(context: RoomRequestContext): void {
		const pending = this.pendingOwnershipTransfer;
		if (!pending) {
			throw new BadApiArgumentException("action", "No pending ownership transfer");
		}
		const target = context.clientId !== undefined ? this.getUser(context.clientId) : undefined;
		if (!target || target.id !== pending.toClientId || target.user_id !== pending.toUserId) {
			throw new PermissionDeniedException("room ownership");
		}
		clearTimeout(pending.timer);
		this.pendingOwnershipTransfer = null;
		const from = this.findUserInfo(pending.fromClientId) ?? pending.fromInfo;
		const to = this.findUserInfo(pending.toClientId) ?? pending.toInfo;
		this.sendOwnershipTransferState("declined", pending, from, to);
		this.log.info(`Ownership transfer declined for room ${this.name}`);
	}

	private async acceptOwnershipTransfer(context: RoomRequestContext): Promise<void> {
		const pending = this.pendingOwnershipTransfer;
		if (!pending) {
			throw new BadApiArgumentException("action", "No pending ownership transfer");
		}
		if (Date.now() >= pending.expiresAt) {
			this.expireOwnershipTransfer(pending);
			throw new BadApiArgumentException("action", "Ownership transfer expired");
		}
		const target = context.clientId !== undefined ? this.getUser(context.clientId) : undefined;
		if (!target || target.id !== pending.toClientId || target.user_id !== pending.toUserId) {
			throw new PermissionDeniedException("room ownership");
		}
		if (!this.owner || this.owner.id !== pending.fromUserId) {
			this.cancelPendingOwnershipTransfer();
			throw new BadApiArgumentException("action", "Ownership transfer is no longer valid");
		}
		const oldOwner = this.owner;
		const newOwner = target.user;
		if (!newOwner) {
			this.cancelPendingOwnershipTransfer();
			throw new BadApiArgumentException(
				"action",
				"Ownership transfer target is not logged in",
			);
		}
		const oldOwnerClientId = pending.fromClientId;
		clearTimeout(pending.timer);
		this.pendingOwnershipTransfer = null;
		this.owner = newOwner;
		if (oldOwner.id !== newOwner.id) {
			reassignUserRole(this.userRoles, oldOwner.id, Role.RegisteredUser);
		}
		reassignUserRole(this.userRoles, newOwner.id, Role.RegisteredUser);
		this.markDirty("userRoles");
		this.log.info(
			`Ownership transferred for room ${this.name} from user ${oldOwner.id} to user ${newOwner.id}`,
		);
		const oldInfo = this.findUserInfo(oldOwnerClientId) ?? pending.fromInfo;
		const newInfo = this.findUserInfo(target.id) ?? pending.toInfo;
		await this.syncUser(oldInfo);
		await this.syncUser(newInfo);
		try {
			await this.sync();
		} catch (error) {
			this.log.error(`Failed to persist ownership transfer for room ${this.name}: ${error}`);
		}
		this.sendOwnershipTransferState("accepted", pending, oldInfo, newInfo);
	}

	public async applySettings(
		request: ApplySettingsRequest,
		context: RoomRequestContext,
	): Promise<void> {
		const { autoSkipSegmentCategoriesChanged } = prepareAuthorizedSettingsUpdate(
			this,
			context.role,
			request.settings,
		);

		// apply the simple ones
		for (const prop in request.settings) {
			if (Object.hasOwn(SETTINGS_PROP_PERMISSIONS, prop)) {
				this[prop] = request.settings[prop];
			}
		}

		// special handling required for permissions
		if (request.settings.grants) {
			for (const role of request.settings.grants.getRoles()) {
				if (Object.hasOwn(SETTINGS_ROLE_PERMISSIONS, role)) {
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
		assertUsableVideoId(request.video);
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
			if (this.queue.length >= this.maxQueueItems) {
				throw queueCapacityError(this.maxQueueItems, this.queue.length);
			}
		}
		// Validate before evicting the target from the queue: a rejected playNow must not
		// leave the room with the item removed and nothing playing.
		if (request.video.subtitleUrl) {
			await assertUsableSubtitleUrl(request.video.subtitleUrl);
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
			if (this.isVideoInQueue(videoToPlay)) {
				throw new VideoAlreadyQueuedException();
			}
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
		this.playbackPosition =
			"startAt" in videoToPlay && typeof videoToPlay.startAt === "number"
				? videoToPlay.startAt
				: 0;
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
			if (this.queue.length + this.prevQueue.length > this.maxQueueItems) {
				throw queueCapacityError(this.maxQueueItems, this.queue.length);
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
