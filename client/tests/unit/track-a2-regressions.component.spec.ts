import { describe, expect, it, vi, afterEach } from "vitest";
import { flushPromises } from "@vue/test-utils";
import AddPreview from "@/components/AddPreview.vue";
import VideoQueueItem from "@/components/VideoQueueItem.vue";
import UserList from "@/components/UserList.vue";
import ToastNotification from "@/components/ToastNotification.vue";
import { QueueMode, Role, PlayerStatus, type RoomUserInfo } from "ott-common/models/types";
import { Grants } from "ott-common/permissions";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { ToastStyle } from "@/models/toast";
import { mountComponent } from "./component-test-utils";

describe("Track A-2 regressions", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("exposes setAddPreviewText on AddPreview for chat link clicks (A-U1)", () => {
		const { wrapper } = mountComponent(AddPreview);
		const vm = wrapper.vm as unknown as {
			openEmby?: () => void;
			setAddPreviewText?: (text: string) => void;
		};
		expect(typeof vm.openEmby).toBe("function");
		expect(typeof vm.setAddPreviewText).toBe("function");
		expect(() => vm.setAddPreviewText?.("https://example.com/video.mp4")).not.toThrow();
	});

	it("computes vote count in VideoQueueItem without calling useStore inside computed (A-U2)", async () => {
		const { wrapper, store } = mountComponent(VideoQueueItem, {
			props: {
				item: {
					service: "youtube",
					id: "abc123",
					title: "Voted video",
					length: 120,
				},
				isPreview: false,
			},
		});
		store.state.room.queueMode = QueueMode.Vote;
		store.state.room.voteCounts = new Map([["youtubeabc123", 4]]);
		await flushPromises();
		expect(wrapper.text()).toContain("4");
	});

	it("shares password policy checks across login/register and account settings (A-U5)", () => {
		expect(meetsPasswordPolicy("short1")).toBe(false);
		expect(meetsPasswordPolicy("alllowercase")).toBe(false);
		expect(meetsPasswordPolicy("12345678")).toBe(false);
		expect(meetsPasswordPolicy("password1")).toBe(true);
		expect(meetsPasswordPolicy("Password")).toBe(true);
	});

	it("hides empty user action menu when viewer has no moderation permissions (A-U6)", () => {
		const viewer: RoomUserInfo = {
			id: "u1",
			name: "Viewer",
			isLoggedIn: false,
			role: Role.UnregisteredUser,
			status: PlayerStatus.ready,
		};
		const other: RoomUserInfo = {
			id: "u2",
			name: "GuestTwo",
			isLoggedIn: false,
			role: Role.UnregisteredUser,
			status: PlayerStatus.ready,
		};
		const { wrapper, store } = mountComponent(UserList, {
			props: { users: [viewer, other] },
		});
		store.state.users.you = viewer;
		store.state.users.users = new Map([
			[viewer.id, viewer],
			[other.id, other],
		]);
		store.state.room.grants = new Grants();
		expect(wrapper.find(".user-actions").exists()).toBe(false);
	});

	it("arms auto-dismiss timer when ToastNotification switches from persistent to normal (A-U7)", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const toastId = Symbol("t-persist");
		const { wrapper, store } = mountComponent(ToastNotification, {
			props: {
				toast: {
					id: toastId,
					content: "arrived while expanded",
					style: ToastStyle.Neutral,
					duration: 2000,
				},
				persistent: true,
			},
		});
		store.state.toast.notifications = [
			{
				id: toastId,
				content: "arrived while expanded",
				style: ToastStyle.Neutral,
				duration: 2000,
			},
		];
		await vi.advanceTimersByTimeAsync(5000);
		expect(store.state.toast.notifications).toHaveLength(1);

		await wrapper.setProps({ persistent: false });
		await vi.advanceTimersByTimeAsync(2100);
		expect(store.state.toast.notifications).toHaveLength(0);
	});
});
