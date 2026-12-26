import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerMessageSync } from "ott-common/models/messages";
import type { QueueItem } from "ott-common/models/video";
import { OttRoomConnectionMock } from "@/plugins/connection";
import { useRoomStore } from "@/store";
import { useRoomPlaybackController } from "@/components/composables/room-playback-controller";
import type { MediaPlayer, MediaPlayerV2 } from "@/components/composables/media-player";
import type { RoomApi } from "@/util/roomapi";

describe("useRoomPlaybackController onSyncMsg race guard", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function setup() {
		const pinia = createPinia();
		setActivePinia(pinia);
		const roomStore = useRoomStore();
		const connection = new OttRoomConnectionMock();
		connection.connected.value = true;
		const hasRoomSync = ref(false);
		const currentSource = ref<QueueItem | null>(null);
		const statsVideoElement = ref<HTMLVideoElement | undefined>();
		const play = vi.fn<() => Promise<void>>(async () => undefined);
		const pause = vi.fn<() => Promise<void>>(async () => undefined);
		const setPosition = vi.fn();
		const getPosition = vi.fn(() => 0);

		const playerInstance = {
			supportsRateBend: false,
			play,
			pause,
			setVolume: vi.fn(),
			getPosition,
			setPosition,
			isCaptionsSupported: () => false,
			isQualitySupported: () => false,
			getAvailablePlaybackRates: () => [1],
		};

		const player: MediaPlayerV2 = {
			player: ref(playerInstance),
			apiReady: ref(true),
			playing: ref(false),
			isCaptionsSupported: ref(false),
			isPlayerPresent: () => true,
			checkForPlayer: (p): p is MediaPlayer => p !== null,
			setPlayer: vi.fn(),
			markApiReady: vi.fn(),
			play,
			pause,
			getPosition,
			setPosition,
			supportsRateBend: () => false,
			isSeeking: () => false,
			isRecovering: () => false,
		};

		const roomapi = {
			play: vi.fn(),
			pause: vi.fn(),
			seek: vi.fn(),
			skip: vi.fn(),
		} as unknown as RoomApi;

		let controller!: ReturnType<typeof useRoomPlaybackController>;
		const wrapper = mount(
			defineComponent({
				setup() {
					controller = useRoomPlaybackController({
						connection,
						roomapi,
						granted: () => true,
						hasRoomSync,
						currentSource,
						player,
						volume: { preparationFactor: ref(1) },
						statsVideoElement,
						setVideoControlsVisibility: vi.fn(),
						activateVideoControls: vi.fn(),
						rewriteUrlToRoomName: vi.fn(),
					});
					return () => null;
				},
			}),
			{ global: { plugins: [pinia] } },
		);

		return {
			wrapper,
			roomStore,
			hasRoomSync,
			currentSource,
			play,
			pause,
			setPosition,
			controller,
		};
	}

	it("lets a newer sync inherit an unfulfilled sourceChanged and explicitSeek from a superseded sync", async () => {
		const { wrapper, roomStore, currentSource, setPosition, pause, controller } = setup();
		const srcA: QueueItem = {
			service: "direct",
			id: "https://media.example/a.mp4",
			mime: "video/mp4",
			length: 600,
		};
		currentSource.value = srcA;
		roomStore.currentSource = srcA;
		roomStore.isPlaying = false;
		roomStore.playbackPosition = 42;

		// First sync carries a source change + explicit seek and yields at await nextTick().
		const firstMsg: ServerMessageSync = {
			action: "sync",
			name: "room-1",
			currentSource: srcA,
			playbackPosition: 42,
			seekId: 7,
			isPlaying: false,
		};
		// Second sync arrives immediately before nextTick resolves, with no seekId or currentSource.
		const secondMsg: ServerMessageSync = {
			action: "sync",
			isPlaying: false,
		};

		const p1 = controller.onSyncMsg(firstMsg);
		const p2 = controller.onSyncMsg(secondMsg);
		await Promise.all([p1, p2]);
		await nextTick();

		// The newer call inherited the sourceChanged/explicitSeek obligation and paused once.
		expect(pause).toHaveBeenCalledTimes(1);
		expect(setPosition).toHaveBeenCalledWith(42);
		wrapper.unmount();
	});

	it("waits for a passive room-sync seek before applying playback", async () => {
		const { wrapper, roomStore, currentSource, play, setPosition, controller } = setup();
		const srcA: QueueItem = {
			service: "direct",
			id: "https://media.example/a.mp4",
			mime: "video/mp4",
			length: 600,
		};
		currentSource.value = srcA;
		roomStore.currentSource = srcA;
		roomStore.isPlaying = true;
		roomStore.playbackPosition = 0;
		await controller.onSyncMsg({
			action: "sync",
			name: "room-1",
			currentSource: srcA,
			playbackPosition: 0,
			isPlaying: true,
		});
		await nextTick();
		play.mockClear();
		setPosition.mockClear();

		let resolveSeek!: () => void;
		setPosition.mockImplementationOnce(
			() =>
				new Promise<void>(resolve => {
					resolveSeek = resolve;
				}),
		);
		roomStore.isPlaying = true;
		roomStore.playbackPosition = 42;
		const pending = controller.onSyncMsg({
			action: "sync",
			playbackPosition: 42,
			isPlaying: true,
		});
		await vi.waitFor(() => expect(setPosition).toHaveBeenCalledWith(42));

		// play() must not start before the corrective seek has landed.
		expect(play).not.toHaveBeenCalled();
		resolveSeek();
		await pending;
		expect(play).toHaveBeenCalled();
		wrapper.unmount();
	});

	it("exits cleanly when superseded while awaiting pauseFirst applyIsPlaying()", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
		const { wrapper, roomStore, currentSource, play, pause, setPosition, controller } = setup();
		const srcA: QueueItem = {
			service: "direct",
			id: "https://media.example/a.mp4",
			mime: "video/mp4",
			length: 600,
		};
		currentSource.value = srcA;
		roomStore.currentSource = srcA;
		roomStore.isPlaying = true;
		roomStore.playbackPosition = 10;

		// Complete initial sync.
		await controller.onSyncMsg({
			action: "sync",
			name: "room-1",
			currentSource: srcA,
			playbackPosition: 10,
			isPlaying: true,
		});
		play.mockClear();
		pause.mockClear();
		setPosition.mockClear();

		let resolvePause!: () => void;
		pause.mockImplementationOnce(
			() =>
				new Promise<void>(resolve => {
					resolvePause = resolve;
				}),
		);

		roomStore.isPlaying = false;
		const p1 = controller.onSyncMsg({
			action: "sync",
			isPlaying: false,
			playbackPosition: 20,
			seekId: 9,
		});
		await vi.waitFor(() => expect(pause).toHaveBeenCalledTimes(1));

		// Newer sync arrives while p1 is suspended at await applyIsPlaying().
		roomStore.isPlaying = true;
		roomStore.playbackPosition = 35;
		const p2 = controller.onSyncMsg({
			action: "sync",
			isPlaying: true,
			playbackPosition: 35,
		});
		await p2;

		// Now let p1's pause resolve: p1 must exit without overwriting p2's play state or position.
		resolvePause();
		await p1;

		expect(play).toHaveBeenCalled();
		expect(setPosition).toHaveBeenCalledWith(35);
		wrapper.unmount();
	});
});
