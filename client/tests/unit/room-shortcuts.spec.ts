import { describe, expect, it, vi } from "vitest";
import { defineComponent, ref } from "vue";
import { useRoomShortcuts } from "@/components/composables/room-shortcuts";
import { buildRoomCommandItems } from "@/components/composables/room-command-catalog";
import { mountComponent } from "./component-test-utils";

function mountShortcuts() {
	const actions = {
		stepRate: vi.fn(),
		toggleCaptions: vi.fn(),
		togglePip: vi.fn(),
		toggleLayout: vi.fn(),
		toggleStats: vi.fn(),
		toggleSidebar: vi.fn(),
		toggleVoiceMute: vi.fn(),
		openRoomSettings: vi.fn(),
	};
	const state = {
		roomapi: { skip: vi.fn() },
		togglePlayback: vi.fn(),
		seekDelta: vi.fn(),
		requestRoomSeek: vi.fn(),
		cancelPreparation: vi.fn(),
		temporarySpeed: { start: vi.fn(() => false), stop: vi.fn() },
		volume: { volume: ref(100), isMuted: ref(false) },
		danmakuAvailable: ref(true),
		activateVideoControls: vi.fn(),
		chatOpen: ref(false),
		setChatActivated: vi.fn(),
		activateAndFocusChat: vi.fn(),
		toggleFullscreen: vi.fn(),
		exitFullscreen: vi.fn(),
		shortcutHelp: ref(false),
		debugMode: ref(false),
		...actions,
	};
	const Harness = defineComponent({
		setup() {
			useRoomShortcuts({
				granted: () => true,
				mediaPlaybackBlocked: ref(false),
				...state,
				roomapi: state.roomapi as never,
			});
			return {};
		},
		template: "<div />",
	});
	const mounted = mountComponent(Harness);
	return { ...mounted, actions, state };
}

function press(code: string, init: KeyboardEventInit = {}) {
	window.dispatchEvent(
		new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true, ...init }),
	);
}

const SHORTCUT_EVENTS: Record<string, KeyboardEventInit> = {
	Space: { code: "Space" },
	K: { code: "KeyK" },
	"←": { code: "ArrowLeft" },
	J: { code: "KeyJ" },
	"→": { code: "ArrowRight" },
	L: { code: "KeyL" },
	Home: { code: "Home" },
	End: { code: "End" },
	"[": { code: "BracketLeft" },
	"]": { code: "BracketRight" },
	"↑": { code: "ArrowUp" },
	"↓": { code: "ArrowDown" },
	M: { code: "KeyM" },
	C: { code: "KeyC" },
	D: { code: "KeyD" },
	P: { code: "KeyP" },
	W: { code: "KeyW" },
	F: { code: "KeyF" },
	I: { code: "KeyI" },
	T: { code: "KeyT" },
	Enter: { code: "Enter" },
	N: { code: "KeyN" },
	V: { code: "KeyV" },
	S: { code: "KeyS" },
	"Shift+D": { code: "KeyD", shiftKey: true },
	"?": { code: "Slash", shiftKey: true },
};

function catalogContext(page: ReturnType<typeof mountShortcuts>) {
	return {
		query: "",
		danmakuAvailable: true,
		captionsSupported: true,
		captionsEnabled: false,
		pipSupported: true,
		voiceAvailable: true,
		voiceJoined: true,
		voiceMuted: false,
		canToggleSidebar: true,
		sidebarOpen: false,
		hasCustomSidebarWidth: true,
		availablePlaybackRates: [1],
		roomStore: page.roomStore,
		settingsStore: page.settingsStore,
		granted: () => true,
		t: ((key: string) => key) as never,
		emit: new Proxy({}, { get: () => vi.fn() }) as never,
	};
}

function observableState(page: ReturnType<typeof mountShortcuts>) {
	const { state } = page;
	const spies = [
		state.roomapi.skip,
		state.togglePlayback,
		state.seekDelta,
		state.requestRoomSeek,
		state.cancelPreparation,
		state.temporarySpeed.start,
		state.temporarySpeed.stop,
		state.activateVideoControls,
		state.setChatActivated,
		state.activateAndFocusChat,
		state.toggleFullscreen,
		state.exitFullscreen,
		state.stepRate,
		state.toggleCaptions,
		state.togglePip,
		state.toggleLayout,
		state.toggleStats,
		state.toggleSidebar,
		state.toggleVoiceMute,
		state.openRoomSettings,
	];
	return JSON.stringify({
		calls: spies.map(spy => spy.mock.calls.length),
		volume: state.volume.volume.value,
		muted: state.volume.isMuted.value,
		chatOpen: state.chatOpen.value,
		shortcutHelp: state.shortcutHelp.value,
		debugMode: state.debugMode.value,
		danmakuEnabled: page.settingsStore.danmakuEnabled,
		cinemaDimmer: page.settingsStore.cinemaDimmer,
	});
}

describe("room shortcut bindings", () => {
	it.each([
		["BracketLeft", -1],
		["BracketRight", 1],
	] as const)("binds %s to playback rate step", (code, direction) => {
		const { wrapper, actions } = mountShortcuts();
		press(code);
		expect(actions.stepRate).toHaveBeenCalledWith(direction);
		wrapper.unmount();
	});

	it.each([
		["KeyC", "toggleCaptions"],
		["KeyP", "togglePip"],
		["KeyW", "toggleLayout"],
		["KeyI", "toggleStats"],
		["KeyN", "toggleSidebar"],
		["KeyV", "toggleVoiceMute"],
		["KeyS", "openRoomSettings"],
	] as const)("binds %s to %s", (code, action) => {
		const { wrapper, actions } = mountShortcuts();
		press(code);
		expect(actions[action]).toHaveBeenCalledTimes(1);
		wrapper.unmount();
	});

	it("binds D to danmaku and Shift+D to cinema dimmer", () => {
		const { wrapper, settingsStore, state } = mountShortcuts();
		const initialDanmaku = settingsStore.danmakuEnabled;
		const initialDimmer = settingsStore.cinemaDimmer;

		press("KeyD");
		expect(settingsStore.danmakuEnabled).toBe(!initialDanmaku);
		expect(settingsStore.cinemaDimmer).toBe(initialDimmer);
		expect(state.activateVideoControls).toHaveBeenCalledTimes(1);

		state.danmakuAvailable.value = false;
		press("KeyD");
		expect(settingsStore.danmakuEnabled).toBe(!initialDanmaku);

		press("KeyD", { shiftKey: true });
		expect(settingsStore.cinemaDimmer).toBe(!initialDimmer);
		expect(settingsStore.danmakuEnabled).toBe(!initialDanmaku);
		wrapper.unmount();
	});

	it("has a real keyboard binding for every shortcut badge shown in the command palette", () => {
		const probe = mountShortcuts();
		probe.roomStore.currentSource = {
			service: "direct",
			id: "https://example.test/video.mp4",
			length: 60,
		} as never;
		const items = buildRoomCommandItems(catalogContext(probe));
		const tokens = [
			...new Set(
				items.flatMap(item =>
					item.shortcut ? item.shortcut.split(" / ").map(token => token.trim()) : [],
				),
			),
		];
		expect(tokens.length).toBeGreaterThan(10);
		probe.wrapper.unmount();

		for (const token of tokens) {
			const event = SHORTCUT_EVENTS[token];
			expect(event, `missing test key mapping for badge "${token}"`).toBeDefined();
			const page = mountShortcuts();
			page.roomStore.currentSource = {
				service: "direct",
				id: "https://example.test/video.mp4",
				length: 60,
			} as never;
			const paletteItems = buildRoomCommandItems(catalogContext(page));
			expect(
				paletteItems.some(item => item.shortcut?.split(" / ").includes(token)),
				`badge "${token}" disappeared from the catalog`,
			).toBe(true);
			const before = observableState(page);
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					bubbles: true,
					cancelable: true,
					...event,
				}),
			);
			const after = observableState(page);
			expect(after, `badge "${token}" does not trigger a real binding`).not.toBe(before);
			page.wrapper.unmount();
		}
	});
});
