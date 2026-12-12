import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	installMediaSession,
	type MediaSessionMetadata,
	type MediaSessionPositionState,
} from "@/util/media-session";

describe("media session integration", () => {
	let metadataWrites: unknown[];
	let playbackStateWrites: MediaSessionPlaybackState[];
	let setPositionState: ReturnType<typeof vi.fn>;
	let setActionHandler: ReturnType<typeof vi.fn>;
	let originalMediaSession: PropertyDescriptor | undefined;

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(10_000);
		metadataWrites = [];
		playbackStateWrites = [];
		setPositionState = vi.fn();
		setActionHandler = vi.fn();

		originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");

		const mockSession = {
			set metadata(value: unknown) {
				metadataWrites.push(value);
			},
			set playbackState(value: MediaSessionPlaybackState) {
				playbackStateWrites.push(value);
			},
			setActionHandler,
			setPositionState,
		};
		Object.defineProperty(navigator, "mediaSession", {
			configurable: true,
			value: mockSession,
		});
		vi.stubGlobal(
			"MediaMetadata",
			class MockMediaMetadata {
				constructor(public init: MediaMetadataInit) {}
			},
		);
	});

	afterEach(() => {
		if (originalMediaSession) {
			Object.defineProperty(navigator, "mediaSession", originalMediaSession);
		} else {
			Reflect.deleteProperty(navigator, "mediaSession");
		}
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("writes MediaMetadata and playbackState only when they change while still updating position", () => {
		let metadata: MediaSessionMetadata | null = {
			title: "Episode 4",
			artist: "Room blue",
			artwork: "https://cdn.example/thumb.jpg",
		};
		let playbackState: MediaSessionPlaybackState = "playing";
		let position: MediaSessionPositionState = {
			duration: 1450,
			position: 100,
			playbackRate: 1,
		};

		const handle = installMediaSession({
			getMetadata: () => metadata,
			getPlaybackState: () => playbackState,
			getPositionState: () => position,
			onPlay: vi.fn(),
			onPause: vi.fn(),
			onSeekTo: vi.fn(),
		});

		handle.update(true);
		expect(metadataWrites).toHaveLength(1);
		expect(playbackStateWrites).toEqual(["playing"]);
		expect(setPositionState).toHaveBeenCalledTimes(1);

		// Repeated 1s ticks with unchanged metadata and state only refresh position.
		for (let i = 1; i <= 5; i++) {
			position = { ...position, position: 100 + i };
			vi.advanceTimersByTime(1000);
			handle.update();
		}
		expect(metadataWrites).toHaveLength(1);
		expect(playbackStateWrites).toEqual(["playing"]);
		expect(setPositionState).toHaveBeenCalledTimes(6);

		// A state change writes playbackState without rebuilding MediaMetadata.
		playbackState = "paused";
		handle.update(true);
		expect(metadataWrites).toHaveLength(1);
		expect(playbackStateWrites).toEqual(["playing", "paused"]);

		// Switching episodes rebuilds MediaMetadata once.
		metadata = {
			title: "Episode 5",
			artist: "Room blue",
			artwork: "https://cdn.example/thumb5.jpg",
		};
		handle.update(true);
		expect(metadataWrites).toHaveLength(2);

		// Clearing metadata writes null once and does not repeat it.
		metadata = null;
		handle.update(true);
		vi.advanceTimersByTime(1000);
		handle.update();
		expect(metadataWrites).toHaveLength(3);
		expect(metadataWrites[2]).toBeNull();

		handle.dispose();
	});
});
