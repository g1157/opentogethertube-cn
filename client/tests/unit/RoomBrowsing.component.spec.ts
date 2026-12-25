import { flushPromises } from "@vue/test-utils";
import type { RoomListItem } from "ott-common/models/rest-api";
import { QueueMode, Visibility } from "ott-common/models/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyRooms from "@/views/MyRooms.vue";
import { listRecentRooms, rememberRoom, RECENT_ROOMS_KEY } from "@/util/recent-rooms";
import RoomList from "@/views/RoomList.vue";
import { mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/common-http", () => ({ API }));

function room(overrides: Partial<RoomListItem> = {}): RoomListItem {
	return {
		name: "movie-night",
		title: "周末一起看",
		description: "Our regular screening room",
		isTemporary: false,
		visibility: Visibility.Public,
		queueMode: QueueMode.Manual,
		currentSource: null,
		users: 0,
		...overrides,
	};
}

function mountOwnedRooms() {
	return mountComponent(MyRooms, {
		global: {
			stubs: {
				UiDialog: {
					props: ["modelValue"],
					template: '<div v-if="modelValue" role="dialog"><slot /></div>',
				},
			},
		},
	});
}

function failNextRequest(request: typeof API.get, failure: "network" | "server") {
	if (failure === "network") {
		request.mockRejectedValueOnce(new Error("offline"));
	} else {
		request.mockResolvedValueOnce({
			data: { success: false, error: { name: "Denied", message: "unavailable" } },
		});
	}
}

describe("Room browsing", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		localStorage.removeItem(RECENT_ROOMS_KEY);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("distinguishes a failed public-room request from an empty list and allows retry", async () => {
		API.get
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({ data: [room()] });
		const { wrapper, toastStore } = mountComponent(RoomList);

		await flushPromises();

		expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(true);
		expect(toastStore.notifications).toHaveLength(1);
		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(false);
		expect(wrapper.attributes("aria-busy")).toBe("false");

		await wrapper.get('[data-cy="rooms-load-error"] button').trigger("click");
		await flushPromises();

		expect(API.get).toHaveBeenNthCalledWith(2, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0 },
		});
		expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(false);
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(1);
	});

	it("shows loading while the public-room request is pending", async () => {
		let finishLoad!: (response: { data: RoomListItem[] }) => void;
		API.get.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finishLoad = resolve;
				}),
		);
		const { wrapper } = mountComponent(RoomList);
		await wrapper.vm.$nextTick();

		expect(wrapper.attributes("aria-busy")).toBe("true");
		expect(wrapper.find('[role="status"]').exists()).toBe(true);
		// Skeletons keep the final layout instead of collapsing to a spinner.
		expect(wrapper.get('[data-cy="rooms-loading"]').findAll(".skeleton")).toHaveLength(6);
		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(false);

		finishLoad({ data: [] });
		await flushPromises();

		expect(wrapper.attributes("aria-busy")).toBe("false");
		expect(wrapper.find('[data-cy="rooms-loading"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(true);
	});

	it("does not treat an invalid public-room response as an empty list", async () => {
		API.get.mockResolvedValueOnce({ data: { success: false, error: "unavailable" } });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();

		expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(false);
	});

	it("keeps an empty permanent room enterable and renders viewer counts outside thumbnails", async () => {
		API.get.mockResolvedValueOnce({
			data: [
				room({
					currentSource: {
						service: "direct",
						id: "https://media.example/series/03.mp4?signature=private-token",
					},
				}),
				room({ name: "temporary-night", title: "临时放映", isTemporary: true, users: 3 }),
			],
		});
		const { wrapper } = mountComponent(RoomList, {
			global: { stubs: { VImg: true } },
		});
		await flushPromises();

		const cards = wrapper.findAll('[data-cy="room-card"]');
		expect(cards).toHaveLength(2);
		expect(cards[0].attributes("href")).toBe("/room/movie-night");
		expect(cards[0].get(".room-title").text()).toBe("周末一起看");
		expect(cards[0].get('[data-cy="room-viewers"]').text()).toContain("0");
		expect(cards[1].get('[data-cy="room-viewers"]').text()).toContain("3");
		expect(cards[0].get('[data-cy="room-video-title"]').text()).toBe("03.mp4");
		expect(wrapper.html()).not.toContain("private-token");
	});

	it("marks password-protected rooms in the public list", async () => {
		API.get.mockResolvedValueOnce({
			data: [room({ name: "locked-night", hasPassword: true }), room({ name: "open-night" })],
		});
		const { wrapper } = mountComponent(RoomList, {
			global: { stubs: { VImg: true } },
		});
		await flushPromises();

		const cards = wrapper.findAll('[data-cy="room-card"]');
		expect(cards[0].find('[data-cy="room-password-badge"]').exists()).toBe(true);
		expect(cards[1].find('[data-cy="room-password-badge"]').exists()).toBe(false);
	});

	it("combines playing, open and text filters, then clears them together", async () => {
		vi.useFakeTimers();
		const initial = [
			room({ name: "open", isPlaying: true, hasPassword: false }),
			room({ name: "locked", isPlaying: true, hasPassword: true }),
			room({ name: "idle", isPlaying: false, hasPassword: false }),
		];
		API.get
			.mockResolvedValueOnce({ data: initial })
			.mockResolvedValueOnce({ data: [initial[0]] })
			.mockResolvedValueOnce({ data: [initial[0]] })
			.mockResolvedValueOnce({ data: initial });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();
		const playing = wrapper.get('[data-cy="filter-playing"]');
		await playing.trigger("click");
		expect(playing.attributes("aria-pressed")).toBe("true");
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(2);
		expect(wrapper.find('[data-cy="playing-filter-hint"]').exists()).toBe(true);
		await wrapper.get('[data-cy="filter-open"]').trigger("click");
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(2, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0, open: 1 },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(1);
		expect(wrapper.get('[data-cy="room-card"]').attributes("href")).toBe("/room/open");
		await wrapper.get('[data-cy="rooms-search"]').setValue("open");
		await vi.advanceTimersByTimeAsync(250);
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(3, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0, q: "open", open: 1 },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(1);
		await wrapper.get('[data-cy="filter-reset"]').trigger("click");
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(4, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0 },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(3);
		expect(playing.attributes("aria-pressed")).toBe("false");
		expect(wrapper.find('[data-cy="playing-filter-hint"]').exists()).toBe(false);
	});

	it("marks rooms that are playing right now", async () => {
		API.get.mockResolvedValueOnce({
			data: [room({ name: "playing-night", isPlaying: true }), room({ name: "idle-night" })],
		});
		const { wrapper } = mountComponent(RoomList, {
			global: { stubs: { VImg: true } },
		});
		await flushPromises();

		const cards = wrapper.findAll('[data-cy="room-card"]');
		expect(cards[0].find('[data-cy="room-playing-badge"]').exists()).toBe(true);
		expect(cards[1].find('[data-cy="room-playing-badge"]').exists()).toBe(false);
	});

	it("shows the public-room empty state only after a successful empty response", async () => {
		API.get.mockResolvedValueOnce({ data: [] });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();

		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(false);
	});

	it("debounces server search and keeps the search box for an empty result", async () => {
		vi.useFakeTimers();
		API.get
			.mockResolvedValueOnce({
				data: [
					room({
						currentSource: {
							service: "direct",
							id: "https://example.com/hidden.mp4",
							title: "Orion",
						},
					}),
				],
			})
			.mockResolvedValueOnce({ data: [] })
			.mockResolvedValueOnce({ data: [room()] });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();
		expect(wrapper.get('[data-cy="room-video-title"]').text()).toContain("Orion");
		const search = wrapper.get('[data-cy="rooms-search"]');
		await search.setValue(" or");
		await vi.advanceTimersByTimeAsync(150);
		await search.setValue(" orion ");
		await vi.advanceTimersByTimeAsync(249);
		expect(API.get).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		await flushPromises();
		expect(API.get).toHaveBeenCalledTimes(2);
		expect(API.get).toHaveBeenNthCalledWith(2, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0, q: "orion" },
		});
		expect(wrapper.find('[data-cy="rooms-no-match"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(false);
		expect((wrapper.get('[data-cy="rooms-search"]').element as HTMLInputElement).value).toBe(
			" orion ",
		);
		await wrapper.get('[data-cy="rooms-clear-filters"]').trigger("click");
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(3, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0 },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(1);
	});

	it("discards stale search responses when a newer query resolves first", async () => {
		vi.useFakeTimers();
		let finishFirst!: (response: { data: RoomListItem[] }) => void;
		API.get
			.mockResolvedValueOnce({ data: [room({ name: "initial" })] })
			.mockImplementationOnce(
				() =>
					new Promise(resolve => {
						finishFirst = resolve;
					}),
			)
			.mockResolvedValueOnce({ data: [room({ name: "second-query" })] });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();
		const search = wrapper.get('[data-cy="rooms-search"]');
		await search.setValue("first");
		await vi.advanceTimersByTimeAsync(250);
		await flushPromises();
		expect(API.get).toHaveBeenCalledTimes(2);
		await search.setValue("second");
		await vi.advanceTimersByTimeAsync(250);
		await flushPromises();
		expect(API.get).toHaveBeenCalledTimes(3);
		expect(wrapper.get('[data-cy="room-card"]').attributes("href")).toBe("/room/second-query");
		finishFirst({ data: [room({ name: "stale-first" })] });
		await flushPromises();
		expect(wrapper.get('[data-cy="room-card"]').attributes("href")).toBe("/room/second-query");
	});

	it("sends the search to the server and keeps it when loading more", async () => {
		vi.useFakeTimers();
		const firstPage = Array.from({ length: 24 }, (_, index) =>
			room({ name: `room-${String(index).padStart(2, "0")}`, users: index }),
		);
		const searchPage = Array.from({ length: 24 }, (_, index) =>
			room({
				name: `cinema-${String(index).padStart(2, "0")}`,
				title: index === 0 ? "Cinema Night" : `Screening ${index}`,
				users: index,
			}),
		);
		API.get
			.mockResolvedValueOnce({ data: firstPage })
			.mockResolvedValueOnce({ data: searchPage })
			.mockResolvedValueOnce({
				data: [room({ name: "after-hours", title: "Cinema Late", users: 30 })],
			});
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(1, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0 },
		});
		await wrapper.get('[data-cy="rooms-search"]').setValue(" cinema ");
		await vi.advanceTimersByTimeAsync(250);
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(2, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 0, q: "cinema" },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(24);
		await wrapper.get('[data-cy="rooms-load-more"]').trigger("click");
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(3, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 24, q: "cinema" },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(25);
		expect(wrapper.find('[data-cy="rooms-load-more"]').exists()).toBe(false);
		await wrapper.get('[data-cy="rooms-sort"]').setValue("users");
		expect(wrapper.findAll('[data-cy="room-card"]')[0].get(".room-title").text()).toBe(
			"Cinema Late",
		);
	});

	it("sorts by displayed room title", async () => {
		API.get.mockResolvedValueOnce({
			data: [
				room({ name: "aaa-slug", title: "Zebra Club", description: "Late night jazz" }),
				room({ name: "zzz-slug", title: "Alpha Club", description: "Indie cinema" }),
			],
		});
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();

		await wrapper.get('[data-cy="rooms-sort"]').setValue("name");
		expect(wrapper.findAll('[data-cy="room-card"] .room-title').map(el => el.text())).toEqual([
			"Alpha Club",
			"Zebra Club",
		]);
	});

	it("keeps loaded cards and retries the same offset after a load-more failure", async () => {
		const firstPage = Array.from({ length: 24 }, (_, index) => room({ name: `page-${index}` }));
		API.get
			.mockResolvedValueOnce({ data: firstPage })
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({ data: [firstPage[0], room({ name: "next-page" })] });
		const { wrapper } = mountComponent(RoomList);
		await flushPromises();
		await wrapper.get('[data-cy="rooms-load-more"]').trigger("click");
		await flushPromises();
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(24);
		expect(wrapper.find('[data-cy="rooms-load-more-error"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(false);
		await wrapper.get('[data-cy="rooms-load-more"]').trigger("click");
		await flushPromises();
		expect(API.get).toHaveBeenNthCalledWith(3, "/room/list", {
			signal: expect.any(AbortSignal),
			timeout: 10000,
			params: { limit: 24, offset: 24 },
		});
		expect(wrapper.findAll('[data-cy="room-card"]')).toHaveLength(25);
		expect(wrapper.find('[data-cy="rooms-load-more-error"]').exists()).toBe(false);
	});

	it.each(["network", "server"] as const)(
		"handles a %s failure when fetching owned rooms and retries",
		async failure => {
			failNextRequest(API.get, failure);
			API.get.mockResolvedValueOnce({ data: { success: true, data: [room()] } });
			const { wrapper } = mountOwnedRooms();
			await flushPromises();

			expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(true);
			expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(false);
			await wrapper.get('[data-cy="rooms-load-error"] button').trigger("click");
			await flushPromises();

			expect(API.get).toHaveBeenNthCalledWith(
				2,
				"/user/owned-rooms",
				expect.objectContaining({ params: { after: 0 } }),
			);
			expect(wrapper.findAll('[data-cy="owned-room-entry"]')).toHaveLength(1);
			expect(wrapper.find('[data-cy="rooms-load-error"]').exists()).toBe(false);
		},
	);

	it("loads follows when identity arrives late and drops stale account responses", async () => {
		let finish!: (v: unknown) => void;
		API.get.mockImplementation(url =>
			url === "/user/followed-rooms"
				? new Promise(r => {
						finish = r;
					})
				: Promise.resolve({ data: { success: true, data: [] } }),
		);
		const { wrapper, appStore } = mountOwnedRooms();
		await flushPromises();
		appStore.user = { username: "a" } as never;
		await flushPromises();
		expect(API.get).toHaveBeenCalledWith("/user/followed-rooms", expect.anything());
		appStore.user = null;
		finish({ data: { success: true, data: [room()] } });
		await flushPromises();
		expect(wrapper.find('[data-cy="followed-rooms"]').exists()).toBe(false);
	});
	it("appends another page using the last owned id", async () => {
		API.get
			.mockResolvedValueOnce({ data: { success: true, data: [room()], nextCursor: 25 } })
			.mockResolvedValueOnce({
				data: { success: true, data: [room({ name: "second" })], nextCursor: null },
			});
		const { wrapper } = mountOwnedRooms();
		await flushPromises();
		await wrapper.get('[data-cy="owned-more"]').trigger("click");
		await flushPromises();
		expect(API.get.mock.calls[1][1].params).toEqual({ after: 25 });
		expect(wrapper.findAll('[data-cy="owned-room-entry"]')).toHaveLength(2);
		expect(wrapper.find('[data-cy="owned-more"]').exists()).toBe(false);
	});
	it("keeps owned rooms enterable without presenting database placeholders as live status", async () => {
		API.get.mockResolvedValueOnce({ data: { success: true, data: [room()] } });
		const { wrapper } = mountOwnedRooms();
		await flushPromises();

		expect(wrapper.get('[data-cy="owned-room-entry"]').attributes("href")).toBe(
			"/room/movie-night",
		);
		expect(wrapper.get(".room-title").text()).toBe("周末一起看");
		expect(wrapper.find('[data-cy="room-viewers"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="room-video-title"]').exists()).toBe(false);
	});

	it("only shows matching local visits for rooms still open and follows other tabs without fetching notes", async () => {
		const list = [
			room({ hasPassword: false }),
			room({ name: "private", hasPassword: false, visibility: Visibility.Private }),
			room({ name: "password", hasPassword: true }),
			room({ name: "unknown" }),
		];
		for (const { name } of list) {
			rememberRoom({
				...room({ name, hasPassword: false }),
				position: 1458,
				startsAt: Date.now() + 60_000,
			});
		}
		API.get.mockResolvedValueOnce({ data: { success: true, data: list } });
		const { wrapper, connection } = mountOwnedRooms();
		await flushPromises();
		expect(wrapper.findAll(".room-moments")).toHaveLength(1);
		expect(wrapper.get(".last-visit").text()).toContain("本机上次访问");
		expect(wrapper.get(".room-moments").text()).toContain("24:18");
		expect(wrapper.findAll(".room-moments span")).toHaveLength(2);
		localStorage.removeItem(RECENT_ROOMS_KEY);
		window.dispatchEvent(new StorageEvent("storage", { key: RECENT_ROOMS_KEY }));
		await wrapper.vm.$nextTick();
		expect(wrapper.find(".room-moments").exists()).toBe(false);
		expect(API.get).toHaveBeenCalledOnce();
		expect(connection.sent).toEqual([]);
	});

	it("opens the permanent room form from the owned-rooms page", async () => {
		// The page only lists permanent rooms, so its button must not create a temporary one.
		API.get.mockResolvedValueOnce({ data: { success: true, data: [] } });
		const { wrapper, miscStore } = mountOwnedRooms();
		await flushPromises();

		expect(miscStore.showCreateRoomForm).toBe(false);
		await wrapper.get('[data-cy="rooms-empty"] button').trigger("click");
		expect(miscStore.showCreateRoomForm).toBe(true);
		expect(API.post).not.toHaveBeenCalled();
	});

	it("does not offer permanent deletion for a temporary-room item", async () => {
		API.get.mockResolvedValueOnce({
			data: { success: true, data: [room({ isTemporary: true })] },
		});
		const { wrapper } = mountOwnedRooms();
		await flushPromises();

		expect(wrapper.find('[data-cy="delete-room"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="owned-room-entry"]').exists()).toBe(true);
	});

	it.each(["network", "server"] as const)(
		"keeps the confirmation and room after a %s deletion failure, then permits retry",
		async failure => {
			rememberRoom(room());
			API.get.mockResolvedValueOnce({ data: { success: true, data: [room()] } });
			failNextRequest(API.delete, failure);
			API.delete.mockResolvedValueOnce({ data: { success: true } });
			const { wrapper } = mountOwnedRooms();
			await flushPromises();

			await wrapper.get('[data-cy="delete-room"]').trigger("click");
			await flushPromises();
			expect(API.delete).not.toHaveBeenCalled();

			await wrapper.get('[data-cy="confirm-delete-room"]').trigger("click");
			await flushPromises();

			expect(wrapper.find('[data-cy="delete-room-error"]').exists()).toBe(true);
			expect(listRecentRooms()).toHaveLength(1);
			expect(wrapper.find('[data-cy="confirm-delete-room"]').exists()).toBe(true);
			expect(wrapper.findAll('[data-cy="owned-room-entry"]')).toHaveLength(1);

			await wrapper.get('[data-cy="confirm-delete-room"]').trigger("click");
			await flushPromises();

			expect(API.delete).toHaveBeenCalledTimes(2);
			expect(API.delete).toHaveBeenLastCalledWith("/room/movie-night", {
				signal: expect.any(AbortSignal),
				timeout: 15000,
				params: { permanent: true },
			});
			expect(wrapper.find('[data-cy="rooms-empty"]').exists()).toBe(true);
			expect(wrapper.find('[data-cy="delete-room-error"]').exists()).toBe(false);
			expect(listRecentRooms()).toEqual([]);
		},
	);

	it("sends only one permanent deletion while the first request is pending", async () => {
		API.get.mockResolvedValueOnce({
			data: { success: true, data: [room(), room({ name: "another-night" })] },
		});
		let finishDelete!: (response: { data: { success: true } }) => void;
		API.delete.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					finishDelete = resolve;
				}),
		);
		const { wrapper } = mountOwnedRooms();
		await flushPromises();
		await wrapper.findAll('[data-cy="delete-room"]')[0].trigger("click");
		await flushPromises();

		const confirm = wrapper.get('[data-cy="confirm-delete-room"]');
		await Promise.all([confirm.trigger("click"), confirm.trigger("click")]);

		expect(API.delete).toHaveBeenCalledTimes(1);
		expect(confirm.attributes("disabled")).toBeDefined();
		expect(wrapper.findAll('[data-cy="owned-room-entry"]')).toHaveLength(2);

		finishDelete({ data: { success: true } });
		await flushPromises();

		expect(wrapper.findAll('[data-cy="owned-room-entry"]')).toHaveLength(1);
		expect(wrapper.get('[data-cy="owned-room-entry"]').attributes("href")).toBe(
			"/room/another-night",
		);
	});
});
