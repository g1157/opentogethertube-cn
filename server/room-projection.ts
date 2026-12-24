import { createHash } from "node:crypto";
import dayjs, { type Dayjs } from "dayjs";
import _ from "lodash";
import type {
	PlaybackPreparation,
	ServerMessageSync,
	TemporaryPlaybackSpeed,
} from "ott-common/models/messages.js";
import type { ClientId, Role, RoomOptions, RoomUserInfo } from "ott-common/models/types.js";
import type { QueueItem } from "ott-common/models/video.js";
import type { GrantMask } from "ott-common/permissions.js";
import { replacer } from "ott-common/serialize.js";
import type { Segment } from "sponsorblock-api";
import type { VideoQueue } from "./videoqueue.js";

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

export type RoomStateFromRedis = Omit<RoomState, "userRoles" | "grants" | "claimSecretHash"> & {
	grants: [Role, GrantMask][];
	userRoles: [Role, number[]][];
};

export interface RoomStateComputed {
	hasOwner: boolean;
	hasPassword: boolean;
	voteCounts: Map<string, number>;
}

/** Only these fields may be broadcast to clients; all others stay private on the server. */
export type RoomStateSyncable = Omit<
	RoomState,
	| "owner"
	| "passwordHash"
	| "claimSecretHash"
	| "votes"
	| "userRoles"
	| "users"
	| "resumeOnNextJoin"
	| "permissionsRevision"
> & { bookmarkSource: string | null };

/** Only these fields are written into Redis room snapshots (passwordHash is never stored here). */
export type RoomStateStorable = Omit<
	RoomState,
	| "hasOwner"
	| "claimSecretHash"
	| "votes"
	| "voteCounts"
	| "users"
	| "votesToSkip"
	| "temporaryPlaybackSpeed"
	| "playbackPreparation"
> & { _playbackStart: Dayjs | null };

/** Only these fields are persisted in permanent-room storage rows. */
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

export type RoomDirtyProp = keyof RoomStateSyncable | "userRoles";

export const syncableProps: (keyof RoomStateSyncable)[] = [
	"bookmarkSource",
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

export const storableProps: (keyof RoomStateStorable)[] = [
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
	"hasPassword",
];

export const persistentSettings: (keyof RoomStatePersistable & RoomDirtyProp)[] = [
	"title",
	"description",
	"visibility",
	"queueMode",
	"autoSkipSegmentCategories",
	"grants",
	"userRoles",
	"restoreQueueBehavior",
	"enableVoteSkip",
	"bufferGateMode",
	"danmakuSource",
];

export const clockProps: RoomDirtyProp[] = [
	"currentSource",
	"isPlaying",
	"playbackSpeed",
	"playbackPosition",
];
export const queueStructureCheckpointProps: RoomDirtyProp[] = [
	"queue",
	"currentSource",
	"prevQueue",
];
export const playbackCheckpointProps: RoomDirtyProp[] = ["isPlaying", "playbackPosition"];
export const redisProps = new Set<string>([...storableProps, "hasOwner"]);

export interface RoomProjectionSource extends RoomState, RoomStateSyncable {
	_playbackStart: Dayjs | null;
	bufferingGateHeld: boolean;
	realPlaybackPosition: number;
	playbackPositionAt(now: number): number;
	playbackClock(): { playbackPosition: number; serverTime: number };
	queueSnapshot(): QueueItem[] | null;
	temporaryPlaybackPreviousSpeed(): number | null;
}

/**
 * Derive a stable fingerprint for a permanent room's current VOD item. Queue checkpoints
 * rewrite `startAt`, so only room name, service, and video id participate.
 */
export function computeBookmarkFingerprint(
	roomName: string,
	isTemporary: boolean,
	video: QueueItem | null,
): string | null {
	if (isTemporary || !video?.id || video.isLive) {
		return null;
	}
	return createHash("sha256")
		.update(JSON.stringify([roomName.toLowerCase(), video.service, video.id]))
		.digest("hex");
}

/** Snapshot the current playing item (at its live position) followed by remaining queued items. */
export function buildQueueSnapshot(source: {
	currentSource: QueueItem | null;
	queue: VideoQueue;
	prevQueue: QueueItem[] | null;
	realPlaybackPosition: number;
}): QueueItem[] | null {
	const items = source.queue.items.map(item => ({ ...item }));
	if (source.currentSource) {
		items.unshift({ ...source.currentSource, startAt: source.realPlaybackPosition });
	}
	if (items.length > 0) {
		return items;
	}
	return source.prevQueue?.map(item => ({ ...item })) ?? null;
}

/** Serialize the room's storable projection for Redis snapshots. */
export function serializeRoomState(source: RoomProjectionSource): string {
	const state: RoomStateStorable = _.pick(source, ...storableProps);
	// Always anchor the live playback position at snapshot time so a process crash never loses
	// playback progress since the previous pause or seek.
	const now = dayjs();
	state.playbackPosition = source.playbackPositionAt(now.valueOf());
	if (source.isPlaying) {
		state._playbackStart = now;
	}
	if (source.bufferingGateHeld) {
		// Preserve playback intent through a crash without persisting the transient hold.
		state.resumeOnNextJoin = true;
	}
	const previousSpeed = source.temporaryPlaybackPreviousSpeed();
	if (previousSpeed !== null) {
		// A crash/restart must never turn a held gesture into a permanent speed setting.
		state.playbackSpeed = previousSpeed;
		state._playbackStart = source.isPlaying ? now : null;
	}
	if (state.owner) {
		// The owner row includes password hash and salt; keep only the id in Redis.
		state.owner = { id: state.owner.id } as typeof state.owner;
	}
	state.hasPassword = source.hasPassword;

	return JSON.stringify(state, replacer);
}

/** Build the full client-syncable room state snapshot. */
export function buildSyncableState(source: RoomProjectionSource): RoomStateSyncable {
	const sync = _.pick(source, syncableProps);
	sync.playbackPosition = source.realPlaybackPosition;
	return sync;
}

/** Compute the subset of dirty fields that must be persisted to the permanent-room database row. */
export function buildPersistentChanges(
	source: RoomProjectionSource,
	dirty: Set<RoomDirtyProp>,
): Partial<RoomStatePersistable> {
	if (source.isTemporary) {
		return {};
	}
	const settings: Partial<RoomStatePersistable> = _.pick(
		source,
		persistentSettings.filter(prop => dirty.has(prop)),
	);
	if (dirty.has("grants")) {
		settings.permissionsRevision = source.permissionsRevision;
	}
	if (dirty.has("hasOwner")) {
		settings.owner = source.owner;
	}
	if (queueStructureCheckpointProps.some(prop => dirty.has(prop))) {
		settings.prevQueue = source.queueSnapshot();
	}
	return settings;
}

/** Build an incremental `sync` broadcast message for the dirty fields in one checkpoint. */
export function buildDirtySyncMessage(
	source: RoomProjectionSource,
	dirty: Set<RoomDirtyProp>,
	settings: Partial<RoomStatePersistable>,
): ServerMessageSync | null {
	const props = syncableProps.filter(prop => dirty.has(prop));
	if (props.length === 0) {
		return null;
	}
	const values: Partial<RoomStateSyncable> = Object.fromEntries(
		props.map(prop => [prop, source[prop]]),
	);
	const { queue, grants, voteCounts, votesToSkip, ...changes } = values;
	const msg: ServerMessageSync = { action: "sync", ...changes };
	if (dirty.has("currentSource") || dirty.has("isTemporary")) {
		msg.bookmarkSource = source.bookmarkSource;
	}
	if (clockProps.some(prop => dirty.has(prop))) {
		Object.assign(msg, source.playbackClock());
	}
	if (queue) {
		msg.queue = queue.items;
		if (!source.isTemporary) {
			msg.queue =
				queue.length && settings.prevQueue ? settings.prevQueue.slice(-queue.length) : [];
		}
	}
	if (grants) {
		msg.grants = grants.toJSON();
	}
	if (voteCounts) {
		msg.voteCounts = [...voteCounts];
	}
	if (votesToSkip) {
		msg.votesToSkip = [...votesToSkip];
	}
	if (msg.currentSource) {
		msg.currentSource = { ...msg.currentSource };
	}
	if (msg.playbackPreparation) {
		msg.playbackPreparation = { ...msg.playbackPreparation };
	}
	return msg;
}
