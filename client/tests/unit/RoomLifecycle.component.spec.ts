import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref, type Component } from "vue";
import type { QueueItem } from "ott-common/models/video";
import { PlayerStatus, Visibility } from "ott-common/models/types";
import { forgetRoom, listRecentRooms } from "@/util/recent-rooms";
import DirectPlayer from "@/components/players/DirectPlayer.vue";
import Room from "@/views/Room.vue";
import { OttSfx } from "@/plugins/sfx";
import { flush, mountComponent } from "./component-test-utils";

vi.mock("@/components/composables/media-audio-boost", () => ({
	useMediaAudioBoost: () => ({
		setBoost: vi.fn(),
		setEq: vi.fn(),
		resetFailedSetup: vi.fn(),
		hasActiveGraph: () => false,
	}),
}));

// The guest identity now arrives over the API and the room waits for it before connecting;
// without a stub the wait sits in its retry loop and the connection step is never reached.
vi.mock("@/common-http", () => ({
	API: {
		get: vi.fn(async () => ({ data: { token: "lifecycle-token" } })),
		post: vi.fn(),
		patch: vi.fn(),
		delete: vi.fn(),
	},
}));

describe("room connection lifecycle", () => {
	let page: ReturnType<typeof mountComponent> | undefined;

	beforeEach(() => {
		vi.useFakeTimers();
		const saved = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => saved.get(key) ?? null,
			setItem: (key: string, value: string) => saved.set(key, String(value)),
			removeItem: (key: string) => saved.delete(key),
			clear: () => saved.clear(),
		});
		vi.stubGlobal("matchMedia", () => ({
			matches: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
		}));
		vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
		vi.spyOn(OttSfx.prototype, "loadSfx").mockResolvedValue(undefined);
	});

	afterEach(() => {
		page?.wrapper.unmount();
		page = undefined;
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	async function mountRoom(
		options: { component?: Component; realPlayer?: boolean; realInvite?: boolean } = {},
	) {
		const mounted = mountComponent(options.component ?? Room, {
			global: {
				stubs: {
					OmniPlayer: !options.realPlayer,
					VideoControls: true,
					Chat: true,
					VideoQueue: true,
					AddPreview: true,
					UserList: true,
					RoomSettingsForm: true,
					ShareInvite: !options.realInvite,
					ClientSettingsDialog: true,
					RoomDisconnected: true,
					RestoreQueue: true,
					VoteSkip: true,
				},
			},
		});
		page = mounted;
		const connect = vi.spyOn(mounted.connection, "connect").mockImplementation(() => {
			mounted.connection.active.value = true;
		});
		const disconnect = vi.spyOn(mounted.connection, "disconnect").mockImplementation(() => {
			mounted.connection.active.value = false;
			mounted.connection.connected.value = false;
		});
		const addMessageHandler = vi.spyOn(mounted.connection, "addMessageHandler");
		mounted.router.currentRoute.value = mounted.router.resolve({
			name: "room",
			params: { roomId: "lifecycle-room" },
		}) as unknown as typeof mounted.router.currentRoute.value;
		await nextTick();
		return { ...mounted, connect, disconnect, addMessageHandler };
	}

	it("does not resurrect a forgotten visit for plain notes but follows bookmarks and privacy changes", async () => {
		localStorage.setItem("token", "available-token");
		const { connection } = await mountRoom();
		await flushPromises();
		connection.connected.value = true;
		connection.mockReceive({
			action: "sync",
			name: "lifecycle-room",
			isTemporary: false,
			currentSource: { service: "direct", id: "https://example.com/video.mp4", length: 60 },
			bookmarkSource: "film",
			visibility: Visibility.Unlisted,
			hasPassword: false,
		});
		await nextTick();
		expect(listRecentRooms()).toHaveLength(1);
		forgetRoom("lifecycle-room");
		const note = {
			id: 1,
			authorName: "guest",
			text: "hello",
			createdAt: new Date().toISOString(),
		};
		const payload = { action: "notes", maxNotes: 200, maxLength: 1000 } as const;
		connection.mockReceive({ ...payload, notes: [note] });
		await nextTick();
		expect(listRecentRooms()).toEqual([]);
		connection.mockReceive({
			...payload,
			notes: [
				note,
				{ ...note, id: 2, moment: { bookmark: { source: "film", position: 10 } } },
			],
		});
		await nextTick();
		expect(listRecentRooms()[0].position).toBe(10);
		connection.mockReceive({ action: "sync", hasPassword: true });
		await nextTick();
		expect(listRecentRooms()[0].position).toBeUndefined();
	});

	it("does not connect or register a sync handler when a token arrives after leaving", async () => {
		const { wrapper, miscStore, usersStore, connection, connect, addMessageHandler } =
			await mountRoom();
		expect(connect).not.toHaveBeenCalled();
		wrapper.unmount();

		usersStore.setAuthToken("late-token");
		await flush();
		await nextTick();
		miscStore.roomCreated({ name: "another-room" });
		await vi.advanceTimersByTimeAsync(1000);

		expect(connect).not.toHaveBeenCalled();
		expect(addMessageHandler).not.toHaveBeenCalledWith("sync", expect.any(Function));
		expect(connection.active.value).toBe(false);
	});

	it("cancels a pending room-created reconnect when the room unmounts", async () => {
		const { wrapper, miscStore, usersStore, connection, connect, disconnect } =
			await mountRoom();
		usersStore.setAuthToken("available-token");
		// The grant is shared between callers now, so the token reaches the room one microtask
		// later than a single direct dispatch would.
		await flushPromises();
		await flush();
		await nextTick();
		expect(connect).toHaveBeenCalledOnce();
		expect(connect).toHaveBeenCalledWith("lifecycle-room");

		miscStore.roomCreated({ name: "another-room" });
		expect(disconnect).toHaveBeenCalledOnce();
		wrapper.unmount();
		await vi.advanceTimersByTimeAsync(1000);

		expect(connect).toHaveBeenCalledOnce();
		expect(connection.active.value).toBe(false);
	});

	it("passes the measured landscape control height to the details overlay and hides the title", async () => {
		vi.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
		});
		localStorage.setItem("token", "available-token");
		const { wrapper, connection } = await mountRoom();
		await flushPromises();
		connection.connected.value = true;
		connection.mockReceive({
			action: "sync",
			name: "lifecycle-room",
			currentSource: {
				service: "direct",
				id: "https://example.com/video.mp4",
				title: "Film",
				length: 60,
			},
			isPlaying: false,
			playbackPosition: 0,
		});
		await flushPromises();
		const controls = wrapper.getComponent({ name: "VideoControls" });
		expect(wrapper.find('[data-cy="now-playing"]').exists()).toBe(true);
		controls.vm.$emit("resize", 76);
		controls.vm.$emit("show-stats");
		await nextTick();
		const container = wrapper.get(".video-subcontainer").element as HTMLElement;
		expect(container.style.getPropertyValue("--player-controls-height")).toBe("76px");
		expect(container.classList.contains("with-details")).toBe(true);
		expect(wrapper.find('[data-cy="now-playing"]').exists()).toBe(false);
	});

	it("docks portrait details below the video and moves them into native fullscreen", async () => {
		vi.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
		});
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query === "(max-width: 519px) and (orientation: portrait)",
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
		}));
		localStorage.setItem("token", "available-token");
		const { wrapper, appStore, connection } = await mountRoom();
		await flushPromises();
		connection.connected.value = true;
		connection.mockReceive({
			action: "sync",
			name: "lifecycle-room",
			currentSource: { service: "direct", id: "https://example.com/video.mp4", length: 60 },
			isPlaying: false,
			playbackPosition: 0,
		});
		await flushPromises();
		wrapper.getComponent({ name: "OmniPlayer" }).vm.$emit("show-stats");
		await nextTick();
		expect(wrapper.get(".video-subcontainer").classes()).not.toContain("with-details");
		expect(wrapper.find('[data-cy="now-playing"]').exists()).toBe(false);
		appStore.setFullscreen(true);
		await nextTick();
		expect(wrapper.get(".video-subcontainer").classes()).toContain("with-details");
		expect(wrapper.get(".video-subcontainer").classes()).toContain("player-fullscreen");
	});

	async function joinForInvite() {
		vi.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
		});
		localStorage.setItem("token", "available-token");
		const mounted = await mountRoom({ realInvite: true });
		await flushPromises();
		const { wrapper, appStore, connection } = mounted;
		appStore.shortUrl = "watch.example";
		expect(wrapper.get('[data-cy="room-header-invite"]').attributes("disabled")).toBeDefined();
		connection.connected.value = true;
		connection.mockReceive({
			action: "sync",
			name: "lifecycle-room",
			currentSource: null,
			isPlaying: false,
			playbackPosition: 0,
		});
		await flushPromises();
		return mounted;
	}

	it("keeps the manual invitation and preferences mounted when native fullscreen hides the header", async () => {
		const { wrapper, appStore } = await joinForInvite();
		appStore.setFullscreen(true);
		await nextTick();
		expect(wrapper.get(".room-header").isVisible()).toBe(false);
		expect(wrapper.findComponent({ name: "ClientSettingsDialog" }).exists()).toBe(true);
		wrapper.getComponent({ name: "VideoControls" }).vm.$emit("show-invite");
		await flushPromises();
		expect(wrapper.find(".video-subcontainer .room-invite-dialog").exists()).toBe(true);
		await wrapper.get('[data-cy="invite-close"]').trigger("click");
		await flushPromises();
		expect(appStore.fullscreen).toBe(true);
	});

	it("ignores a stale failed copy after the synchronized room changes", async () => {
		let fail!: () => void;
		const writeText = vi.fn(
			() =>
				new Promise<void>((_, reject) => {
					fail = () => reject(new Error("denied"));
				}),
		);
		vi.stubGlobal("navigator", { clipboard: { writeText }, userAgent: "", platform: "" });
		const { wrapper, roomStore } = await joinForInvite();
		await wrapper.get('[data-cy="room-header-invite"]').trigger("click");
		expect(writeText).toHaveBeenCalledExactlyOnceWith("https://watch.example/lifecycle-room");
		roomStore.name = "second-room";
		fail();
		await flushPromises();
		expect(document.querySelector(".room-invite-dialog")).toBeNull();
	});

	it("honors a cancelled system share and shows the manual link on a real failure", async () => {
		const share = vi
			.fn()
			.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
			.mockRejectedValueOnce(new Error("unavailable"));
		vi.stubGlobal("navigator", { share, userAgent: "", platform: "" });
		const { wrapper } = await joinForInvite();
		await wrapper.get('[data-cy="room-share"]').trigger("click");
		await flushPromises();
		expect(share).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				title: expect.any(String),
				text: expect.any(String),
				url: "https://watch.example/lifecycle-room",
			}),
		);
		expect(document.querySelector(".room-invite-dialog")).toBeNull();
		await wrapper.get('[data-cy="room-share"]').trigger("click");
		await flushPromises();
		expect(document.querySelector(".room-invite-dialog")).not.toBeNull();
	});

	it("clears a previous playback error when the fresh room snapshot is empty", async () => {
		vi.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
		});
		localStorage.setItem("token", "available-token");
		const { wrapper, appStore, connection } = await mountRoom({
			realPlayer: true,
		});
		appStore.setPlaybackStatus(PlayerStatus.error);
		appStore.setPlaybackBuffer(0.8);
		await flushPromises();
		connection.connected.value = true;
		connection.mockReceive({
			action: "sync",
			name: "lifecycle-room",
			currentSource: null,
			isPlaying: false,
			playbackPosition: 0,
		});
		await flushPromises();
		expect(wrapper.find('[data-cy="room-player-loading"]').exists()).toBe(false);
		expect(wrapper.find("video").exists()).toBe(false);
		expect(wrapper.find(".playback-error").exists()).toBe(false);
		expect(appStore.playerStatus).toBe(PlayerStatus.none);
		expect(appStore.playerBufferPercent).toBeNull();
	});

	it.each([true, false])(
		"waits for a fresh room sync on rejoin (saved token: %s)",
		async savedToken => {
			vi.useFakeTimers({
				toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
			});
			localStorage.setItem("token", savedToken ? "available-token" : "");
			const loadedUrls: string[] = [];
			const playedUrls: string[] = [];
			vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
				this: HTMLMediaElement,
			) {
				const url = this.getAttribute("src");
				if (url) {
					loadedUrls.push(url);
				}
				this.currentTime = 0;
			});
			vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
				this: HTMLMediaElement,
			) {
				playedUrls.push(this.getAttribute("src") ?? "");
				return Promise.resolve();
			});
			vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
			vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(600);
			vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
			const joined = ref(true);
			const session = defineComponent({
				setup: () => () => (joined.value ? h(Room) : null),
			});
			const { wrapper, usersStore, connection, connect } = await mountRoom({
				component: session,
				realPlayer: true,
			});
			usersStore.setAuthToken("available-token");
			await flushPromises();
			const previousVideo: QueueItem = {
				service: "direct",
				id: "https://media.example/previous-episode.mp4",
				mime: "video/mp4",
				length: 600,
			};
			const freshVideo: QueueItem = {
				...previousVideo,
				id: "https://media.example/fresh-episode.mp4",
			};
			async function fullSync(video: QueueItem, position: number) {
				connection.connected.value = true;
				connection.mockReceive({
					action: "sync",
					name: "lifecycle-room",
					currentSource: video,
					isPlaying: true,
					playbackPosition: position,
					playbackSpeed: 1,
				});
				await flushPromises();
				await nextTick();
				const element = wrapper.get("video");
				await element.trigger("loadedmetadata");
				await element.trigger("canplay");
				await flushPromises();
			}

			await fullSync(previousVideo, 120);
			expect(wrapper.findComponent(DirectPlayer).exists()).toBe(true);
			expect(loadedUrls).toContain(previousVideo.id);
			expect(playedUrls).toContain(previousVideo.id);
			const firstElement = wrapper.get("video").element;
			const loadCount = loadedUrls.length;
			connection.connected.value = false;
			await nextTick();
			expect(wrapper.get("video").element).toBe(firstElement);
			expect(loadedUrls).toHaveLength(loadCount);
			connection.connected.value = true;
			joined.value = false;
			await nextTick();
			expect(connection.connected.value).toBe(false);
			loadedUrls.length = 0;
			playedUrls.length = 0;

			// The shared store still describes the previous visit while the room changes remotely.
			joined.value = true;
			await nextTick();
			await flushPromises();
			await vi.advanceTimersByTimeAsync(1000);
			expect(connect).toHaveBeenCalledTimes(2);
			expect(connection.connected.value).toBe(false);
			expect.soft(loadedUrls).toEqual([]);
			expect.soft(playedUrls).toEqual([]);
			connection.mockReceive({ action: "sync", isPlaying: true, playbackPosition: 150 });
			await nextTick();
			expect(wrapper.find("video").exists()).toBe(false);
			expect(wrapper.find('[data-cy="room-player-loading"]').exists()).toBe(true);

			await fullSync(freshVideo, 310);
			const video = wrapper.get("video").element as HTMLVideoElement;
			expect(loadedUrls).toEqual([freshVideo.id]);
			expect(playedUrls).toContain(freshVideo.id);
			expect(video.currentTime).toBeGreaterThanOrEqual(310);
			expect(video.currentTime).toBeLessThan(312);
			expect(connection.sent.filter(message => message.action !== "status")).toEqual([]);
		},
		30_000,
	);

	it("does not blink MediaSession or issue a redundant play() on an internal seek-hold pause", async () => {
		vi.useFakeTimers({
			toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
		});
		localStorage.setItem("token", "available-token");
		const playbackStates: MediaSessionPlaybackState[] = [];
		const originalMediaSession = Object.getOwnPropertyDescriptor(navigator, "mediaSession");
		Object.defineProperty(navigator, "mediaSession", {
			configurable: true,
			value: {
				metadata: null,
				set playbackState(value: MediaSessionPlaybackState) {
					playbackStates.push(value);
				},
				setActionHandler: vi.fn(),
				setPositionState: vi.fn(),
			},
		});
		try {
			let mediaPaused = true;
			vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (
				this: HTMLMediaElement,
			) {
				mediaPaused = true;
				this.currentTime = 0;
			});
			const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => {
				mediaPaused = false;
				return Promise.resolve();
			});
			vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {
				mediaPaused = true;
			});
			vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(
				() => mediaPaused,
			);
			vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(600);
			vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);

			const { wrapper, usersStore, connection } = await mountRoom({
				realPlayer: true,
			});
			usersStore.setAuthToken("available-token");
			await flushPromises();
			connection.connected.value = true;
			connection.mockReceive({
				action: "sync",
				name: "lifecycle-room",
				currentSource: {
					service: "direct",
					id: "https://media.example/seek-hold.mp4",
					mime: "video/mp4",
					length: 600,
				},
				isPlaying: true,
				playbackPosition: 100,
				playbackSpeed: 1,
			});
			await flushPromises();
			await nextTick();
			const video = wrapper.get("video");
			await video.trigger("loadedmetadata");
			await video.trigger("canplay");
			await video.trigger("playing");
			await flushPromises();

			// Now simulate a room seek while playing: media-seek pauses the element and sets
			// currentTime, triggering a DOM pause event while player.isSeeking() is true.
			playSpy.mockClear();
			playbackStates.length = 0;
			connection.mockReceive({
				action: "sync",
				playbackPosition: 220,
				seekId: 1,
			});
			await flushPromises();
			await video.trigger("pause");
			await flushPromises();

			// Neither MediaSession nor video.play() should fire during the seek hold.
			expect(playbackStates).not.toContain("paused");
			expect(playSpy).not.toHaveBeenCalled();

			// Once the seek completes, ready resumes playback cleanly.
			await video.trigger("seeked");
			await flushPromises();
			expect(playSpy).toHaveBeenCalledOnce();
		} finally {
			if (originalMediaSession) {
				Object.defineProperty(navigator, "mediaSession", originalMediaSession);
			} else {
				Reflect.deleteProperty(navigator, "mediaSession");
			}
		}
	});
});
