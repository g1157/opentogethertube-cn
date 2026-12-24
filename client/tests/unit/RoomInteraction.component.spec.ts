import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import Room from "@/views/Room.vue";
import Chat from "@/components/Chat.vue";
import VideoSettings from "@/components/controls/VideoSettings.vue";
import LayoutSwitcher from "@/components/controls/LayoutSwitcher.vue";
import VideoProgressSlider from "@/components/controls/VideoProgressSlider.vue";
import { usePlaybackRate, useVolume, type MediaPlayerV2 } from "@/components/composables";
import { usePlayerBrightness, MIN_PLAYER_BRIGHTNESS } from "@/util/player-brightness";
import { OttSfx } from "@/plugins/sfx";
import { RoomRequestType } from "ott-common/models/messages";
import { PlayerStatus, Role } from "ott-common/models/types";
import { flush, mountComponent } from "./component-test-utils";

describe("room player interactions", () => {
	let page: ReturnType<typeof mountComponent>;
	let playbackApi: MediaPlayerV2 | null = null;
	beforeEach(async () => {
		vi.useFakeTimers();
		const saved = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => saved.get(key) ?? null,
			setItem: (key: string, value: string) => saved.set(key, String(value)),
			removeItem: (key: string) => saved.delete(key),
			clear: () => saved.clear(),
			key: (index: number) => Array.from(saved.keys())[index] ?? null,
			get length() {
				return saved.size;
			},
		});
		localStorage.setItem("token", "component-test-token");
		vi.stubGlobal("matchMedia", () => ({
			matches: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
		}));
		vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
		vi.spyOn(OttSfx.prototype, "loadSfx").mockResolvedValue(undefined);
		page = mountComponent(Room, {
			global: {
				stubs: {
					OmniPlayer: true,
					VideoQueue: true,
					AddPreview: true,
					UserList: true,
					RoomSettingsForm: true,
					ShareInvite: true,
					ClientSettingsDialog: true,
					RoomDisconnected: true,
					RestoreQueue: true,
					VoteSkip: true,
				},
			},
		});
		page.connection.connected.value = true;
		page.connection.active.value = true;
		page.roomStore.applySync({
			currentSource: {
				service: "direct",
				id: "https://example.test/03.mp4",
				title: "示例剧集",
				length: 600,
			},
			isPlaying: true,
			playbackPosition: 100,
			playbackSpeed: 1,
		});
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback.speed",
			"playback.seek",
			"playback.play-pause",
		]);
		page.usersStore.setYou({ action: "you", info: { id: "alice" } });
		page.usersStore.initUsers([
			{
				id: "alice",
				name: "Alice",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.ready,
			},
		]);
		page.appStore.setPlaybackStatus(PlayerStatus.ready);
		usePlaybackRate().availablePlaybackRates.value = [1, 1.5, 2];
		await flush();
		page.connection.mockReceive({
			action: "sync",
			name: "interaction-room",
			currentSource: page.roomStore.currentSource,
			isPlaying: true,
			playbackPosition: 100,
		});
		await nextTick();
		await vi.advanceTimersByTimeAsync(250);
		page.connection.sent.length = 0;
	});
	afterEach(() => {
		page?.wrapper.unmount();
		playbackApi?.setPlayer(null);
		playbackApi = null;
		localStorage.clear();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	function installPlayer(ready = true, supportsRateBend = false) {
		const media = {
			supportsRateBend,
			play: vi.fn(async (): Promise<void> => undefined),
			pause: vi.fn(async (): Promise<void> => undefined),
			getPosition: vi.fn(() => 0),
			setPosition: vi.fn(),
			setVolume: vi.fn(),
			getPlaybackRate: () => 1,
			setPlaybackRate: vi.fn(),
			isSeeking: vi.fn(() => false),
			isRecovering: vi.fn(() => false),
			isCaptionsSupported: () => false,
			isQualitySupported: () => false,
			getAvailablePlaybackRates: () => [1],
		};
		playbackApi = page.wrapper.vm.player as MediaPlayerV2;
		playbackApi.setPlayer(media);
		if (ready) {
			playbackApi.markApiReady();
		}
		return media;
	}

	it("joins voice and can leave again", async () => {
		// A joined voice call must be reversible: joining used to be a one-way action.
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return { fftSize: 0, getFloatTimeDomainData: () => undefined };
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		await page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(0);

		expect(page.connection.sent).toContainEqual({ action: "voice", joined: true });
		expect(page.wrapper.find('[data-cy="voice-mute"]').exists()).toBe(true);

		await page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();

		expect(page.connection.sent).toContainEqual({ action: "voice", joined: false });
		expect(page.wrapper.find('[data-cy="voice-leave"]').exists()).toBe(false);
		expect(page.wrapper.find('[data-cy="voice-join"]').exists()).toBe(true);
		expect(track.stop).toHaveBeenCalled();
	});

	it("ducks the shared media while the local microphone speaks and restores it on leave", async () => {
		// A detection tick queued right before teardown must not duck the media again after
		// leaving: the volume would stay low with no watch left to restore it.
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const duckFactor = useVolume().duckFactor;
		await page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(120);
		expect(duckFactor.value).toBeCloseTo(0.4, 6);

		await page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();
		expect(duckFactor.value).toBe(1);

		// The speaking watch is gone: later ticks cannot lower the volume again.
		await vi.advanceTimersByTimeAsync(600);
		expect(duckFactor.value).toBe(1);
	});

	it("restores the media volume as soon as voice is muted", async () => {
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [track],
					getAudioTracks: () => [track],
				}),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const duckFactor = useVolume().duckFactor;
		await page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await vi.advanceTimersByTimeAsync(120);
		expect(duckFactor.value).toBeCloseTo(0.4, 6);

		await page.wrapper.get('[data-cy="voice-mute"]').trigger("click");
		await nextTick();
		expect(duckFactor.value).toBe(1);

		await vi.advanceTimersByTimeAsync(240);
		expect(duckFactor.value).toBe(1);
	});

	it("ignores a second join while the microphone request is still in flight", async () => {
		const track = { enabled: true, stop: vi.fn() };
		let resolveStream!: (stream: unknown) => void;
		const getUserMedia = vi.fn(
			() =>
				new Promise(resolve => {
					resolveStream = resolve;
				}),
		);
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: { getUserMedia },
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0.5);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const joinButton = page.wrapper.get('[data-cy="voice-join"]');
		const firstClick = joinButton.trigger("click");
		const secondClick = joinButton.trigger("click");
		await Promise.resolve();
		await Promise.resolve();
		resolveStream({ getTracks: () => [track], getAudioTracks: () => [track] });
		await Promise.all([firstClick, secondClick]);
		await flush();
		await nextTick();

		// The second click must not capture a second microphone stream: it used to leave a
		// stray speaking watch that kept ducking the media after leaving voice.
		expect(getUserMedia).toHaveBeenCalledTimes(1);
		expect(page.connection.sent).toContainEqual({ action: "voice", joined: true });

		await page.wrapper.get('[data-cy="voice-leave"]').trigger("click");
		await nextTick();
		expect(track.stop).toHaveBeenCalled();
	});

	it("collapses and expands the voice bar", async () => {
		const track = { enabled: true, stop: vi.fn() };
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi.fn(async () => ({
					getAudioTracks: () => [track],
					getTracks: () => [track],
				})),
			},
		});
		vi.stubGlobal(
			"AudioContext",
			class {
				createMediaStreamSource() {
					return { connect: () => undefined };
				}
				createAnalyser() {
					return {
						fftSize: 0,
						getFloatTimeDomainData: (buffer: Float32Array) => {
							buffer.fill(0);
						},
					};
				}
				close() {
					return Promise.resolve();
				}
			},
		);
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();
		await page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await flush();
		await nextTick();
		page.connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [page.usersStore.you.id],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		// A pointer-only desktop starts expanded once joined; the chevron folds it down to one pill.
		expect(page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(true);
		await page.wrapper.get('[data-cy="voice-collapse"]').trigger("click");
		await nextTick();
		expect(page.wrapper.find('[data-cy="voice-expand"]').exists()).toBe(true);
		expect(page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(false);

		await page.wrapper.get('[data-cy="voice-expand"]').trigger("click");
		await nextTick();
		expect(page.wrapper.find('[data-cy="voice-collapse"]').exists()).toBe(true);
		expect(page.wrapper.find('[data-cy="voice-expand"]').exists()).toBe(false);
	});

	it("shows voice capacity and disables joining a full room", async () => {
		page.connection.mockReceive({
			action: "voice",
			participants: ["alice", "bob"],
			iceServers: [],
			relay: true,
			maxParticipants: 2,
		});
		await nextTick();

		expect(page.wrapper.get('[data-cy="voice-count"]').text()).toContain("2/2 人在语音");
		expect(page.wrapper.get('[data-cy="voice-full"]').text()).toContain(
			"语音已满（最多 2 人）",
		);
		expect(
			page.wrapper.get('[data-cy="voice-join"]').attributes("disabled"),
		).not.toBeUndefined();
	});

	it("shows a fallback hint when the browser cannot capture voice", async () => {
		vi.stubGlobal("navigator", { ...navigator, mediaDevices: undefined });
		page.connection.mockReceive({
			action: "voice",
			participants: [],
			iceServers: [],
			relay: true,
			maxParticipants: 6,
		});
		await nextTick();

		expect(page.wrapper.get('[data-cy="voice-unsupported"]').text()).toContain(
			"当前浏览器不支持语音",
		);
		expect(
			page.wrapper.get('[data-cy="voice-join"]').attributes("disabled"),
		).not.toBeUndefined();
	});

	it("shows an actionable message when microphone permission is denied", async () => {
		vi.stubGlobal("navigator", {
			...navigator,
			mediaDevices: {
				getUserMedia: vi
					.fn()
					.mockRejectedValue(
						Object.assign(new Error("denied"), { name: "NotAllowedError" }),
					),
			},
		});
		page.connection.mockReceive({
			action: "voice",
			participants: [],
			iceServers: [],
			relay: true,
			maxParticipants: 6,
		});
		await nextTick();
		await page.wrapper.get('[data-cy="voice-join"]').trigger("click");
		await flush();

		expect(page.wrapper.get('[data-cy="voice-error"]').text()).toContain("麦克风权限被拒绝");
		expect(page.connection.sent).not.toContainEqual({ action: "voice", joined: true });
	});

	it("bends the actual player without changing the speed displayed in the controls", async () => {
		const media = installPlayer(true, true);
		const roomRate = usePlaybackRate().playbackRate;
		roomRate.value = 1;
		media.getPosition.mockImplementation(() => page.wrapper.vm.truePosition - 0.4);
		await vi.advanceTimersByTimeAsync(500);
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(expect.closeTo(1.08, 6));
		expect(roomRate.value).toBe(1);
		expect(page.wrapper.get('[data-cy="playback-rate-toggle"]').text()).toBe("1x");

		page.roomStore.applySync({ playbackSpeed: 1.5 });
		// OmniPlayer's room-rate watcher is stubbed in this suite; emulate its baseline write.
		media.setPlaybackRate(1.5);
		roomRate.value = 1.5;
		await nextTick();
		await vi.advanceTimersByTimeAsync(250);
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(expect.closeTo(1.62, 6));
		expect(roomRate.value).toBe(1.5);
		expect(page.wrapper.get('[data-cy="playback-rate-toggle"]').text()).toBe("1.5x");

		page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		expect(media.setPlaybackRate).toHaveBeenLastCalledWith(1.5);
	});

	it("does not infer arbitrary-rate support from an iframe player's speed menu", async () => {
		const media = installPlayer();
		media.getAvailablePlaybackRates = () => [0.25, 0.5, 1, 1.5, 2];
		media.getPosition.mockImplementation(() => page.wrapper.vm.truePosition - 0.4);
		await vi.advanceTimersByTimeAsync(2500);
		expect(media.setPlaybackRate).not.toHaveBeenCalled();
	});

	function playerEvent(event: "ready" | "apiready" | "playing" | "paused") {
		page.wrapper.findComponent({ name: "OmniPlayer" }).vm.$emit(event);
	}

	function pointer(type: string, x = 200, y = 150, pointerType = "touch") {
		const target = page.wrapper.get('[data-cy="player-gesture-surface"]')
			.element as HTMLElement;
		target.getBoundingClientRect = () =>
			({ left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450 }) as DOMRect;
		const event = new MouseEvent(type, {
			clientX: x,
			clientY: y,
			button: 0,
			bubbles: true,
			cancelable: true,
		});
		Object.assign(event, { pointerType, pointerId: 1, isPrimary: true });
		target.dispatchEvent(event);
	}
	async function tap() {
		pointer("pointerdown");
		pointer("pointerup");
		await vi.advanceTimersByTimeAsync(280);
		await nextTick();
	}
	async function doubleTap() {
		pointer("pointerdown");
		pointer("pointerup");
		await vi.advanceTimersByTimeAsync(100);
		pointer("pointerdown", 210);
		pointer("pointerup", 210);
		await nextTick();
	}
	function key(
		code: string,
		target: EventTarget = document.body,
		options: KeyboardEventInit = {},
	) {
		const event = new KeyboardEvent("keydown", {
			code,
			key: code === "NumpadEnter" ? "Enter" : code,
			bubbles: true,
			cancelable: true,
			...options,
		});
		target.dispatchEvent(event);
		return event;
	}

	function keyUp(code: string, target: EventTarget = document.body) {
		target.dispatchEvent(
			new KeyboardEvent("keyup", { code, key: code, bubbles: true, cancelable: true }),
		);
	}

	function stubFullscreen(mode: string, target: HTMLElement) {
		const originalFullscreen = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
		const originalExit = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
		let nativeElement: Element | null = null;
		Object.defineProperty(document, "fullscreenElement", {
			configurable: true,
			get: () => nativeElement,
		});
		Object.defineProperty(document, "exitFullscreen", {
			configurable: true,
			value: vi.fn(async () => {
				nativeElement = null;
				document.dispatchEvent(new Event("fullscreenchange"));
			}),
		});
		if (mode === "native") {
			Object.defineProperty(target, "requestFullscreen", {
				configurable: true,
				value: vi.fn(async () => {
					nativeElement = target;
					document.dispatchEvent(new Event("fullscreenchange"));
				}),
			});
		}
		return {
			exit() {
				if (mode === "native") {
					// The browser can exit native fullscreen independently of our own button.
					nativeElement = null;
					document.dispatchEvent(new Event("fullscreenchange"));
				} else {
					key("KeyF");
				}
			},
			restore() {
				if (originalFullscreen) {
					Object.defineProperty(document, "fullscreenElement", originalFullscreen);
				} else {
					Reflect.deleteProperty(document, "fullscreenElement");
				}
				if (originalExit) {
					Object.defineProperty(document, "exitFullscreen", originalExit);
				} else {
					Reflect.deleteProperty(document, "exitFullscreen");
				}
			},
		};
	}

	it("offers an edit entry for the current source only when the viewer can edit", async () => {
		expect(page.wrapper.find('[data-cy="edit-current-source"]').exists()).toBe(false);
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback",
			"manage-queue.edit",
		]);
		await nextTick();
		const edit = page.wrapper.get('[data-cy="edit-current-source"]');
		await edit.trigger("click");
		await vi.dynamicImportSettled();
		await flush();
		await nextTick();
		expect(document.querySelector('[data-cy="edit-preview-dialog"]')).not.toBeNull();
	});

	it("mounts the current source edit dialog inside the fullscreen player container", async () => {
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback",
			"manage-queue.edit",
		]);
		page.appStore.setFullscreen(true);
		await nextTick();
		const container = page.wrapper.get(".video-subcontainer").element as HTMLElement;
		await page.wrapper.get('[data-cy="edit-current-source"]').trigger("click");
		await vi.dynamicImportSettled();
		await flush();
		await nextTick();
		expect(container.querySelector('[data-cy="edit-preview-dialog"]')).not.toBeNull();
	});

	it("toggles the stats overlay with the I shortcut", async () => {
		const container = page.wrapper.get(".video-subcontainer");
		key("KeyI");
		await nextTick();
		expect(container.classes()).toContain("with-details");
		key("KeyI");
		await nextTick();
		expect(container.classes()).not.toContain("with-details");
	});

	it("shows the episode and toggles controls without pausing playback", async () => {
		expect(page.wrapper.get('[data-cy="now-playing"]').text()).toContain("第 3 集");
		await tap();
		expect(page.wrapper.get(".video-controls").attributes("inert")).toBeDefined();
		expect(page.wrapper.find('[data-cy="now-playing"]').exists()).toBe(false);
		await tap();
		expect(page.wrapper.get(".video-controls").attributes("inert")).toBeUndefined();
		expect(page.connection.sent).toEqual([]);
		expect(page.roomStore.isPlaying).toBe(true);
	});

	it("double-taps pause and resume the room once without triggering mobile fullscreen", async () => {
		await doubleTap();
		await page.wrapper.get('[data-cy="player-gesture-surface"]').trigger("dblclick");
		await vi.advanceTimersByTimeAsync(300);
		expect(page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
		]);
		expect(page.appStore.fullscreen).toBe(false);
		page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		await doubleTap();
		await vi.advanceTimersByTimeAsync(300);
		expect(page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: true } },
		]);
		expect(page.appStore.fullscreen).toBe(false);
	});

	it("enforces play/pause permission for a mobile double-tap", async () => {
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await nextTick();
		await doubleTap();
		expect(page.connection.sent).toEqual([]);
		expect(page.wrapper.get(".player-gesture-hint").text()).toContain("权限");
		expect(page.roomStore.isPlaying).toBe(true);
	});

	it("does not send mobile playback requests while disconnected", async () => {
		page.connection.connected.value = false;
		await nextTick();
		await doubleTap();
		expect(page.connection.sent).toEqual([]);
	});

	it.each(["direct", "hls", "vimeo"] as const)(
		"restores %s readiness to the room's paused or playing state",
		async service => {
			const media = installPlayer();
			page.roomStore.applySync({
				currentSource: { service, id: "https://example.test/source", length: 600 },
				isPlaying: false,
			});
			await nextTick();
			playerEvent("ready");
			await vi.advanceTimersByTimeAsync(0);
			expect(media.pause).toHaveBeenCalledOnce();
			expect(media.play).not.toHaveBeenCalled();
			page.roomStore.applySync({ isPlaying: true });
			playerEvent("ready");
			// The room re-applies playback while the device has not started, so a player that
			// reports playback - as a real one does - ends the retrying.
			playerEvent("playing");
			await vi.advanceTimersByTimeAsync(0);
			// One readiness event applies the room state once, even though the clock refresh it
			// triggers carries a self-heal path of its own.
			expect(media.play).toHaveBeenCalledOnce();
			expect(media.pause).toHaveBeenCalledOnce();
			expect(page.connection.sent).toEqual([]);
		},
	);

	it("applies the latest room state when the player becomes ready after an earlier play request", async () => {
		const media = installPlayer(false);
		page.connection.mockReceive({ action: "sync", isPlaying: true });
		page.roomStore.applySync({ isPlaying: false });
		page.connection.mockReceive({ action: "sync", isPlaying: false });
		expect(media.play).not.toHaveBeenCalled();
		expect(media.pause).not.toHaveBeenCalled();
		playbackApi!.markApiReady();
		playerEvent("apiready");
		await vi.advanceTimersByTimeAsync(0);
		expect(media.pause).toHaveBeenCalledOnce();
		expect(media.play).not.toHaveBeenCalled();
	});

	it("applies server seek commands immediately during the automatic correction cooldown", async () => {
		const media = installPlayer();
		playerEvent("apiready");
		await vi.advanceTimersByTimeAsync(0);
		media.setPosition.mockClear();
		page.roomStore.applySync({ playbackPosition: 350 });
		page.connection.mockReceive({ action: "sync", playbackPosition: 350 });
		expect(media.setPosition).toHaveBeenCalledOnce();
		expect(media.setPosition).toHaveBeenCalledWith(350);
		await vi.advanceTimersByTimeAsync(1750);
		expect(media.setPosition).toHaveBeenCalledOnce();
	});

	it("unlocks with the normal play button even if ready fires while the click is pending", async () => {
		const media = installPlayer();
		// Until a user gesture, a browser rejects every automatic attempt, not just the first.
		media.play.mockRejectedValue(new DOMException("Interaction required", "NotAllowedError"));
		playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(page.wrapper.vm.mediaPlaybackBlocked).toBe(true);
		expect(page.wrapper.find(".playback-blocked-prompt").exists()).toBe(false);
		// Local playback remains available even to a viewer without room playback permission.
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		// The automatic attempts themselves are not what this test is about; the click must
		// add exactly one unblocking play() on top of whatever they were.
		const automaticAttempts = media.play.mock.calls.length;
		let finish!: () => void;
		media.play.mockReturnValueOnce(new Promise<void>(resolve => (finish = resolve)));
		media.setPosition.mockClear();
		await page.wrapper.get('[data-cy="playback-toggle"]').trigger("click");
		expect(media.play).toHaveBeenLastCalledWith(true);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		expect(media.setPosition).not.toHaveBeenCalled();
		playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		playerEvent("playing");
		finish();
		await vi.advanceTimersByTimeAsync(0);
		expect(media.play).toHaveBeenCalledTimes(automaticAttempts + 1);
		expect(page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
		expect(page.connection.sent).toEqual([]);
		expect(page.roomStore.isPlaying).toBe(true);
	});

	it("offers to join playback when the room plays but this device does not", async () => {
		const media = installPlayer();
		// A native player reports readiness through OmniPlayer; the stub commits nothing.
		page.appStore.setPlaybackStatus(PlayerStatus.ready);
		await vi.advanceTimersByTimeAsync(0);
		// The room is playing and this device is not: show an explicit join action instead of
		// leaving a frozen picture whose play button would pause everyone.
		expect(page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(true);
		const playCalls = media.play.mock.calls.length;
		page.connection.sent.length = 0;
		await page.wrapper.get('[data-cy="join-playback-btn"]').trigger("click");
		expect(media.play.mock.calls.length).toBeGreaterThan(playCalls);
		expect(page.connection.sent).toEqual([]);
		expect(page.roomStore.isPlaying).toBe(true);
	});

	it("stops offering to join a video that already ended", async () => {
		installPlayer();
		page.appStore.setPlaybackStatus(PlayerStatus.ready);
		await vi.advanceTimersByTimeAsync(0);
		expect(page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(true);

		// The room keeps saying "playing" when the server never learned the video's length
		// (a failed probe, anti-hotlink hosts). Asking the viewer to join it would only
		// replay the last frame over and over.
		page.wrapper.findComponent({ name: "OmniPlayer" }).vm.$emit("end");
		await nextTick();
		await vi.advanceTimersByTimeAsync(3000);
		expect(page.wrapper.find('[data-cy="join-playback"]').exists()).toBe(false);
	});

	it("clears a blocked state on actual playback and ignores a later rejection", async () => {
		const media = installPlayer();
		// Every automatic attempt is rejected until a gesture, exactly like a browser.
		media.play.mockRejectedValue(new DOMException("Blocked", "NotAllowedError"));
		playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		expect(page.wrapper.vm.mediaPlaybackBlocked).toBe(true);
		playerEvent("playing");
		await nextTick();
		expect(page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
		let reject!: (error: Error) => void;
		media.play.mockReturnValueOnce(new Promise<void>((_, fail) => (reject = fail)));
		playerEvent("ready");
		playerEvent("playing");
		reject(new DOMException("Old rejection", "NotAllowedError"));
		await vi.advanceTimersByTimeAsync(0);
		expect(page.wrapper.vm.mediaPlaybackBlocked).toBe(false);
	});

	it("pauses locally as soon as the slider submits a seek, before the server replies", async () => {
		const media = installPlayer();
		playerEvent("ready");
		await vi.advanceTimersByTimeAsync(0);
		media.pause.mockClear();
		media.play.mockClear();
		(
			page.wrapper.findComponent(VideoProgressSlider).vm as unknown as {
				commitSeek: (value: number) => void;
			}
		).commitSeek(350);
		expect(media.pause).toHaveBeenCalledOnce();
		expect(page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.SeekRequest, value: 350 } },
		]);
		playerEvent("paused");
		await vi.advanceTimersByTimeAsync(500);
		expect(media.play).not.toHaveBeenCalled();
		expect(page.roomStore.isPlaying).toBe(true);
		page.roomStore.applySync({ playbackPosition: 350 });
		page.connection.mockReceive({ action: "sync", playbackPosition: 350 });
		await vi.advanceTimersByTimeAsync(0);
		expect(media.setPosition).toHaveBeenLastCalledWith(350);
		expect(page.wrapper.vm.pendingLocalSeek).toBe(false);
	});

	it("ignores a stale autoplay rejection after changing the video", async () => {
		const media = installPlayer();
		let reject!: (error: Error) => void;
		media.play.mockReturnValueOnce(new Promise<void>((_, fail) => (reject = fail)));
		playerEvent("ready");
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/next.mp4", length: 600 },
		});
		await nextTick();
		reject(new DOMException("Old playback attempt", "NotAllowedError"));
		await vi.advanceTimersByTimeAsync(0);
		expect(page.wrapper.find(".playback-blocked-prompt").exists()).toBe(false);
	});

	it.each(["fallback", "native"])(
		"hides the cursor after clicking into %s fullscreen and wakes on mouse movement",
		async mode => {
			const container = page.wrapper.get(".video-subcontainer");
			const fullscreen = stubFullscreen(mode, container.element as HTMLElement);
			try {
				const controls = page.wrapper.get(".video-controls");
				await controls.trigger("pointerenter", { pointerType: "mouse" });
				await vi.advanceTimersByTimeAsync(4000);
				expect(controls.classes()).not.toContain("hide");
				const button = page.wrapper.findComponent(LayoutSwitcher).findAll("button").at(-1)!;
				await button.trigger("pointerdown", { pointerType: "mouse" });
				(button.element as HTMLButtonElement).focus();
				await button.trigger("pointerup", { pointerType: "mouse" });
				await button.trigger("click");
				expect(page.appStore.fullscreen).toBe(true);
				await vi.advanceTimersByTimeAsync(3000);
				expect(controls.classes()).toContain("hide");
				expect(container.classes()).toContain("player-fullscreen");
				expect(container.classes()).toContain("cursor-hidden");
				pointer("pointermove", 300, 150, "mouse");
				await nextTick();
				expect(container.classes()).not.toContain("cursor-hidden");
				expect(controls.classes()).not.toContain("hide");
			} finally {
				page.wrapper.unmount();
				fullscreen.restore();
			}
		},
	);

	it("keeps the portrait fallback rotation through Vue class changes and drops it on exit", async () => {
		vi.stubGlobal("screen", {});
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query === "(max-width: 800px)" || query === "(orientation: portrait)",
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		}));
		const container = page.wrapper.get(".video-subcontainer");
		const button = page.wrapper.findComponent(LayoutSwitcher).findAll("button").at(-1)!;
		await button.trigger("click");
		await nextTick();
		expect(container.classes()).toContain("player-rotated");
		await vi.advanceTimersByTimeAsync(3500);
		expect(container.classes()).toContain("cursor-hidden");
		expect(container.classes()).toContain("player-rotated");
		await button.trigger("click");
		await nextTick();
		expect(container.classes()).not.toContain("player-rotated");
	});

	it("keeps the fullscreen cursor and controls while paused or using a menu", async () => {
		key("KeyF");
		await nextTick();
		page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		await vi.advanceTimersByTimeAsync(4000);
		expect(page.wrapper.get(".video-subcontainer").classes()).not.toContain("cursor-hidden");
		page.roomStore.applySync({ isPlaying: true });
		await nextTick();
		await page.wrapper.findComponent(VideoSettings).get("button").trigger("click");
		await vi.advanceTimersByTimeAsync(4000);
		expect(page.wrapper.get(".video-subcontainer").classes()).not.toContain("cursor-hidden");
		expect(page.wrapper.get(".video-controls").classes()).not.toContain("hide");
	});

	it("keeps reading chat visible and lets a picture tap close it without losing the draft", async () => {
		page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		await page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).not.toBe(input.element);
		await input.setValue("稍后再发");
		await vi.advanceTimersByTimeAsync(4000);
		expect(page.wrapper.find(".chat.activated").exists()).toBe(true);
		expect(page.wrapper.get(".video-controls").classes()).not.toContain("hide");
		await tap();
		expect(page.wrapper.find(".chat.activated").exists()).toBe(false);
		expect(page.wrapper.get(".video-controls").classes()).toContain("hide");
		await tap();
		await page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(
			(page.wrapper.get('[data-cy="chat-input"] input').element as HTMLInputElement).value,
		).toBe("稍后再发");
		expect(page.connection.sent).toEqual([]);
	});

	it("commits one room seek only after releasing a swipe", async () => {
		// Pin the step so this asserts the gesture, not the shipped default.
		page.settingsStore.update({ seekSeconds: 30 });
		await nextTick();
		const position = page.wrapper.vm.truePosition;
		pointer("pointerdown");
		pointer("pointermove", 260);
		await nextTick();
		expect(page.connection.sent).toEqual([]);
		expect(page.wrapper.get(".player-gesture-hint").text()).toContain("松手跳转");
		pointer("pointerup", 260);
		await nextTick();
		expect(page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.SeekRequest, value: position + 30 } },
		]);
	});

	it("ends a held speed on losing window focus without also tapping the picture", async () => {
		pointer("pointerdown");
		await vi.advanceTimersByTimeAsync(500);
		const start = page.connection.sent[0] as any;
		expect(start.request.type).toBe(RoomRequestType.TemporaryPlaybackSpeedRequest);
		expect(start.request.action).toBe("start");
		window.dispatchEvent(new Event("blur"));
		pointer("pointerup");
		expect(page.connection.sent).toEqual([
			start,
			{ action: "req", request: { ...start.request, action: "stop" } },
		]);
	});

	it.each(["Enter", "NumpadEnter"])(
		"uses %s to focus chat first and sends only on the next press",
		async code => {
			page.settingsStore.update({ notesPanelOpen: false });
			await nextTick();
			const opening = key(code);
			await nextTick();
			const input = page.wrapper.get('[data-cy="chat-input"] input');
			expect(opening.defaultPrevented).toBe(true);
			expect(document.activeElement).toBe(input.element);
			expect(page.connection.sent).toEqual([]);
			await input.setValue("按回车发送");
			key(code, input.element);
			await nextTick();
			expect(page.connection.sent).toEqual([
				{
					action: "req",
					request: { type: RoomRequestType.ChatRequest, text: "按回车发送" },
				},
			]);
			expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
			expect(document.activeElement).not.toBe(input.element);
		},
	);

	it("keeps an escaped draft when reopening with Enter and ignores the held key", async () => {
		page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		key("Enter");
		await nextTick();
		const originalInput = page.wrapper.get('[data-cy="chat-input"] input');
		await originalInput.setValue("等下一次确认再发送");
		key("Escape", originalInput.element);
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		expect(page.connection.sent).toEqual([]);
		key("Enter");
		await nextTick();
		const input = page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).toBe(input.element);
		expect((input.element as HTMLInputElement).value).toBe("等下一次确认再发送");
		key("Enter", input.element, { repeat: true });
		await nextTick();
		expect(page.connection.sent).toEqual([]);
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		key("Enter", input.element);
		await nextTick();
		expect(page.connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.ChatRequest, text: "等下一次确认再发送" },
			},
		]);
		key("Enter", document.body, { repeat: true });
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
	});

	it("does not open chat for modified, composing or repeated Enter shortcuts", async () => {
		page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		for (const code of ["Enter", "NumpadEnter"]) {
			for (const options of [
				{ ctrlKey: true },
				{ altKey: true },
				{ metaKey: true },
				{ shiftKey: true },
				{ isComposing: true },
				{ keyCode: 229 },
				{ repeat: true },
			]) {
				expect(key(code, document.body, options).defaultPrevented).toBe(false);
			}
		}
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		expect(page.connection.sent).toEqual([]);
	});

	it("keeps Enter available to interactive elements and open dialogs", async () => {
		page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		const targets = document.createElement("div");
		targets.innerHTML =
			'<input><textarea></textarea><button>Action</button><a href="#">Link</a><div contenteditable="true"><span>Edit</span></div>';
		document.body.appendChild(targets);
		const dialog = document.createElement("dialog");
		dialog.setAttribute("open", "");
		try {
			for (const target of targets.querySelectorAll("input, textarea, button, a, span")) {
				for (const code of ["Enter", "NumpadEnter"]) {
					expect(key(code, target).defaultPrevented).toBe(false);
				}
			}
			document.body.appendChild(dialog);
			expect(key("Enter").defaultPrevented).toBe(false);
			expect(key("NumpadEnter").defaultPrevented).toBe(false);
			await nextTick();
			expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
			expect(page.connection.sent).toEqual([]);
		} finally {
			targets.remove();
			dialog.remove();
		}
	});

	it("keeps shortcuts working after source changes and does not steal typed characters", async () => {
		page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		key("KeyT");
		await nextTick();
		const input = page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).toBe(input.element);
		key("KeyK", input.element);
		expect(page.connection.sent).toEqual([]);
		(input.element as HTMLInputElement).blur();
		key("KeyT");
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		page.roomStore.applySync({
			currentSource: { service: "youtube", id: "test-episode", title: "EP04", length: 600 },
		});
		await nextTick();
		key("KeyT");
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		const reopened = page.wrapper.get('[data-cy="chat-input"] input')
			.element as HTMLInputElement;
		reopened.blur();
		key("KeyT");
		await nextTick();
		key("KeyF");
		await nextTick();
		expect(page.appStore.fullscreen).toBe(true);
		key("KeyT");
		await nextTick();
		expect(page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		key("KeyT");
		await nextTick();
		key("KeyF");
		await nextTick();
		key("KeyK");
		expect(page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
		]);
	});

	it("exposes the seek interval in player settings and keeps the menu visible while reading", async () => {
		const settings = page.wrapper.findComponent(VideoSettings);
		await settings.get("button").trigger("click");
		await vi.advanceTimersByTimeAsync(4000);
		expect(page.wrapper.get(".video-controls").classes()).not.toContain("hide");
		document.querySelector<HTMLElement>('[data-cy="player-more-toggle"]')!.click();
		await nextTick();
		const seekButtons = [
			...document.querySelectorAll<HTMLButtonElement>(".seek-step-options button"),
		];
		seekButtons.find(button => button.textContent?.includes("30"))!.click();
		await nextTick();
		expect(page.settingsStore.seekSeconds).toBe(30);
		key("Escape");
		await nextTick();
		expect(document.querySelector(".settings-menu-container")).toBeNull();
	});

	it("seeks by the same interval from the keyboard as from a swipe", async () => {
		installPlayer();
		page.settingsStore.update({ seekSeconds: 30 });
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const before = page.wrapper.vm.truePosition as number;

		key("ArrowRight");
		await nextTick();

		expect(page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before + 30 },
		});
	});

	it("stacks rapid arrow presses while the room has not answered yet", async () => {
		// Two presses inside one round trip used to compute from the same stale room
		// position and collapse into a single step; the pending target accumulates instead.
		installPlayer();
		page.settingsStore.update({ seekSeconds: 30 });
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const before = page.wrapper.vm.truePosition as number;

		key("ArrowRight");
		await nextTick();
		key("ArrowRight");
		await nextTick();

		const seeks = (
			page.connection.sent as { request?: { type: RoomRequestType; value: number } }[]
		)
			.filter(message => message?.request?.type === RoomRequestType.SeekRequest)
			.map(message => message.request!.value);
		expect(seeks).toEqual([before + 30, before + 60]);
	});

	it("seeks backward with J and forward with L", async () => {
		installPlayer();
		page.settingsStore.update({ seekSeconds: 10 });
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const before = page.wrapper.vm.truePosition as number;

		key("KeyJ");
		await nextTick();

		expect(page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before - 10 },
		});
	});

	it("seeks forward with L", async () => {
		installPlayer();
		page.settingsStore.update({ seekSeconds: 10 });
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const before = page.wrapper.vm.truePosition as number;

		key("KeyL");
		await nextTick();

		expect(page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before + 10 },
		});
	});

	it("seeks once per tap even when the key auto-repeats", async () => {
		installPlayer();
		page.settingsStore.update({ seekSeconds: 10 });
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const before = page.wrapper.vm.truePosition as number;

		key("ArrowRight");
		await nextTick();
		key("ArrowRight", document.body, { repeat: true });
		await nextTick();

		const seeks = page.connection.sent.filter(
			(m: any) => m?.request?.type === RoomRequestType.SeekRequest,
		);
		expect(seeks).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.SeekRequest, value: before + 10 },
			},
		]);
	});

	it("plays fast while the right arrow is held and restores on release", async () => {
		installPlayer();
		// The gesture is only offered where the player can actually bend the rate.
		usePlaybackRate().availablePlaybackRates.value = [0.5, 1, 2];
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: true,
		});
		await nextTick();
		page.connection.sent.length = 0;
		const speedActions = () =>
			page.connection.sent
				.filter(
					(m: any) => m?.request?.type === RoomRequestType.TemporaryPlaybackSpeedRequest,
				)
				.map((m: any) => m.request.action);

		// A tap is still a seek: releasing before the threshold must not start the gesture.
		key("ArrowRight");
		await vi.advanceTimersByTimeAsync(200);
		keyUp("ArrowRight");
		expect(speedActions()).toEqual([]);

		// Holding it starts the room's temporary speed and the release gives it back.
		key("ArrowRight");
		await vi.advanceTimersByTimeAsync(600);
		expect(speedActions()).toEqual(["start"]);
		keyUp("ArrowRight");
		await nextTick();
		expect(speedActions()).toEqual(["start", "stop"]);
	});

	it("keeps adjusting the fullscreen brightness after the drag passes a limit", async () => {
		const playerBrightness = usePlayerBrightness();
		// Start at the floor: pulling further down cannot change anything, and the pull back
		// up has to pay off immediately instead of first undoing the overshoot. That is the
		// difference between accumulating the reported increments and mapping the finger's
		// absolute offset — with the absolute mapping the user would have to drag the whole
		// way back before the picture brightened at all.
		playerBrightness.setBrightness(MIN_PLAYER_BRIGHTNESS);
		page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: true,
		});
		page.appStore.setFullscreen(true);
		await nextTick();

		const surface = page.wrapper.get(".player-gesture-surface").element as HTMLElement;
		surface.getBoundingClientRect = () =>
			({
				left: 0,
				top: 0,
				right: 400,
				bottom: 400,
				width: 400,
				height: 400,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			}) as DOMRect;
		const press = (type: string, y: number) => {
			const event = new MouseEvent(type, {
				clientX: 100,
				clientY: y,
				button: 0,
				bubbles: true,
				cancelable: true,
			});
			Object.assign(event, { pointerId: 1, pointerType: "touch", isPrimary: true });
			surface.dispatchEvent(event);
		};

		press("pointerdown", 200);
		press("pointermove", 300);
		await nextTick();
		expect(playerBrightness.brightness.value).toBeCloseTo(MIN_PLAYER_BRIGHTNESS, 5);

		press("pointermove", 240);
		await nextTick();
		expect(playerBrightness.brightness.value).toBeCloseTo(MIN_PLAYER_BRIGHTNESS + 0.15, 5);
		press("pointerup", 240);
		playerBrightness.setBrightness(1);

		// Fullscreen also has to claim the vertical pan: with `touch-action: pan-y` the
		// browser took the drag for scrolling/pull-to-refresh and cancelled the pointer
		// mid-gesture — the level changed once and then stopped even with the finger down.
		expect(surface.classList.contains("level-gestures")).toBe(true);
	});

	it("keeps the brightness scrim transparent until a swipe dims it", async () => {
		// Regression: the scrim read a settings field that had moved into its own module, so
		// its opacity computed to NaN and the browser fell back to fully opaque — a black
		// picture for every viewer on every device while the audio kept playing.
		const playerBrightness = usePlayerBrightness();
		const dimmer = page.wrapper.get(".player-dimmer").element as HTMLElement;
		expect(dimmer.style.opacity).toBe("0");

		playerBrightness.setBrightness(0.5);
		await nextTick();
		expect(dimmer.style.opacity).toBe("0.5");

		playerBrightness.setBrightness(1);
		await nextTick();
		expect(dimmer.style.opacity).toBe("0");
	});

	it.each(["fallback", "native"])(
		"preserves one chat, its history and draft across %s fullscreen and source changes",
		async mode => {
			page.settingsStore.update({ notesPanelOpen: false });
			await nextTick();
			const target = page.wrapper.get(".video-subcontainer").element as HTMLElement;
			const fullscreen = stubFullscreen(mode, target);

			try {
				page.roomStore.applySync({
					currentSource: {
						service: "youtube",
						id: "test-episode",
						title: "EP04",
						length: 600,
					},
				});
				await nextTick();
				key("KeyT");
				await nextTick();
				const input = page.wrapper.get('[data-cy="chat-input"] input');
				await input.setValue("切换布局后继续发送");
				const receive = async (text: string) => {
					page.connection.mockReceive({
						action: "chat",
						from: {
							id: "alice",
							name: "Alice",
							isLoggedIn: false,
							status: PlayerStatus.ready,
							role: Role.UnregisteredUser,
						},
						text,
					});
					await nextTick();
				};
				await receive("较早的消息");
				await vi.advanceTimersByTimeAsync(20001);
				await receive("刚收到的消息");
				const chat = page.wrapper.get(".chat").element;
				const chatInstance = page.wrapper.findComponent(Chat).vm.$;
				const addHandler = vi.spyOn(page.connection, "addMessageHandler");
				const removeHandler = vi.spyOn(page.connection, "removeMessageHandler");
				const messages = page.wrapper.get(".messages");
				Object.defineProperty(messages.element, "scrollHeight", {
					configurable: true,
					value: 400,
				});
				Object.defineProperty(messages.element, "clientHeight", {
					configurable: true,
					value: 100,
				});
				messages.element.scrollTop = 80;
				await messages.trigger("scroll");
				const expected = ["较早的消息", "刚收到的消息"];
				const expectPreserved = (container: string) => {
					expect(page.wrapper.get(`${container} .chat`).element).toBe(chat);
					expect(page.wrapper.findAllComponents(Chat)).toHaveLength(1);
					expect(page.wrapper.findComponent(Chat).vm.$).toBe(chatInstance);
					expect(page.wrapper.get(".chat").classes()).toContain("activated");
					expect(page.wrapper.vm.chatOpen).toBe(true);
					expect(
						page.wrapper.findAll(".message .text").map(message => message.text()),
					).toEqual(expected);
					expect(
						(
							page.wrapper.get('[data-cy="chat-input"] input')
								.element as HTMLInputElement
						).value,
					).toBe("切换布局后继续发送");
					expect(messages.element.scrollTop).toBe(80);
				};
				(input.element as HTMLInputElement).blur();
				expectPreserved(".out-video-chat");
				key("KeyF");
				await nextTick();
				expect(page.appStore.fullscreen).toBe(true);
				expectPreserved(".in-video-chat");
				await receive("全屏内的新消息");
				expected.push("全屏内的新消息");
				fullscreen.exit();
				await nextTick();
				expect(page.appStore.fullscreen).toBe(false);
				expectPreserved(".out-video-chat");
				page.roomStore.applySync({
					currentSource: {
						service: "direct",
						id: "https://example.test/05.mp4",
						length: 600,
					},
				});
				await nextTick();
				expectPreserved(".in-video-chat");
				page.roomStore.applySync({
					currentSource: { service: "youtube", id: "test-episode-6", length: 600 },
				});
				await nextTick();
				await receive("切换来源后的消息");
				expected.push("切换来源后的消息");
				expectPreserved(".out-video-chat");
				expect(addHandler.mock.calls.filter(([action]) => action === "chat")).toHaveLength(
					0,
				);
				expect(
					removeHandler.mock.calls.filter(([action]) => action === "chat"),
				).toHaveLength(0);
			} finally {
				page.wrapper.unmount();
				fullscreen.restore();
			}
		},
	);

	it("docks portrait chat below the video and pins the player above the keyboard when open", async () => {
		const originalWidth = window.innerWidth;
		const originalHeight = window.innerHeight;
		const vvTarget = new EventTarget();
		const vvState = { height: 915, offsetTop: 0, width: 412, offsetLeft: 0 };
		Object.defineProperty(window, "innerWidth", { configurable: true, value: 412 });
		Object.defineProperty(window, "innerHeight", { configurable: true, value: 915 });
		Object.defineProperties(vvTarget, {
			height: { get: () => vvState.height },
			offsetTop: { get: () => vvState.offsetTop },
			width: { get: () => vvState.width },
			offsetLeft: { get: () => vvState.offsetLeft },
		});
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: vvTarget,
		});
		window.dispatchEvent(new Event("resize"));
		await nextTick();

		try {
			expect(page.wrapper.find(".in-video-chat .chat").exists()).toBe(false);
			expect(page.wrapper.find(".out-video-chat.portrait-chat-dock .chat").exists()).toBe(
				true,
			);

			page.connection.mockReceive({
				action: "chat",
				from: {
					id: "alice",
					name: "Alice",
					isLoggedIn: false,
					status: PlayerStatus.ready,
					role: Role.UnregisteredUser,
				},
				text: "竖屏消息不挡画面",
			});
			await nextTick();
			expect(page.wrapper.get('[data-cy="portrait-chat-preview"]').text()).toContain(
				"竖屏消息不挡画面",
			);

			await page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
			await nextTick();
			expect(page.wrapper.get(".video-subcontainer").classes()).toContain(
				"portrait-chat-pinned",
			);
			expect(page.wrapper.get(".out-video-chat").classes()).toContain("portrait-chat-open");
			expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(
				true,
			);

			// Video controls can still auto-hide in portrait split-view, and tapping the picture
			// toggles controls without closing chat.
			await vi.advanceTimersByTimeAsync(3500);
			expect(page.wrapper.get(".video-controls").classes()).toContain("hide");
			await tap();
			expect(page.wrapper.get(".video-controls").classes()).not.toContain("hide");
			expect(page.wrapper.find(".chat.activated").exists()).toBe(true);

			// Opening the virtual keyboard shrinks visualViewport without losing the pinned player.
			vvState.height = 460;
			vvState.offsetTop = 0;
			vvTarget.dispatchEvent(new Event("resize"));
			await nextTick();
			const roomEl = page.wrapper.get(".room").element as HTMLElement;
			expect(roomEl.style.getPropertyValue("--portrait-vv-height")).toBe("460px");
			expect(page.wrapper.get(".chat").classes()).toContain("keyboard-open");

			await page.wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
			await nextTick();
			expect(page.wrapper.get(".video-subcontainer").classes()).not.toContain(
				"portrait-chat-pinned",
			);
			expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(
				false,
			);
		} finally {
			Object.defineProperty(window, "innerWidth", {
				configurable: true,
				value: originalWidth,
			});
			Object.defineProperty(window, "innerHeight", {
				configurable: true,
				value: originalHeight,
			});
			window.dispatchEvent(new Event("resize"));
		}
	});

	it("hides VideoControls and keeps KeepRoomBanner visible after a single movie ends", async () => {
		page.roomStore.isTemporary = true;
		page.roomStore.hasOwner = false;
		page.roomStore.queue = [];
		page.roomStore.applySync({
			currentSource: null,
			isPlaying: false,
			playbackPosition: 0,
		});
		await nextTick();

		expect(page.wrapper.find(".video-controls").exists()).toBe(false);
		expect(page.wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(true);
		expect(page.wrapper.find(".voice-bar:not(.voice-bar-idle)").exists()).toBe(false);
		const subcontainer = page.wrapper.get(".video-subcontainer").element as HTMLElement;
		expect(subcontainer.style.getPropertyValue("--player-controls-height")).toBe("0px");
	});

	it("replays the last video with metadata and respects queue permissions", async () => {
		const omni = page.wrapper.findComponent({ name: "OmniPlayer" });
		const item = {
			service: "direct" as const,
			id: "https://example.test/solo.mp4",
			title: "Solo Film",
			mime: "video/mp4",
			length: 300,
			subtitleUrl: "https://example.test/solo.vtt",
		};
		omni.vm.$emit("replay-last", item);
		await nextTick();
		expect(page.connection.sent).toEqual([]);

		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"manage-queue.play-now",
			"manage-queue.add",
		]);
		omni.vm.$emit("replay-last", item);
		await nextTick();
		expect(page.connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.PlayNowRequest,
					video: {
						service: "direct",
						id: "https://example.test/solo.mp4",
						subtitleUrl: "https://example.test/solo.vtt",
						metadata: {
							title: "Solo Film",
							mime: "video/mp4",
							length: 300,
						},
					},
				},
			},
		]);
	});

	it("handles keep-room and open-post-watch-notes events from OmniPlayer", async () => {
		page.roomStore.isTemporary = true;
		page.roomStore.hasOwner = false;
		const omni = page.wrapper.findComponent({ name: "OmniPlayer" });
		omni.vm.$emit("keep-room");
		await flush();
		expect(page.miscStore.showLoginForm).toBe(true);

		page.roomStore.isTemporary = false;
		await nextTick();
		omni.vm.$emit("open-post-watch-notes");
		await nextTick();
		expect(page.wrapper.find('[data-cy="sidebar-tab-notes"]').classes()).toContain("is-active");
	});
});
