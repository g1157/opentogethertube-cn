import { afterEach, beforeEach, vi } from "vitest";
import { nextTick } from "vue";
import Room from "@/views/Room.vue";
import { usePlaybackRate, type MediaPlayerV2 } from "@/components/composables";
import { OttSfx } from "@/plugins/sfx";
import { PlayerStatus, Role } from "ott-common/models/types";
import { flush, mountComponent } from "./component-test-utils";

export function useRoomInteractionHarness() {
	let page!: ReturnType<typeof mountComponent>;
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

	return {
		get page() {
			return page;
		},
		get playbackApi() {
			return playbackApi;
		},
		installPlayer,
		playerEvent,
		pointer,
		tap,
		doubleTap,
		key,
		keyUp,
		stubFullscreen,
	};
}
