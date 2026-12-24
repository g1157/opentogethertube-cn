import { describe, expect, it, vi, afterEach } from "vitest";
import { defineComponent, nextTick } from "vue";
import { flushPromises } from "@vue/test-utils";
import { VSelect } from "vuetify/components";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import ClientSettingsDialog from "@/components/ClientSettingsDialog.vue";
import VideoSettings from "@/components/controls/VideoSettings.vue";
import { useMediaPlayer, type MediaPlayerWithAudioBoost } from "@/components/composables";
import Room from "@/views/Room.vue";
import { PlayerFullscreenKey } from "@/util/player-fullscreen";
import { OttSfx } from "@/plugins/sfx";
import { PlayerStatus, Role } from "ott-common/models/types";
import { Grants } from "ott-common/permissions";
import { mountComponent } from "./component-test-utils";

vi.mock("@/util/backend-status", () => ({
	getSearchEnabled: vi.fn(async () => false),
	getQueueCapabilities: vi.fn(async () => ({
		maxQueueItems: 200,
		maxQueueImportLines: 200,
	})),
}));

describe("Track B-2 room UX overhaul", () => {
	afterEach(() => {
		localStorage.clear();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("renders OmniPlayer Zero-State Action Stage with quick-add, Emby, and invite actions", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(OmniPlayer, {
			props: {
				source: null,
			},
		});
		const grants = new Grants();
		grants.setRoleGrants(Role.UnregisteredUser, ["manage-queue.add"]);
		roomStore.grants = grants;
		usersStore.setYou({ action: "you", info: { id: "u1" } });
		usersStore.initUsers([
			{
				id: "u1",
				name: "Host",
				isLoggedIn: false,
				role: Role.UnregisteredUser,
				status: PlayerStatus.ready,
			},
		]);
		await nextTick();

		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(true);
		const input = wrapper.get('[data-cy="zero-state-input"]');
		await flushPromises();
		expect(input.attributes("placeholder")).toBe(
			wrapper.vm.$t("add-preview.placeholder-no-search"),
		);
		await input.setValue("https://example.com/movie.mp4");
		await wrapper.get("form").trigger("submit");
		expect(wrapper.emitted("quick-add")).toEqual([["https://example.com/movie.mp4"]]);

		await wrapper.get('[data-cy="zero-state-emby"]').trigger("click");
		expect(wrapper.emitted("open-emby")).toHaveLength(1);

		await wrapper.get('[data-cy="zero-state-invite"]').trigger("click");
		expect(wrapper.emitted("copy-invite")).toHaveLength(1);
	});

	it("hides quick-add form in OmniPlayer Zero-State when lacking manage-queue.add", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(OmniPlayer, {
			props: {
				source: null,
			},
		});
		const grants = new Grants();
		grants.setRoleGrants(Role.UnregisteredUser, []);
		roomStore.grants = grants;
		usersStore.setYou({ action: "you", info: { id: "u2" } });
		usersStore.initUsers([
			{
				id: "u2",
				name: "Viewer",
				isLoggedIn: false,
				role: Role.UnregisteredUser,
				status: PlayerStatus.ready,
			},
		]);
		await nextTick();

		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="zero-state-input"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="zero-state-invite"]').exists()).toBe(true);
	});

	it("applies ClientSettingsDialog preferences immediately across grouped tabs", async () => {
		const { wrapper, settingsStore } = mountComponent(ClientSettingsDialog, {
			attachTo: document.body,
		});
		const vm = wrapper.vm as unknown as { open: () => void };
		vm.open();
		await flushPromises();

		const dialog = document.body.querySelector(".preferences-dialog");
		expect(dialog).not.toBeNull();
		expect(document.body.querySelector('[data-cy="prefs-tab-appearance"]')).not.toBeNull();
		expect(document.body.querySelector('[data-cy="prefs-tab-playback"]')).not.toBeNull();
		expect(document.body.querySelector('[data-cy="prefs-tab-audio"]')).not.toBeNull();
		expect(document.body.querySelector('[data-cy="prefs-tab-advanced"]')).not.toBeNull();

		// Switch to audio tab and toggle chat sound immediately
		const audioTab = document.body.querySelector<HTMLElement>('[data-cy="prefs-tab-audio"]');
		audioTab?.click();
		await flushPromises();

		const sfxSwitch = document.body.querySelector<HTMLElement>(
			'[data-cy="chat-sound-enabled"]',
		);
		expect(sfxSwitch).not.toBeNull();
		const initialSfx = settingsStore.sfxEnabled;
		sfxSwitch?.querySelector<HTMLInputElement>("input")?.click();
		await flushPromises();
		expect(settingsStore.sfxEnabled).toBe(!initialSfx);
		wrapper.unmount();
	});

	it.each([
		{ compact: true, orientation: "horizontal", forward: "ArrowRight", back: "ArrowLeft" },
		{ compact: false, orientation: "vertical", forward: "ArrowDown", back: "ArrowUp" },
	])(
		"navigates $orientation preference tabs without retaining scroll from another section",
		async ({ compact, orientation, forward, back }) => {
			const query = "(max-width: 759px), (max-height: 480px)";
			vi.stubGlobal("matchMedia", (media: string) => ({
				matches: media === query && compact,
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			}));
			const { wrapper } = mountComponent(ClientSettingsDialog);
			await wrapper.get('[data-cy="open-preferences"]').trigger("click");
			await flushPromises();
			const list = document.querySelector<HTMLElement>(".prefs-nav")!;
			const panel = document.querySelector<HTMLElement>(".prefs-panel")!;
			const tab = (name: string) =>
				list.querySelector<HTMLButtonElement>(`[data-cy=prefs-tab-${name}]`)!;
			expect(list.getAttribute("aria-orientation")).toBe(orientation);
			expect(tab("playback").getAttribute("aria-label")).toBe("播放与缓冲");
			expect(tab("playback").textContent).toContain(compact ? "播放" : "播放与缓冲");
			expect(tab("playback").tabIndex).toBe(-1);
			tab("appearance").focus();
			for (const [key, expected] of [
				[back, "advanced"],
				[forward, "appearance"],
				["End", "advanced"],
				["Home", "appearance"],
				[forward, "playback"],
			]) {
				panel.scrollTop = 107;
				document.activeElement!.dispatchEvent(
					new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
				);
				await nextTick();
				const selected = tab(expected);
				expect(document.activeElement).toBe(selected);
				expect(selected.tabIndex).toBe(0);
				expect(selected.getAttribute("aria-selected")).toBe("true");
				expect(selected.getAttribute("aria-controls")).toBe(panel.id);
				expect(panel.getAttribute("aria-labelledby")).toBe(selected.id);
				expect(panel.scrollTop).toBe(0);
			}
		},
	);

	it("attaches every nested preferences list to the rotated fullscreen player", async () => {
		const { wrapper, appStore } = mountComponent(ClientSettingsDialog, {
			global: { provide: { [PlayerFullscreenKey as symbol]: { rotated: true } } },
		});
		const player = document.createElement("div");
		player.classList.add("player-fullscreen", "player-rotated");
		document.body.appendChild(player);
		appStore.setFullscreen(true);
		(wrapper.vm as unknown as { open: () => void }).open();
		await flushPromises();
		document.querySelector<HTMLElement>('[data-cy="prefs-tab-playback"]')!.click();
		await nextTick();
		const selects = wrapper.findAllComponents(VSelect);
		expect(selects).toHaveLength(3);
		for (const select of selects) {
			expect(select.props("menuProps")).toMatchObject({
				attach: ".player-fullscreen",
				locationStrategy: "static",
			});
		}
		appStore.setFullscreen(false);
		await nextTick();
		expect(selects[0].props("menuProps")).toMatchObject({
			attach: false,
			locationStrategy: "connected",
		});
	});

	it("exposes audioBoost inside VideoSettings audio submenu", async () => {
		vi.stubGlobal("AudioContext", class {});
		const Harness = defineComponent({
			components: { VideoSettings },
			setup() {
				return { controls: useMediaPlayer() };
			},
			template: "<VideoSettings />",
		});
		const { wrapper, roomStore } = mountComponent(Harness, {
			attachTo: document.body,
		});
		const controls = (wrapper.vm as unknown as { controls: ReturnType<typeof useMediaPlayer> })
			.controls;
		controls.setPlayer({
			play: vi.fn(),
			pause: vi.fn(),
			getPosition: () => 0,
			setPosition: vi.fn(),
			getVolume: () => 100,
			setVolume: vi.fn(),
			setMuted: vi.fn(),
			setAudioBoost: vi.fn(),
			getAudioBoost: () => 100,
			isAudioBoostSupported: () => true,
		} as unknown as MediaPlayerWithAudioBoost);
		controls.apiReady.value = true;
		roomStore.applySync({
			currentSource: {
				service: "direct",
				id: "https://example.test/video.mp4",
				length: 120,
			},
		});
		await nextTick();
		await wrapper.get('[data-cy="player-settings-toggle"]').trigger("click");
		await flushPromises();

		const audioItem = document.body.querySelector<HTMLElement>(
			'[data-cy="player-audio-toggle"]',
		);
		expect(audioItem).not.toBeNull();
		audioItem?.click();
		await flushPromises();

		expect(
			document.body.querySelector('[data-cy="video-settings-audio-boost"]'),
		).not.toBeNull();
		controls.setPlayer(null);
		wrapper.unmount();
	});

	it("opens companion sidebar with Chat and Members tabs in temporary rooms and handles KeyT/Escape cleanly", async () => {
		localStorage.setItem("token", "component-test-token");
		vi.spyOn(OttSfx.prototype, "loadSfx").mockResolvedValue(undefined);
		const { wrapper, usersStore, connection } = mountComponent(Room, {
			attachTo: document.body,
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
		connection.connected.value = true;
		connection.active.value = true;
		usersStore.setYou({ action: "you", info: { id: "u1" } });
		usersStore.initUsers([
			{
				id: "u1",
				name: "Host",
				isLoggedIn: false,
				role: Role.Owner,
				status: PlayerStatus.ready,
			},
		]);
		await flushPromises();
		connection.mockReceive({
			action: "sync",
			name: "temp-ux-room",
			title: "",
			description: "",
			isTemporary: true,
			isPlaying: false,
			playbackPosition: 0,
			queue: [],
			currentSource: null,
		});
		await flushPromises();
		await nextTick();

		expect(wrapper.find(".notes-sidebar").exists()).toBe(true);
		expect(wrapper.find('[data-cy="sidebar-tab-chat"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="sidebar-tab-members"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="sidebar-tab-notes"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="room-header-invite"]').exists()).toBe(true);
		expect(wrapper.find(".sidebar-chat-target .chat").exists()).toBe(true);

		// KeyT focuses docked chat input; Escape blurs without collapsing sidebar
		document.body.dispatchEvent(
			new KeyboardEvent("keydown", {
				code: "KeyT",
				key: "t",
				bubbles: true,
				cancelable: true,
			}),
		);
		await nextTick();
		const chatInput = wrapper.get('[data-cy="chat-input"] input').element as HTMLInputElement;
		expect(document.activeElement).toBe(chatInput);

		chatInput.dispatchEvent(
			new KeyboardEvent("keydown", {
				code: "Escape",
				key: "Escape",
				bubbles: true,
				cancelable: true,
			}),
		);
		await nextTick();
		expect(document.activeElement).not.toBe(chatInput);
		expect(wrapper.find(".notes-sidebar").exists()).toBe(true);

		// Switch to Members tab inside companion sidebar
		await wrapper.get('[data-cy="sidebar-tab-members"]').trigger("click");
		await nextTick();
		expect(wrapper.find('[data-cy="sidebar-members"]').isVisible()).toBe(true);

		wrapper.unmount();
	});
});
