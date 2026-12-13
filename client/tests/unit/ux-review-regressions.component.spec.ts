import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import LogInForm from "@/components/LogInForm.vue";
import RoomPasswordDialog from "@/components/RoomPasswordDialog.vue";
import UserList from "@/components/UserList.vue";
import VideoControls from "@/components/controls/VideoControls.vue";
import Room from "@/views/Room.vue";
import { ToastStyle } from "@/models/toast";
import { PlayerFullscreenKey } from "@/util/player-fullscreen";
import { RoomRequestType } from "ott-common/models/messages";
import { OttWebsocketError, PlayerStatus, Role } from "ott-common/models/types";
import { flush, mountComponent } from "./component-test-utils";

const { preview } = vi.hoisted(() => ({
	preview: { enabled: false },
}));

vi.mock("@/edge-preview", () => ({
	get isEdgePreview() {
		return preview.enabled;
	},
}));

describe("UX review regressions", () => {
	beforeEach(() => {
		preview.enabled = false;
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("disables playback controls in an empty room while keeping settings and fullscreen enabled", async () => {
		const { wrapper, store } = mountComponent(VideoControls, {
			props: { sliderPosition: 0, truePosition: 0, controlsVisible: true, mode: "in-video" },
			global: { provide: { [PlayerFullscreenKey as symbol]: { toggle: vi.fn() } } },
		});
		store.state.room.grants.setRoleGrants(Role.UnregisteredUser, [
			"playback.play-pause",
			"playback.seek",
			"playback.skip",
			"playback.speed",
		]);
		await nextTick();

		expect(wrapper.get('[data-cy="playback-toggle"]').attributes("disabled")).toBeDefined();
		expect(wrapper.get('[data-cy="volume-toggle"]').attributes("disabled")).toBeDefined();
		expect(
			wrapper.get('[data-cy="player-settings-toggle"]').attributes("disabled"),
		).toBeUndefined();
		expect(wrapper.get('[aria-label="切换全屏"]').attributes("disabled")).toBeUndefined();
	});

	it("suppresses own non-undoable room events, ignores ApplySettingsRequest, and avoids double add toasts", async () => {
		const { store } = mountComponent(UserList, { props: { users: [] } });
		store.commit("users/SET_YOU", { info: { id: "me" } });

		await store.dispatch("event", {
			action: "event",
			request: { type: RoomRequestType.ApplySettingsRequest, settings: { title: "New" } },
			user: { id: "me", name: "访客", isLoggedIn: false },
			additional: {},
		});
		expect(store.state.toast.notifications).toHaveLength(0);

		await store.dispatch("event", {
			action: "event",
			request: { type: RoomRequestType.PlaybackRequest, state: true },
			user: { id: "me", name: "访客", isLoggedIn: false },
			additional: {},
		});
		expect(store.state.toast.notifications).toHaveLength(0);

		// Main server: adding a video replaces the local success toast with one undoable event toast.
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Success,
			content: "视频已添加",
			duration: 5000,
		});
		await store.dispatch("event", {
			action: "event",
			request: { type: RoomRequestType.AddRequest },
			user: { id: "me", name: "访客", isLoggedIn: false },
			additional: { video: { service: "direct", id: "a.mp4", title: "Clip A" } },
		});
		expect(store.state.toast.notifications).toHaveLength(1);
		expect(store.state.toast.notifications[0].event?.request.type).toBe(
			RoomRequestType.AddRequest,
		);

		// Edge preview: undo is unavailable, so own AddRequest is suppressed and only the local toast remains.
		store.commit("toast/CLEAR_ALL_TOASTS");
		preview.enabled = true;
		store.commit("toast/ADD_TOAST", {
			style: ToastStyle.Success,
			content: "视频已添加",
			duration: 5000,
		});
		await store.dispatch("event", {
			action: "event",
			request: { type: RoomRequestType.AddRequest },
			user: { id: "me", name: "访客", isLoggedIn: false },
			additional: { video: { service: "direct", id: "b.mp4", title: "Clip B" } },
		});
		expect(store.state.toast.notifications).toHaveLength(1);
		expect(store.state.toast.notifications[0].content).toBe("视频已添加");
	});

	it("gives LogInForm a visible close button, password visibility toggle and accessible Discord contrast", async () => {
		const { wrapper } = mountComponent(LogInForm);
		await flush();

		await wrapper.get('[data-cy="login-close"]').trigger("click");
		expect(wrapper.emitted("shouldClose")).toHaveLength(1);

		const input = wrapper.get('[data-cy="login-password"] input').element as HTMLInputElement;
		expect(input.type).toBe("password");
		await wrapper.get('[data-cy="login-password-toggle"]').trigger("click");
		expect(input.type).toBe("text");

		expect(wrapper.get(".discord-login-btn").attributes("style")).not.toContain("#7289DA");
	});

	it("allows toggling password visibility in RoomPasswordDialog", async () => {
		const { wrapper } = mountComponent(RoomPasswordDialog, {
			props: { modelValue: true, roomName: "secret" },
			global: {
				stubs: {
					VDialog: {
						props: ["modelValue"],
						template: '<div v-if="modelValue"><slot /></div>',
					},
				},
			},
		});
		await flush();

		const input = wrapper.get('[data-cy="input-join-room-password"] input')
			.element as HTMLInputElement;
		expect(input.type).toBe("password");
		await wrapper.get('[data-cy="btn-toggle-join-room-password"]').trigger("click");
		expect(input.type).toBe("text");
	});

	it("keeps UserList rename button accessible name aligned with visible text", () => {
		const { wrapper } = mountComponent(UserList, {
			props: {
				users: [
					{
						id: "1",
						name: "Alice",
						role: Role.UnregisteredUser,
						isLoggedIn: false,
						status: PlayerStatus.ready,
					},
				],
			},
		});
		const renameBtn = wrapper.findAll("button").find(btn => btn.text().includes("改名"));
		expect(renameBtn).toBeDefined();
		expect(renameBtn?.attributes("aria-label")).toBeUndefined();
	});

	it("hides the footer when the disconnected overlay is displayed", async () => {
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
		await nextTick();
		expect(wrapper.get(".room-footer").isVisible()).toBe(true);

		connection.kickReason.value = OttWebsocketError.ROOM_NOT_FOUND;
		// The async overlay can still be loading its styles when the last test unmounts.
		await nextTick();
		await vi.dynamicImportSettled();
		await nextTick();
		expect(wrapper.get(".room-footer").isVisible()).toBe(false);
		wrapper.unmount();
	});
});
