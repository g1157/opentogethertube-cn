import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";

vi.mock("@/common-http", () => ({
	API: {
		get: vi.fn(),
		post: vi.fn(),
		put: vi.fn(),
		delete: vi.fn(),
		patch: vi.fn(),
	},
}));

import { API } from "@/common-http";
import RoomFollowButton from "@/components/RoomFollowButton.vue";
import NotificationBell from "@/components/NotificationBell.vue";
import { flush, mountComponent } from "./component-test-utils";

const mockedGet = vi.mocked(API.get);
const mockedPut = vi.mocked(API.put);
const mockedPost = vi.mocked(API.post);

describe("community UI components", () => {
	beforeEach(() => {
		mockedGet.mockReset();
		mockedPut.mockReset();
		mockedPost.mockReset();
	});

	describe("RoomFollowButton", () => {
		it("asks guests to log in instead of calling the follow API", async () => {
			const { wrapper, miscStore, roomStore } = mountComponent(RoomFollowButton);
			roomStore.name = "movie";
			roomStore.isTemporary = false;
			await nextTick();
			await flush();

			await wrapper.get('[data-cy="room-follow"]').trigger("click");
			await flush();

			expect(miscStore.showLoginForm).toBe(true);
			expect(mockedPut).not.toHaveBeenCalled();
		});

		it("does not overwrite a successful follow with an older read", async () => {
			let resolve!: (v: any) => void;
			mockedGet.mockImplementationOnce(
				() =>
					new Promise(r => {
						resolve = r;
					}),
			);
			mockedPut.mockResolvedValue({ data: { success: true, following: true } });
			const { wrapper, appStore, roomStore } = mountComponent(RoomFollowButton);
			appStore.user = { username: "alice" } as never;
			roomStore.name = "movie";
			roomStore.isTemporary = false;
			await nextTick();
			const button = wrapper.get('[data-cy="room-follow"]');
			await button.trigger("click");
			await flush();
			resolve({ data: { success: true, following: false } });
			await flush();
			await nextTick();
			expect(button.attributes("aria-pressed")).toBe("true");
		});
		it("loads follow state and toggles it for logged-in users", async () => {
			mockedGet.mockResolvedValue({ data: { success: true, following: false } });
			mockedPut.mockResolvedValue({ data: { success: true, following: true } });
			const { wrapper, appStore, roomStore } = mountComponent(RoomFollowButton);
			appStore.user = { username: "alice" } as never;
			roomStore.name = "movie";
			roomStore.isTemporary = false;
			await nextTick();
			await flush();

			expect(mockedGet).toHaveBeenCalledWith("/room/movie/follow", { timeout: 10000 });
			const button = wrapper.get('[data-cy="room-follow"]');
			expect(button.attributes("aria-pressed")).toBe("false");

			await button.trigger("click");
			await flush();

			expect(mockedPut).toHaveBeenCalledWith("/room/movie/follow", undefined, {
				timeout: 10000,
			});
			expect(wrapper.get('[data-cy="room-follow"]').attributes("aria-pressed")).toBe("true");
		});
	});

	describe("NotificationBell", () => {
		it("keeps older pages, shares the poller and ignores obsolete reads", async () => {
			const { useInboxStore } = await import("@/stores/inbox");
			const page = (first: number) => ({
				data: {
					success: true,
					unreadCount: 2,
					notifications: Array.from({ length: 20 }, (_, i) => ({ id: first - i })),
				},
			});
			mockedGet.mockResolvedValue(page(60));
			const { wrapper, appStore } = mountComponent(NotificationBell);
			const store = useInboxStore();
			const stop = store.subscribe();
			appStore.user = { username: "first" } as never;
			await flush();
			expect(mockedGet).toHaveBeenCalledTimes(1);
			mockedGet.mockResolvedValueOnce(page(40));
			await store.load(true);
			await store.load();
			expect(store.notifications).toHaveLength(40);
			let finish!: (v: any) => void;
			mockedGet.mockImplementationOnce(
				() =>
					new Promise(r => {
						finish = r;
					}),
			);
			const old = store.load(true);
			appStore.user = { username: "next" } as never;
			finish(page(20));
			await old;
			await flush();
			expect(store.notifications).toHaveLength(20);
			stop();
			wrapper.unmount();
		});
		it("shows unread count and marks notifications read on click", async () => {
			const notification = {
				id: 5,
				type: "screening",
				title: "Movie Night is starting",
				body: "See you there",
				url: "/room/movie",
				readAt: null,
				createdAt: new Date().toISOString(),
			};
			mockedGet.mockResolvedValue({
				data: { success: true, notifications: [notification], unreadCount: 1 },
			});
			mockedPost.mockImplementationOnce(() => new Promise(() => undefined));

			const { wrapper, appStore, router } = mountComponent(NotificationBell);
			const pushSpy = vi.spyOn(router, "push").mockResolvedValue(undefined);
			appStore.user = { username: "alice" } as never;
			await nextTick();
			await flush();

			expect(mockedGet).toHaveBeenCalledWith("/notifications", {
				params: { limit: 20 },
				timeout: 10000,
				signal: expect.any(AbortSignal),
			});
			const bell = wrapper.get('[data-cy="notification-bell"]');
			expect(bell.attributes("aria-label")).toContain("1");

			await bell.trigger("click");
			await nextTick();
			await flush();
			await nextTick();

			const item = document.querySelector('[data-cy="notification-item-5"]');
			expect(item).not.toBeNull();
			(item as HTMLElement).click();
			await flush();
			await nextTick();

			expect(mockedPost).toHaveBeenCalledWith(
				"/notifications/read",
				{ ids: [5] },
				expect.anything(),
			);
			expect(pushSpy).toHaveBeenCalledWith("/room/movie");
		});
	});
});
