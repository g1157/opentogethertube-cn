import type { Mutex } from "@divine/synchronization";
import _ from "lodash";
import { POSITION_CHECKPOINT_MS } from "ott-common/constants.js";
import type { QueueItem } from "ott-common/models/video.js";
import type winston from "winston";
import { conf } from "./ott-config.js";
import { redisClient } from "./redisclient.js";
import { temporaryPasswordKey } from "./room-password.js";
import storage from "./storage.js";

export const PREV_QUEUE_SAVE_DELAY_MS = 30_000;
export const REDIS_SAVE_DELAY_MS = 5000;

export interface RoomPersistenceHost {
	readonly name: string;
	readonly isTemporary: boolean;
	readonly passwordHash: string | null;
	readonly syncLock: Mutex;
	readonly log: winston.Logger;
	serializeState(): string;
	queueSnapshot(): QueueItem[] | null;
}

/** Deterministic content signature for queue snapshot deduplication. */
export function serializeQueueSignature(snapshot: QueueItem[] | null): string {
	return JSON.stringify(snapshot);
}

/**
 * Coordinates debounced Redis state snapshots and deduplicated permanent-room `prevQueue`
 * checkpoints so identical playback snapshots do not amplify database writes.
 */
export class RoomPersistenceCoordinator {
	public retryRedisSave = false;
	/**
	 * When the Redis snapshot last captured the playback position. A room that just plays
	 * never dirties a storable field, so without this checkpoint the only snapshot was the
	 * one from the last pause or seek and a crash lost everything since.
	 */
	public lastPositionCheckpoint = 0;
	public playbackSavePending = false;
	private lastPersistedQueueSignature: string | null = null;

	constructor(private readonly host: RoomPersistenceHost) {}

	public recordPersistedQueue(snapshot: QueueItem[] | null): void {
		this.lastPersistedQueueSignature = serializeQueueSignature(snapshot);
	}

	public scheduleRedisSave(): void {
		this.saveStateToRedisDebounced();
	}

	public checkpointIfDue(isPlaying: boolean, now = Date.now()): void {
		if (
			this.retryRedisSave ||
			(isPlaying && now - this.lastPositionCheckpoint >= POSITION_CHECKPOINT_MS)
		) {
			this.retryRedisSave = false;
			this.lastPositionCheckpoint = now;
			this.saveStateToRedisDebounced();
		}
	}

	public readonly saveStateToRedisDebounced = _.debounce(
		async () => {
			try {
				this.host.log.debug("saving full state in redis");
				const expireAfter = conf.get("room.expire_after");
				await redisClient.set(
					`room:${this.host.name.toLowerCase()}`,
					this.host.serializeState(),
					{
						EX: expireAfter,
					},
				);
				if (this.host.isTemporary && this.host.passwordHash) {
					await redisClient.set(
						temporaryPasswordKey(this.host.name),
						this.host.passwordHash,
						{
							EX: expireAfter,
						},
					);
				}
				this.retryRedisSave = false;
			} catch (error) {
				this.retryRedisSave = true;
				this.host.log.error(`Background room state save failed: ${error}`);
			}
		},
		REDIS_SAVE_DELAY_MS,
		{ maxWait: REDIS_SAVE_DELAY_MS },
	);

	/**
	 * Debounced Postgres checkpoint for playback-only updates (play/pause/seek) so hot
	 * playback controls do not hit Postgres on every request. Queue/source mutations and
	 * room unload still persist synchronously.
	 */
	public readonly savePrevQueueToStorageDebounced = _.debounce(
		async (): Promise<void> => {
			// Take the snapshot inside the same lock as queue edits and the final unload save.
			await this.host.syncLock.protect(async () => {
				if (!this.playbackSavePending || this.host.isTemporary) {
					return;
				}
				const snapshot = this.host.queueSnapshot();
				const signature = serializeQueueSignature(snapshot);
				if (signature === this.lastPersistedQueueSignature) {
					this.playbackSavePending = false;
					return;
				}
				try {
					const saved = await storage.updateRoom({
						name: this.host.name,
						prevQueue: snapshot,
					});
					if (!saved) {
						throw new Error("Failed to persist playback position");
					}
					this.lastPersistedQueueSignature = signature;
					this.playbackSavePending = false;
				} catch (error) {
					this.host.log.error(`Background prevQueue checkpoint failed: ${error}`);
					if (this.playbackSavePending) {
						this.savePrevQueueToStorageDebounced();
					}
				}
			});
		},
		PREV_QUEUE_SAVE_DELAY_MS,
		{ maxWait: PREV_QUEUE_SAVE_DELAY_MS },
	);

	public schedulePlaybackSave(): void {
		this.playbackSavePending = true;
		this.savePrevQueueToStorageDebounced();
	}

	public cancelPlaybackSave(): void {
		this.playbackSavePending = false;
		this.savePrevQueueToStorageDebounced.cancel();
	}

	public async flushRedisSave(): Promise<void> {
		if (this.retryRedisSave) {
			this.saveStateToRedisDebounced();
		}
		await this.saveStateToRedisDebounced.flush();
	}

	public cancelPendingPersistence(): void {
		this.saveStateToRedisDebounced.cancel();
		this.cancelPlaybackSave();
	}

	public dispose(): void {
		this.cancelPendingPersistence();
	}
}
