import { Mutex } from "@divine/synchronization";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "ott-common/models/video.js";
import { getLogger } from "../../logger.js";
import { buildClients, redisClient } from "../../redisclient.js";
import {
	PREV_QUEUE_SAVE_DELAY_MS,
	REDIS_SAVE_DELAY_MS,
	RoomPersistenceCoordinator,
	type RoomPersistenceHost,
} from "../../room-persistence.js";
import storage from "../../storage.js";

function createCoordinator(initialSnapshot: QueueItem[] | null = null) {
	let snapshot = initialSnapshot;
	let isTemporary = false;
	let passwordHash: string | null = null;
	const host: RoomPersistenceHost = {
		name: "persist-test",
		get isTemporary() {
			return isTemporary;
		},
		get passwordHash() {
			return passwordHash;
		},
		syncLock: new Mutex(),
		log: getLogger("test/room-persistence"),
		serializeState: () => JSON.stringify({ name: "persist-test", snapshot }),
		queueSnapshot: () => snapshot,
	};
	const coordinator = new RoomPersistenceCoordinator(host);
	return {
		coordinator,
		setSnapshot: (next: QueueItem[] | null) => {
			snapshot = next;
		},
		setTemporary: (value: boolean) => {
			isTemporary = value;
		},
		setPasswordHash: (value: string | null) => {
			passwordHash = value;
		},
	};
}

describe("RoomPersistenceCoordinator", () => {
	beforeAll(async () => {
		await buildClients();
	});

	beforeEach(() => {
		vi.useFakeTimers();
		vi.spyOn(storage, "updateRoom").mockResolvedValue(true);
		vi.spyOn(redisClient, "set").mockResolvedValue("OK");
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("skips redundant storage.updateRoom writes when the prevQueue snapshot is unchanged", async () => {
		const item: QueueItem = { service: "direct", id: "v1", length: 120, startAt: 10 };
		const { coordinator } = createCoordinator([item]);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(1);
		expect(coordinator.playbackSavePending).toBe(false);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(1);
		expect(coordinator.playbackSavePending).toBe(false);
	});

	it("writes once when position or queue changes and updates the persisted signature", async () => {
		const { coordinator, setSnapshot } = createCoordinator([
			{ service: "direct", id: "v1", length: 120, startAt: 10 },
		]);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(1);

		setSnapshot([{ service: "direct", id: "v1", length: 120, startAt: 25 }]);
		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(2);
		expect(storage.updateRoom).toHaveBeenLastCalledWith({
			name: "persist-test",
			prevQueue: [{ service: "direct", id: "v1", length: 120, startAt: 25 }],
		});

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(2);
	});

	it("retries on transient DB failure without advancing the signature", async () => {
		const snapshot: QueueItem[] = [{ service: "direct", id: "v1", length: 120, startAt: 42 }];
		const { coordinator } = createCoordinator(snapshot);
		vi.mocked(storage.updateRoom)
			.mockResolvedValueOnce(false)
			.mockRejectedValueOnce(new Error("db unavailable"))
			.mockResolvedValueOnce(true);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(1);
		expect(coordinator.playbackSavePending).toBe(true);

		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(2);
		expect(coordinator.playbackSavePending).toBe(true);

		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(3);
		expect(coordinator.playbackSavePending).toBe(false);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(3);
	});

	it("suppresses pending Redis and prevQueue saves on cancelPendingPersistence and dispose", async () => {
		const { coordinator } = createCoordinator([
			{ service: "direct", id: "v1", length: 120, startAt: 5 },
		]);

		coordinator.scheduleRedisSave();
		coordinator.schedulePlaybackSave();
		coordinator.cancelPendingPersistence();

		await vi.advanceTimersByTimeAsync(Math.max(REDIS_SAVE_DELAY_MS, PREV_QUEUE_SAVE_DELAY_MS));
		expect(redisClient.set).not.toHaveBeenCalled();
		expect(storage.updateRoom).not.toHaveBeenCalled();
		expect(coordinator.playbackSavePending).toBe(false);

		coordinator.scheduleRedisSave();
		coordinator.schedulePlaybackSave();
		coordinator.dispose();

		await vi.advanceTimersByTimeAsync(Math.max(REDIS_SAVE_DELAY_MS, PREV_QUEUE_SAVE_DELAY_MS));
		expect(redisClient.set).not.toHaveBeenCalled();
		expect(storage.updateRoom).not.toHaveBeenCalled();
		expect(coordinator.playbackSavePending).toBe(false);
	});

	it("skips a later identical debounced checkpoint after recordPersistedQueue", async () => {
		const snapshot: QueueItem[] = [
			{ service: "direct", id: "v1", length: 120, startAt: 15 },
			{ service: "direct", id: "v2", length: 90 },
		];
		const { coordinator, setSnapshot } = createCoordinator(snapshot);
		coordinator.recordPersistedQueue(snapshot);

		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).not.toHaveBeenCalled();
		expect(coordinator.playbackSavePending).toBe(false);

		setSnapshot([{ service: "direct", id: "v1", length: 120, startAt: 16 }, snapshot[1]]);
		coordinator.schedulePlaybackSave();
		await vi.advanceTimersByTimeAsync(PREV_QUEUE_SAVE_DELAY_MS);
		expect(storage.updateRoom).toHaveBeenCalledTimes(1);
	});
});
