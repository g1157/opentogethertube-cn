import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import { createTestPinia, useRoomStore, useSettingsStore, useToastStore } from "@/store";
import { clampSidebarWidth, useRoomSidebar } from "@/components/composables/room-sidebar";
import { useRoomInvite } from "@/components/composables/room-invite";
import { useRoomCommands } from "@/components/composables/room-commands";
import { useCaptions, usePlaybackRate, useVolume } from "@/components/composables/media-player";
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from "@/stores/settings";
import { defineComponent } from "vue";

describe("room composables", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	function setupStores() {
		createTestPinia();
		return {
			roomStore: useRoomStore(),
			settingsStore: useSettingsStore(),
			toastStore: useToastStore(),
		};
	}

	describe("useRoomSidebar", () => {
		it("clamps sidebar width, falls back from notes on temporary rooms, and resizes via keyboard", async () => {
			expect(clampSidebarWidth(100)).toBe(MIN_SIDEBAR_WIDTH);
			expect(clampSidebarWidth(999)).toBe(MAX_SIDEBAR_WIDTH);

			const { roomStore, settingsStore } = setupStores();
			roomStore.isTemporary = false;
			settingsStore.notesPanelOpen = true;
			settingsStore.sidebarWidth = 340;
			const hasRoomSync = ref(true);
			const mdAndUp = ref(true);
			const videoSideEl = ref<HTMLDivElement | null>(null);

			const sidebar = useRoomSidebar({ hasRoomSync, mdAndUp, videoSideEl });
			expect(sidebar.showNotesSidebar.value).toBe(true);
			expect(sidebar.chatDockedInSidebar.value).toBe(true);

			sidebar.switchSidebarTab("notes");
			expect(sidebar.sidebarTab.value).toBe("notes");
			expect(sidebar.chatDockedInSidebar.value).toBe(false);

			// Temporary rooms hide notes and revert sidebar tab back to chat.
			roomStore.isTemporary = true;
			await nextTick();
			expect(sidebar.showNotesTab.value).toBe(false);
			expect(sidebar.sidebarTab.value).toBe("chat");

			// ArrowLeft widens, Home resets.
			const preventDefault = vi.fn();
			sidebar.onSidebarResizeKeydown({
				key: "ArrowLeft",
				preventDefault,
			} as unknown as KeyboardEvent);
			expect(preventDefault).toHaveBeenCalledTimes(1);
			expect(settingsStore.sidebarWidth).toBe(356);

			sidebar.onSidebarResizeKeydown({
				key: "Home",
				preventDefault,
			} as unknown as KeyboardEvent);
			expect(settingsStore.sidebarWidth).toBeNull();

			sidebar.toggleSidebar();
			expect(settingsStore.notesPanelOpen).toBe(false);
			expect(sidebar.showNotesExpandButton.value).toBe(true);
		});
	});

	describe("useRoomInvite", () => {
		it("copies invite link, toggles copied badge briefly, and falls back to modal on clipboard error", async () => {
			const previousPath = window.location.pathname;
			window.history.replaceState({}, "", "/room/cinema-room");
			const { roomStore, toastStore } = setupStores();
			roomStore.name = "cinema-room";
			const hasRoomSync = ref(true);
			const selectLink = vi.fn();
			const inviteCard = ref({ selectLink });
			const writeText = vi.fn().mockResolvedValue(undefined);
			Object.defineProperty(navigator, "clipboard", {
				value: { writeText },
				configurable: true,
			});

			let invite!: ReturnType<typeof useRoomInvite>;
			const Host = defineComponent({
				setup() {
					invite = useRoomInvite({
						hasRoomSync,
						t: key => key,
						inviteCard,
					});
					return {};
				},
				template: "<div />",
			});
			const wrapper = mount(Host);

			try {
				await invite.copyRoomInvite();
				expect(writeText).toHaveBeenCalledWith(invite.roomLink.value);
				expect(invite.headerInviteCopied.value).toBe(true);
				expect(toastStore.notifications.at(-1)?.content).toBe("share-invite.copied");
				vi.advanceTimersByTime(2000);
				expect(invite.headerInviteCopied.value).toBe(false);

				writeText.mockRejectedValueOnce(new Error("denied"));
				await invite.copyRoomInvite();
				expect(invite.showInvite.value).toBe(true);
				expect(selectLink).toHaveBeenCalledTimes(1);

				// Changing room clears modal & copied state synchronously.
				roomStore.name = "other-room";
				expect(invite.showInvite.value).toBe(false);
			} finally {
				wrapper.unmount();
				window.history.replaceState({}, "", previousPath);
			}
		});

		it("shares room title and link through the system sheet and falls back to the dialog on failure", async () => {
			const previousPath = window.location.pathname;
			window.history.replaceState({}, "", "/room/cinema-room");
			const { roomStore } = setupStores();
			roomStore.name = "cinema-room";
			roomStore.title = "Friday Night";
			const hasRoomSync = ref(true);
			const selectLink = vi.fn();
			const inviteCard = ref({ selectLink });
			const share = vi
				.fn()
				.mockRejectedValueOnce(new DOMException("cancelled", "AbortError"))
				.mockResolvedValueOnce(undefined)
				.mockRejectedValueOnce(new Error("unavailable"));
			const canShare = vi.fn().mockReturnValue(true);
			vi.stubGlobal("navigator", { share, canShare });

			let invite!: ReturnType<typeof useRoomInvite>;
			const Host = defineComponent({
				setup() {
					invite = useRoomInvite({
						hasRoomSync,
						t: key => key,
						inviteCard,
					});
					return {};
				},
				template: "<div />",
			});
			const wrapper = mount(Host);

			try {
				await invite.shareRoom();
				expect(share).toHaveBeenNthCalledWith(1, {
					title: "share-invite.share-title",
					text: "share-invite.share-text",
					url: invite.roomLink.value,
				});
				expect(invite.showInvite.value).toBe(false);

				await invite.shareRoom();
				expect(invite.showInvite.value).toBe(false);

				await invite.shareRoom();
				expect(invite.showInvite.value).toBe(true);
				expect(selectLink).toHaveBeenCalledTimes(1);
				expect(share).toHaveBeenCalledTimes(3);
			} finally {
				wrapper.unmount();
				vi.unstubAllGlobals();
				window.history.replaceState({}, "", previousPath);
			}
		});
	});

	describe("useRoomCommands", () => {
		it("toggles command palette with Ctrl+K and dispatches playback rate and queue commands", () => {
			const { settingsStore } = setupStores();
			const push = vi.fn().mockResolvedValue(undefined);
			const setPlaybackRate = vi.fn();
			const skip = vi.fn();
			const playNow = vi.fn();
			const cancelPreparation = vi.fn();
			const activateVideoControls = vi.fn();
			const toggleFullscreen = vi.fn();
			const openPreferences = vi.fn();
			const playbackRate = usePlaybackRate();
			playbackRate.reportAvailableRates([0.5, 1, 1.5, 2]);
			playbackRate.setRoomRate(1);
			const captions = useCaptions();
			captions.resetForSource();

			let commands!: ReturnType<typeof useRoomCommands>;
			const Host = defineComponent({
				setup() {
					commands = useRoomCommands({
						router: { push } as never,
						roomapi: { setPlaybackRate, skip, playNow } as never,
						granted: () => true,
						currentSource: ref({ service: "direct", id: "video-1", title: "Demo" }),
						player: { player: ref(null) } as never,
						volume: {
							volume: ref(50),
							prevVolume: ref(50),
							isMuted: ref(false),
							duckFactor: ref(1),
							preparationFactor: ref(1),
						} as ReturnType<typeof useVolume>,
						playbackRate,
						captions,
						danmakuAvailable: ref(true),
						toggleFullscreen,
						activateVideoControls,
						chat: ref(null),
						chatOpen: ref(false),
						chatDockedInSidebar: ref(false),
						voice: {
							available: ref(false),
							joined: ref(false),
							join: vi.fn(),
							leave: vi.fn(),
							toggleMute: vi.fn(),
						},
						sidebar: {
							toggle: vi.fn(),
							switchTab: vi.fn(),
						},
						queueTab: ref(0),
						pendingAdd: ref(null),
						settingsTabLoaded: ref(false),
						roomSettingsForm: ref(null),
						goTo: vi.fn(),
						cancelPreparation,
						openPreferences,
					});
					return {};
				},
				template: "<div />",
			});
			const wrapper = mount(Host);

			try {
				window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", ctrlKey: true }));
				expect(commands.commandPaletteLoaded.value).toBe(true);
				expect(commands.commandPaletteOpen.value).toBe(true);

				window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", ctrlKey: true }));
				expect(commands.commandPaletteOpen.value).toBe(false);

				commands.stepPlaybackRate(1);
				expect(setPlaybackRate).toHaveBeenCalledWith(1.5);

				commands.skipVideo();
				expect(cancelPreparation).toHaveBeenCalledTimes(1);
				expect(skip).toHaveBeenCalledTimes(1);

				commands.toggleLayoutCommand();
				expect(settingsStore.roomLayout).toBe("theater");

				commands.openPreferences();
				expect(openPreferences).toHaveBeenCalledTimes(1);
			} finally {
				wrapper.unmount();
			}
		});
	});
});
