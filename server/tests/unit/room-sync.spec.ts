import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { replacer } from "ott-common/serialize.js";
import { buildClients, redisClient } from "../../redisclient.js";
import { Room } from "../../room.js";
import storage from "../../storage.js";

describe("incremental room synchronization", () => {
	let room: Room;

	beforeAll(async () => {
		await buildClients();
	});

	beforeEach(() => {
		vi.useFakeTimers();
		room = new Room({ name: "incremental-sync", isTemporary: true });
		room.cancelPendingPersistence();
		room._dirty.clear();
		vi.spyOn(room, "publish").mockResolvedValue();
		vi.spyOn(storage, "updateRoom").mockResolvedValue(true);
	});

	afterEach(async () => {
		room.cancelPendingPersistence();
		vi.restoreAllMocks();
		vi.useRealTimers();
		await redisClient.del("room:incremental-sync");
	});

	it("skips unrelated vote aggregation and permanent queue snapshots on a temporary seek", async () => {
		const votes = vi.spyOn(room, "voteCounts", "get");
		const snapshot = vi.spyOn(room, "queueSnapshot");
		room.playbackPosition = 30;
		await room.sync();
		expect(votes).not.toHaveBeenCalled();
		expect(snapshot).not.toHaveBeenCalled();
		expect(storage.updateRoom).not.toHaveBeenCalled();
		expect(room.publish).toHaveBeenCalledExactlyOnceWith({
			action: "sync",
			playbackPosition: 30,
			serverTime: Date.now(),
		});
	});

	it("publishes bookmark identity on promotion, metadata changes and source removal", async () => {
		room.currentSource = { service: "direct", id: "first", length: 300 };
		await room.sync();
		expect(room.publish).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkSource: null }),
		);
		vi.spyOn(storage, "saveRoom").mockResolvedValue(true);
		vi.spyOn(storage, "listNotes").mockResolvedValue([]);
		await room.promote();
		const source = room.syncableState().bookmarkSource;
		expect(source).toHaveLength(64);
		expect(room.publish).toHaveBeenCalledWith(
			expect.objectContaining({ isTemporary: false, bookmarkSource: source }),
		);
		room.currentSource = { ...room.currentSource, length: 290 };
		await room.sync();
		expect(room.publish).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkSource: source }),
		);
		expect(JSON.parse(room.serializeState())).not.toHaveProperty("bookmarkSource");
		room.currentSource = null;
		await room.sync();
		expect(room.publish).toHaveBeenLastCalledWith(
			expect.objectContaining({ currentSource: null, bookmarkSource: null }),
		);
	});

	it("does not broadcast a content-free message for a private checkpoint", async () => {
		room._dirty.add("userRoles");
		await room.sync();
		await room.saveStateToRedisDebounced.flush();
		expect(await redisClient.get("room:incremental-sync")).not.toBeNull();
		expect(room.publish).not.toHaveBeenCalled();
	});

	it("samples only the requested public counts", async () => {
		room.votes.set("one", new Set(["first", "second"]));
		room._dirty.add("voteCounts");
		await room.sync();
		const sent = JSON.stringify(vi.mocked(room.publish).mock.calls[0][0], replacer);
		expect(JSON.parse(sent)).toEqual({ action: "sync", voteCounts: [["one", 2]] });
	});

	it("flushes changes while edits arrive faster than the trailing delay", async () => {
		for (let index = 0; index < 5; index++) {
			room.playbackPosition = index;
			await vi.advanceTimersByTimeAsync(25);
		}
		expect(room.publish).toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(50);
		expect(room.publish).toHaveBeenLastCalledWith(
			expect.objectContaining({ playbackPosition: 4 }),
		);
	});

	it("writes a checkpoint during sustained playback changes", async () => {
		for (let index = 0; index < 6; index++) {
			room.playbackPosition = index;
			await vi.advanceTimersByTimeAsync(1000);
		}
		const saved = await redisClient.get("room:incremental-sync");
		expect(saved).not.toBeNull();
		expect(JSON.parse(saved!).playbackPosition).toBeGreaterThanOrEqual(4);
	});

	it("retries a failed Redis snapshot on an idle paused room without rebroadcasting", async () => {
		vi.spyOn(redisClient, "set").mockRejectedValueOnce(new Error("offline"));
		room.playbackPosition = 17;
		await room.sync();
		await room.saveStateToRedisDebounced.flush();
		expect(await redisClient.get("room:incremental-sync")).toBeNull();
		await room.update();
		await room.saveStateToRedisDebounced.flush();
		const saved = await redisClient.get("room:incremental-sync");
		expect(saved).not.toBeNull();
		expect(JSON.parse(saved!).playbackPosition).toBe(17);
		expect(room.publish).toHaveBeenCalledOnce();
	});

	it("does not mix later source or queue edits into a pending permanent checkpoint", async () => {
		room.isTemporary = false;
		room.currentSource = { service: "direct", id: "first", length: 300 };
		await room.queue.enqueue({ service: "direct", id: "second" });
		vi.mocked(storage.updateRoom).mockImplementationOnce(async () => {
			room.currentSource!.length = 123;
			await room.queue.enqueue({ service: "direct", id: "third" });
			return true;
		});
		await room.sync();
		const sent = JSON.parse(JSON.stringify(vi.mocked(room.publish).mock.calls[0][0]));
		expect(sent.currentSource.length).toBe(300);
		expect(sent.queue.map((item: { id: string }) => item.id)).toEqual(["second"]);
		expect(room._dirty.has("queue")).toBe(true);
	});

	it("serializes a slow playback checkpoint before a newer queue snapshot", async () => {
		room.isTemporary = false;
		room.currentSource = { service: "direct", id: "first", length: 300 };
		await room.sync();
		room.playbackPosition = 42;
		await room.sync();
		let release!: () => void;
		const gate = new Promise<void>(resolve => {
			release = resolve;
		});
		const commits: string[][] = [];
		vi.mocked(storage.updateRoom).mockImplementation(async update => {
			const ids = update.prevQueue?.map(item => item.id) ?? [];
			if (ids.length === 1) {
				await gate;
			}
			commits.push(ids);
			return true;
		});
		const early = room.savePrevQueueToStorageDebounced.flush();
		await vi.advanceTimersByTimeAsync(0);
		await room.queue.enqueue({ service: "direct", id: "second" });
		const later = room.sync();
		await vi.advanceTimersByTimeAsync(0);
		release();
		await Promise.all([early, later]);
		expect(commits).toEqual([["first"], ["first", "second"]]);
	});

	it("checkpoints playback alongside settings and retries a failed background write", async () => {
		room.isTemporary = false;
		room.currentSource = { service: "direct", id: "first", length: 300 };
		await room.sync();
		room.title = "New title";
		room.playbackPosition = 42;
		await room.sync();
		vi.mocked(storage.updateRoom).mockClear().mockResolvedValueOnce(false);
		await room.savePrevQueueToStorageDebounced.flush();
		await room.savePrevQueueToStorageDebounced.flush();
		expect(storage.updateRoom).toHaveBeenCalledTimes(2);
		expect(storage.updateRoom).toHaveBeenLastCalledWith(
			expect.objectContaining({ prevQueue: [expect.objectContaining({ startAt: 42 })] }),
		);
	});

	it("reschedules throttledSync on subsequent edits after a failed sync", async () => {
		room.isTemporary = false;
		vi.mocked(storage.updateRoom).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		room.title = "First Attempt";
		await expect(room.sync()).rejects.toThrow("Failed to persist permanent room state");
		expect(room._dirty.has("title")).toBe(true);

		room.playbackPosition = 42;
		await vi.advanceTimersByTimeAsync(60);
		expect(storage.updateRoom).toHaveBeenCalledTimes(2);
		expect(room.publish).toHaveBeenCalledWith(
			expect.objectContaining({ title: "First Attempt", playbackPosition: 42 }),
		);
	});
});
