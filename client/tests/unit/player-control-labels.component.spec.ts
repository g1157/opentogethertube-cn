import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref, nextTick } from "vue";
import BasicControls from "@/components/controls/BasicControls.vue";
import Room from "@/views/Room.vue";
import { PlayerActionsKey } from "@/util/player-actions";
import { Role } from "ott-common/models/types";
import { flush, mountComponent } from "./component-test-utils";

/**
 * The rewind/skip buttons, the arrow keys and the swipe gesture have to agree on one
 * step: the label used to claim 10 seconds while the room moved by the configured
 * step (7 by default).
 */
describe("player control labels", () => {
	function mountControls() {
		const seek = vi.fn();
		const page = mountComponent(BasicControls, {
			props: { currentPosition: 100 },
			global: {
				provide: {
					[PlayerActionsKey as symbol]: {
						playbackBlocked: ref(false),
						togglePlayback: vi.fn(),
						seek,
					},
				},
			},
		});
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback.seek",
			"playback.play-pause",
		]);
		return { ...page, seek };
	}

	it("names the rewind and skip buttons after the configured step", () => {
		const { wrapper } = mountControls();
		const buttons = wrapper.findAll("button");
		const rewind = buttons.find(b => b.attributes("aria-label")?.includes("7"));
		const skip = buttons.find(b => b.attributes("aria-label")?.includes("前进"));
		expect(rewind?.attributes("aria-label")).toBe("后退 7 秒");
		expect(skip?.attributes("aria-label")).toBe("前进 7 秒");
	});

	it("jumps by the configured step instead of a hardcoded ten seconds", async () => {
		const { wrapper, roomStore, seek } = mountControls();
		roomStore.applySync({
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
		await wrapper.vm.$nextTick();
		const buttons = wrapper.findAll("button");
		const rewind = buttons.find(b => b.attributes("aria-label")?.includes("后退"));
		await rewind?.trigger("click");
		expect(seek).toHaveBeenCalledWith(93);
	});
});

/**
 * Below 960px the tab captions are hidden and only the icons stay visible, so the tabs
 * have to carry their name in an attribute instead.
 */
describe("room tab names", () => {
	beforeEach(() => {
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
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("names the queue, add and settings tabs", () => {
		const page = mountComponent(Room, {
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
		const tabs = page.wrapper.findAll('[role="tab"]');
		const names = tabs.map(tab => tab.attributes("aria-label"));
		expect(names.some(name => name?.includes("队列") && name?.includes("待播"))).toBe(true);
		expect(names).toContain("添加");
		expect(names).toContain("设置");
		const tools = page.wrapper.get(".under-video-tabs");
		expect(tools.getComponent({ name: "UiTabs" }).props("height")).toBe("46");
		for (const tab of tools.findAll('[role="tab"]')) {
			const panel = tools.get("#" + tab.attributes("aria-controls"));
			expect(panel.attributes("role")).toBe("tabpanel");
			expect(panel.attributes("aria-labelledby")).toBe(tab.attributes("id"));
			expect(tab.get(".tab-text").text()).not.toBe("");
		}
	});
});

/**
 * The voice bar's join/mute and leave buttons were icon-only and carried their text as a
 * tooltip, which is not an accessible name: axe reported both as unnamed buttons. Mute
 * and unmute also have to be told apart, and the pressed state reported.
 */
describe("room voice button names", () => {
	beforeEach(() => {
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
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	function stubMicrophone() {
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
	}

	it("names join, mute and leave, and reports the mute state", async () => {
		stubMicrophone();
		const { wrapper, connection } = mountComponent(Room, {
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
		connection.mockReceive({
			action: "voice",
			maxParticipants: 0,
			participants: [],
			iceServers: [],
			relay: true,
		});
		await nextTick();

		const join = wrapper.get('[data-cy="voice-join"]');
		expect(join.attributes("aria-label")).toBe("加入语音");
		expect(join.attributes("aria-pressed")).toBeUndefined();

		await join.trigger("click");
		await flush();
		await nextTick();

		const mute = wrapper.get('[data-cy="voice-mute"]');
		expect(mute.attributes("aria-label")).toBe("静音");
		expect(mute.attributes("aria-pressed")).toBe("false");

		await mute.trigger("click");
		await nextTick();

		const unmute = wrapper.get('[data-cy="voice-mute"]');
		expect(unmute.attributes("aria-label")).toBe("取消静音");
		expect(unmute.attributes("aria-pressed")).toBe("true");
		expect(wrapper.get('[data-cy="voice-leave"]').attributes("aria-label")).toBe("退出语音");
	});
});
