import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateCurrentPosition } from "ott-common/timestamp";
import type { ServerMessageSync } from "ott-common/models/messages";
import type { QueueItem } from "ott-common/models/video";
import { attachServerClock, createTestPinia, useAppStore, useRoomStore } from "@/store";
import {
	getServerClockOffsetMs,
	noteLatencySample,
	resetLatencySamples,
} from "@/util/connection-latency";

describe("room store clock anchor", () => {
	const video = { service: "youtube", id: "video1" };

	beforeEach(() => {
		// The monotonic clock moves with the wall clock here. With only `Date` faked, every
		// advance looks like a system clock step and the measured offset is (rightly) dropped.
		vi.useFakeTimers({
			toFake: [
				"setTimeout",
				"clearTimeout",
				"setInterval",
				"clearInterval",
				"Date",
				"performance",
			],
		});
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		resetLatencySamples();
	});

	afterEach(() => {
		vi.useRealTimers();
		resetLatencySamples();
	});

	let roomStore: ReturnType<typeof useRoomStore>;
	let appStore: ReturnType<typeof useAppStore>;

	function newStores() {
		createTestPinia();
		roomStore = useRoomStore();
		appStore = useAppStore();
	}

	/** What the room view shows as the room's current position. */
	function roomPosition(): number {
		const room = roomStore;
		return room.isPlaying
			? calculateCurrentPosition(
					room.playbackStartTime,
					new Date(),
					room.playbackPosition,
					room.playbackSpeed,
				)
			: room.playbackPosition;
	}

	async function playFrom(position: number) {
		await roomStore.sync({
			action: "sync",
			currentSource: video,
			isPlaying: true,
			playbackPosition: position,
		} as ServerMessageSync);
	}

	it("keeps the clock when a metadata-only currentSource arrives", async () => {
		newStores();
		await playFrom(100);
		vi.advanceTimersByTime(600_000);
		expect(roomPosition()).toBeCloseTo(700, 0);

		// The server publishes a subtitle change for the same video without a position; the
		// client used to re-anchor its clock around the old position and jump back to 100.
		await roomStore.sync({
			action: "sync",
			currentSource: { ...video, subtitleUrl: "https://example.com/subs.vtt" },
		} as ServerMessageSync);

		expect(roomPosition()).toBeCloseTo(700, 0);
	});

	it("preserves buffered ranges and duration across subtitle changes but resets for a new media request", async () => {
		newStores();
		const currentSource: QueueItem = {
			service: "direct",
			id: "https://media.example/one.mp4",
		};
		await roomStore.sync({ action: "sync", currentSource });
		appStore.setPlaybackBuffer(81);
		appStore.setPlaybackBufferSpans({ length: 2 } as unknown as TimeRanges);
		appStore.setPlaybackDuration(58);
		await roomStore.sync({
			action: "sync",
			currentSource: {
				...currentSource,
				subtitleUrl: "https://media.example/ass.ass",
				length: 58,
			},
		});
		expect(appStore.playerBufferPercent).toBe(81);
		expect(appStore.playerBufferSpans?.length).toBe(2);
		expect(appStore.playerDuration).toBe(58);
		await roomStore.sync({
			action: "sync",
			currentSource: { ...currentSource, mediaAccess: { referrerPolicy: "no-referrer" } },
		});
		expect(appStore.playerBufferPercent).toBeNull();
		expect(appStore.playerBufferSpans).toBeNull();
		expect(appStore.playerDuration).toBeNull();
	});

	it("re-anchors when the message actually switches to another video", async () => {
		newStores();
		await playFrom(100);
		vi.advanceTimersByTime(600_000);

		await roomStore.sync({
			action: "sync",
			currentSource: { service: "youtube", id: "video2" },
		} as ServerMessageSync);

		// The old video's position cannot describe the new one; the clock restarts at it.
		expect(roomPosition()).toBeCloseTo(100, 0);
	});

	describe("with a measured clock offset", () => {
		/** A server whose clock is `skewMs` ahead of ours, measured with a clean round trip. */
		function measureClock(skewMs: number, at = Date.now()) {
			noteLatencySample(0, at, skewMs);
		}

		async function syncPosition(serverTime: number) {
			await roomStore.sync({
				action: "sync",
				currentSource: video,
				isPlaying: true,
				playbackPosition: 100,
				playbackSpeed: 2,
				serverTime,
			} as ServerMessageSync);
		}

		it("anchors the carried position at the instant the server sampled it", async () => {
			newStores();
			measureClock(0);
			// The message was sampled 800 ms ago; speed 2 means the room moved 1.6 s since.
			await syncPosition(Date.now() - 800);

			expect(roomPosition()).toBeCloseTo(101.6, 2);
		});

		it("arrives at the same anchor when the message is read late", async () => {
			newStores();
			measureClock(0);
			vi.advanceTimersByTime(500);
			await syncPosition(Date.now() - 800);

			// Reading it half a second late must not shift the clock by half a second: the
			// message says when its position was sampled, not when it was delivered.
			expect(roomPosition()).toBeCloseTo(101.6, 2);
		});

		it("places a server clock that runs ahead of ours on our clock", async () => {
			newStores();
			const skew = 60_000;
			measureClock(skew);
			await syncPosition(Date.now() + skew - 800);

			expect(roomPosition()).toBeCloseTo(101.6, 2);
		});

		it("falls back to the arrival anchor while no offset is known", async () => {
			newStores();
			expect(getServerClockOffsetMs()).toBeNull();
			// A legacy server sends no server time; nothing about this may change.
			await syncPosition(Date.now() - 800);

			expect(roomPosition()).toBeCloseTo(100, 2);
		});

		it("repairs a cold join when the offset arrives after the sync", async () => {
			newStores();
			const detach = attachServerClock(roomStore);
			try {
				// The join's syncs are processed before the first pong, so the position was
				// anchored at arrival; nothing would ever repair that on its own.
				await syncPosition(Date.now() - 800);
				expect(roomPosition()).toBeCloseTo(100, 2);

				measureClock(0);

				expect(roomPosition()).toBeCloseTo(101.6, 2);
			} finally {
				detach();
			}
		});

		it("keeps compensating through the offset samples the connection keeps taking", async () => {
			newStores();
			const detach = attachServerClock(roomStore);
			try {
				measureClock(0);
				await syncPosition(Date.now() - 800);
				expect(roomPosition()).toBeCloseTo(101.6, 2);

				// A later sample with a worse round trip must not drag the anchor backwards.
				noteLatencySample(400, Date.now(), 0);
				expect(roomPosition()).toBeCloseTo(101.6, 2);
			} finally {
				detach();
			}
		});

		it("stops listening when the subscription is removed", async () => {
			newStores();
			const detach = attachServerClock(roomStore);
			detach();
			await syncPosition(Date.now() - 800);
			measureClock(0);

			expect(roomPosition()).toBeCloseTo(100, 2);
		});
	});
});
