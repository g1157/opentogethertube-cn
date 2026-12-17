import { flushPromises } from "@vue/test-utils";
import { nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerStatus, Role } from "ott-common/models/types";
import { Grants, parseIntoGrantMask } from "ott-common/permissions";
import App from "@/App.vue";
import Room from "@/views/Room.vue";
import AddPreview from "@/components/AddPreview.vue";
import KeepRoomBanner from "@/components/KeepRoomBanner.vue";
import RoomFollowButton from "@/components/RoomFollowButton.vue";
import RoomNotes from "@/components/RoomNotes.vue";
import RoomSettingsForm from "@/components/RoomSettingsForm.vue";
import PermissionsEditor from "@/components/PermissionsEditor.vue";
import VideoQueueItemEditDialog from "@/components/VideoQueueItemEditDialog.vue";
import { useRoomSidebar } from "@/components/composables/room-sidebar";
import vuetify from "@/plugins/vuetify";
import { createTestPinia, useRoomStore } from "@/store";
import { flush, mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/common-http", () => ({ API }));
vi.mock("@/edge-preview", () => ({ isEdgePreview: true }));

function mountEdgeApp() {
	return mountComponent(App, {
		global: {
			stubs: {
				RouterView: { template: '<div data-testid="room-route" />' },
				Notifier: true,
				LogInForm: true,
				CreateRoomForm: true,
			},
		},
	});
}

describe("Cloudflare guest identity and room ownership", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		const storage = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
			removeItem: (key: string) => storage.delete(key),
		});
		vi.stubGlobal("innerWidth", 1280);
		vuetify.display.update();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vuetify.display.update();
	});

	it("waits for the guest token before mounting room routes or enabling creation", async () => {
		let grantToken!: (value: { data: { token: string } }) => void;
		API.get.mockReturnValue(
			new Promise(resolve => {
				grantToken = resolve;
			}),
		);
		const { wrapper, router } = mountEdgeApp();
		await router.isReady();
		await flushPromises();

		expect(API.get).toHaveBeenCalledTimes(1);
		// The guest nickname follows this header, so the UI language is sent with the request.
		expect(API.get).toHaveBeenCalledWith(
			"/auth/grant",
			expect.objectContaining({
				headers: expect.objectContaining({ "Accept-Language": expect.any(String) }),
			}),
		);
		expect(wrapper.find('[data-testid="room-route"]').exists()).toBe(false);
		expect((wrapper.get(".nav-create").element as HTMLButtonElement).disabled).toBe(true);

		grantToken({ data: { token: "edge-test-token" } });
		await flushPromises();
		expect(localStorage.getItem("token")).toBe("edge-test-token");
		expect(wrapper.find('[data-testid="room-route"]').exists()).toBe(true);
		expect((wrapper.get(".nav-create").element as HTMLButtonElement).disabled).toBe(false);
		expect(API.get).toHaveBeenCalledTimes(1);
	});

	it("recovers a failed identity request without starting unauthenticated room requests", async () => {
		// The bootstrap retries a transient failure with backoff before surfacing anything,
		// so the prompt only appears once the whole retry budget is spent.
		// Only the timers the backoff uses: faking setImmediate would hang flushPromises.
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		API.get.mockRejectedValueOnce(new Error("Network unavailable"));
		API.get.mockRejectedValueOnce(new Error("Network unavailable"));
		API.get.mockRejectedValueOnce(new Error("Network unavailable"));
		API.get.mockResolvedValueOnce({ data: { token: "retried-edge-token" } });
		const { wrapper, router } = mountEdgeApp();
		// The router's initial navigation needs a tick of the faked timers before it settles.
		await vi.advanceTimersByTimeAsync(0);
		await router.isReady();
		await flushPromises();

		expect(wrapper.find('[data-testid="room-route"]').exists()).toBe(false);
		await vi.advanceTimersByTimeAsync(6000);
		await flushPromises();
		expect(wrapper.get('[role="status"]').text()).toContain("重试");
		expect(API.get).toHaveBeenCalledTimes(3);
		await wrapper.get('[role="status"] button').trigger("click");
		await flushPromises();

		expect(wrapper.find('[data-testid="room-route"]').exists()).toBe(true);
		expect(localStorage.getItem("token")).toBe("retried-edge-token");
		expect(API.get.mock.calls).toEqual([
			["/auth/grant", expect.anything()],
			["/auth/grant", expect.anything()],
			["/auth/grant", expect.anything()],
			["/auth/grant", expect.anything()],
		]);
	});

	it("lets the browser's guest owner save grants and hides the editor from other guests", async () => {
		const grants = new Grants();
		API.get.mockResolvedValue({
			data: {
				name: "edge-room",
				title: "Edge room",
				description: "",
				isTemporary: false,
				visibility: "unlisted",
				queueMode: "manual",
				queue: [],
				users: [],
				grants: JSON.parse(JSON.stringify(grants)),
				autoSkipSegmentCategories: [],
				restoreQueueBehavior: "always",
				enableVoteSkip: false,
				hasOwner: true,
			},
		});
		API.patch.mockResolvedValue({ data: { success: true } });
		const { wrapper, appStore, roomStore, usersStore } = mountComponent(RoomSettingsForm);
		roomStore.name = "edge-room";
		roomStore.hasOwner = true;
		usersStore.users = new Map([
			[
				"owner",
				{
					id: "owner",
					name: "访客房主",
					isLoggedIn: false,
					role: Role.Owner,
					status: PlayerStatus.ready,
				},
			],
		]);
		usersStore.you = { id: "owner" };
		await flushPromises();
		await new Promise(resolve => setTimeout(resolve, 0));

		expect(appStore.user).toBeNull();
		expect(wrapper.findComponent(PermissionsEditor).exists()).toBe(true);
		// Panels are lazy and closed by default: open the group before touching a checkbox.
		await wrapper
			.get('[data-cy="perm-group-playback"] .v-expansion-panel-title')
			.trigger("click");
		await flushPromises();
		const play = wrapper.get('[data-cy="perm-chk-playback.play-pause-0"] input');
		const before = (play.element as HTMLInputElement).checked;
		expect((play.element as HTMLInputElement).disabled).toBe(false);
		await play.trigger("click");
		expect((play.element as HTMLInputElement).checked).toBe(!before);
		expect((wrapper.get('[data-cy="save"]').element as HTMLButtonElement).disabled).toBe(false);
		await wrapper.get('[data-cy="save"]').trigger("click");
		await flushPromises();

		expect(API.patch).toHaveBeenCalled();
		const [route, settings] = API.patch.mock.calls.at(-1)!;
		expect(route).toBe("/room/edge-room");
		const submitted = JSON.parse(JSON.stringify(settings));
		const savedGrants = new Grants(submitted.grants);
		expect(
			Boolean(
				savedGrants.getMask(Role.UnregisteredUser) &
					parseIntoGrantMask(["playback.play-pause"]),
			),
		).toBe(!before);
		expect(wrapper.find('[data-cy="select-restore-queue"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="input-auto-skip"]').exists()).toBe(false);
		expect(wrapper.find(".room-password-settings").exists()).toBe(false);
		expect(wrapper.find('[data-cy="btn-set-password"]').exists()).toBe(false);

		usersStore.users.get("owner")!.role = Role.UnregisteredUser;
		await flushPromises();
		expect(wrapper.findComponent(PermissionsEditor).exists()).toBe(false);
	}, 20_000);

	it("hides the current-source editor entry in edge preview", async () => {
		localStorage.setItem("token", "edge-test-token");
		vi.stubGlobal("matchMedia", () => ({
			matches: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
		}));
		vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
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
		page.connection.connected.value = true;
		page.connection.active.value = true;
		page.roomStore.applySync({
			currentSource: {
				service: "direct",
				id: "https://example.test/episode.mp4",
				title: "Episode",
				length: 60,
			},
			isPlaying: true,
		});
		page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback",
			"manage-queue.edit",
		]);
		await flushPromises();
		await nextTick();
		expect(page.wrapper.find('[data-cy="edit-current-source"]').exists()).toBe(false);
	});
});

describe("Cloudflare edge preview UI gates", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		const storage = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => storage.set(key, value),
			removeItem: (key: string) => storage.delete(key),
		});
		vi.stubGlobal("innerWidth", 1280);
		vuetify.display.update();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vuetify.display.update();
	});

	it("hides the keep-room banner in edge preview", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		roomStore.name = "edge-temp";
		roomStore.isTemporary = true;
		roomStore.hasOwner = false;
		roomStore.queue = [
			{ service: "direct", id: "https://example.test/a.mp4", title: "Episode" },
		];
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(false);
	});

	it("hides room follow controls and skips follow requests in edge preview", async () => {
		const { wrapper, appStore, roomStore } = mountComponent(RoomFollowButton);
		appStore.user = { username: "owner", discordLinked: false };
		roomStore.name = "edge-room";
		roomStore.isTemporary = false;
		await flushPromises();
		await nextTick();

		expect(wrapper.find('[data-cy="room-follow"]').exists()).toBe(false);
		expect(API.get).not.toHaveBeenCalled();
	});

	it("hides room notes and the notes tab in edge preview", async () => {
		const { wrapper } = mountComponent(RoomNotes);
		await nextTick();
		expect(wrapper.find(".room-notes").exists()).toBe(false);
		expect(wrapper.find('[data-cy="note-input"]').exists()).toBe(false);

		createTestPinia();
		const roomStore = useRoomStore();
		roomStore.isTemporary = false;
		const sidebar = useRoomSidebar({
			hasRoomSync: ref(true),
			mdAndUp: ref(false),
			videoSideEl: ref<HTMLDivElement | null>(null),
		});
		expect(sidebar.showNotesTab.value).toBe(false);
		expect(sidebar.showNotesTabButton.value).toBe(false);
	});

	it("hides subtitle uploads and keeps the video URL read-only in edge preview", async () => {
		API.patch.mockResolvedValue({ data: { success: true } });
		const item = {
			service: "direct" as const,
			id: "https://example.test/old.mp4",
			title: "Old",
			subtitleUrl: "https://example.test/subs.vtt",
		};
		const { roomStore } = mountComponent(VideoQueueItemEditDialog, {
			props: { modelValue: true, item, isPreview: false, canEditItem: true },
		});
		roomStore.name = "edge-room";
		await flushPromises();
		await nextTick();

		expect(document.querySelector('[data-cy="edit-subtitle-upload"]')).toBeNull();
		const urlInput = document.querySelector(
			'[data-cy="edit-video-url"] input',
		) as HTMLInputElement;
		expect(urlInput).not.toBeNull();
		expect(urlInput.readOnly).toBe(true);

		const subtitleInput = document.querySelector(
			'[data-cy="edit-subtitle-url"] input',
		) as HTMLInputElement;
		subtitleInput.value = "https://example.test/new-subs.vtt";
		subtitleInput.dispatchEvent(new Event("input", { bubbles: true }));
		(document.querySelector('[data-cy="edit-save"]') as HTMLElement).click();
		await flushPromises();

		expect(API.patch).toHaveBeenCalledWith("/room/edge-room/queue", {
			service: "direct",
			id: "https://example.test/old.mp4",
			subtitleUrl: "https://example.test/new-subs.vtt",
		});
	});

	it("blocks multi-line batch import in edge preview without calling the preview API", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => ({ searchEnabled: true }),
			}),
		);
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await flushPromises();

		await wrapper
			.get('[data-cy="add-preview-input"] textarea')
			.setValue("https://example.test/one.mp4\nhttps://example.test/two.mp4");
		await vi.advanceTimersByTimeAsync(1100);
		await flush();
		await nextTick();

		expect(API.get).not.toHaveBeenCalled();
		expect(wrapper.get('[data-cy="add-preview-error"]').text()).toContain(
			"预览版暂不支持多行批量导入",
		);
	});
});
