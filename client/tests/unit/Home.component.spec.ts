import { flushPromises } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Visibility } from "ott-common/models/types";
import Home from "@/views/Home.vue";
import { createRoomHelper } from "@/util/roomcreator";
import { mountComponent } from "./component-test-utils";

vi.mock("@/util/roomcreator", () => ({
	createRoomHelper: vi.fn().mockResolvedValue("room-1"),
}));

const get = vi.hoisted(() => vi.fn());
vi.mock("@/common-http", () => ({ API: { get } }));

const openRoom = {
	name: "room",
	visibility: Visibility.Public,
	hasPassword: false,
	isTemporary: false,
};

const createRoomHelperMock = vi.mocked(createRoomHelper);

describe("home", () => {
	beforeEach(() => {
		createRoomHelperMock.mockClear();
		get.mockReset().mockResolvedValue({ data: [openRoom] });
		localStorage.clear();
	});

	it("opens a room with the pasted link already queued", async () => {
		const { wrapper } = mountComponent(Home);
		await flushPromises();

		const field = wrapper.find('[data-cy="home-quickstart-url"] input');
		expect(field.exists()).toBe(true);
		await field.setValue("https://example.com/episode-03.mp4");

		await wrapper.find("form.hero-quickstart").trigger("submit");
		await flushPromises();

		expect(createRoomHelperMock).toHaveBeenCalledTimes(1);
		expect(createRoomHelperMock.mock.calls[0][1]).toEqual({
			firstVideoUrl: "https://example.com/episode-03.mp4",
		});
	});

	it("keeps a same-origin playlist intact when starting a room from home", async () => {
		const { wrapper } = mountComponent(Home);
		const firstVideoUrl = window.location.origin + "/media/index.m3u8?clip=2";
		await wrapper.get(".quickstart-field input").setValue(firstVideoUrl);
		await wrapper.get("form").trigger("submit");
		expect(createRoomHelperMock.mock.calls[0][1]).toEqual({ firstVideoUrl });
	});

	it("starts with an empty room only on the explicit button", async () => {
		const { wrapper } = mountComponent(Home);
		await wrapper.get('[data-cy="home-create"]').trigger("click");
		expect(createRoomHelperMock).toHaveBeenCalledOnce();
		expect(createRoomHelperMock.mock.calls[0][1]).toBeUndefined();
	});

	it("joins a local invitation without creating a room or forwarding the query", async () => {
		const { wrapper, router } = mountComponent(Home);
		const push = vi.spyOn(router, "push").mockResolvedValue(undefined);
		await wrapper
			.get(".quickstart-field input")
			.setValue(window.location.origin + "/r/Evening?from=chat");
		expect(wrapper.get('[data-cy="home-quickstart-start"]').text()).toContain("进入房间");
		await wrapper.get("form").trigger("submit");
		expect(push).toHaveBeenCalledExactlyOnceWith({
			name: "room",
			params: { roomId: "Evening" },
		});
		expect(createRoomHelperMock).not.toHaveBeenCalled();
	});

	it("keeps a bad link editable and restores focus on clear", async () => {
		const { wrapper } = mountComponent(Home);
		const input = wrapper.get(".quickstart-field input");
		await input.setValue("not a url");
		await wrapper.get("form").trigger("submit");
		expect(input.attributes("aria-invalid")).toBe("true");
		expect(createRoomHelperMock).not.toHaveBeenCalled();
		await wrapper.get('[data-cy="home-quickstart-clear"]').trigger("click");
		expect(input.attributes("aria-invalid")).toBe("false");
		expect(document.activeElement).toBe(input.element);
	});

	it("checks later directory pages without transmitting visited names", async () => {
		localStorage.setItem(
			"ott:recent-rooms",
			JSON.stringify([
				{ name: "visited", permanent: true, position: 100, lastSeen: Date.now() },
			]),
		);
		get.mockResolvedValueOnce({
			data: { names: ["other"], nextOffset: 200 },
		}).mockResolvedValueOnce({ data: { names: ["visited"], nextOffset: null } });
		const { wrapper } = mountComponent(Home);
		await flushPromises();
		expect(wrapper.find(".recent-point").exists()).toBe(true);
		expect(get.mock.calls.map(c => c[1].params)).toEqual(
			[0, 200].map(offset => ({ view: "open-names", limit: 200, offset })),
		);
	});
	it("restores removed visits with their original times and reacts to changes from other tabs", async () => {
		const item = {
			name: "room",
			permanent: true,
			title: "Friday",
			position: 1458,
			lastSeen: Date.now() - 60000,
		};
		localStorage.setItem("ott:recent-rooms", JSON.stringify([item]));
		const { wrapper } = mountComponent(Home);
		expect(wrapper.find(".recent-point").exists()).toBe(false);
		await flushPromises();
		expect(wrapper.get(".recent-point").text()).toContain("24:18");
		expect(get).toHaveBeenCalledOnce();
		expect(get.mock.calls[0][0]).toBe("/room/list");
		await wrapper.get(".recent-forget").trigger("click");
		expect(wrapper.find(".recent-item").exists()).toBe(false);
		await wrapper.get('[data-cy="recent-undo"]').trigger("click");
		expect(JSON.parse(localStorage.getItem("ott:recent-rooms")!)).toEqual([item]);
		localStorage.removeItem("ott:recent-rooms");
		window.dispatchEvent(new StorageEvent("storage", { key: "ott:recent-rooms" }));
		await wrapper.vm.$nextTick();
		expect(wrapper.find(".recent-item").exists()).toBe(false);
	});

	it.each([
		[{ ...openRoom, hasPassword: true }],
		[{ ...openRoom, visibility: Visibility.Private }],
		[{ ...openRoom, isTemporary: true }],
		[{ name: "room" }],
		[undefined],
	])("hides saved moments without a confirmed open room (%j)", async current => {
		const visit = {
			name: "room",
			title: "Friday",
			permanent: true,
			lastSeen: Date.now(),
			position: 1458,
			startsAt: Date.now() + 60000,
		};
		localStorage.setItem("ott:recent-rooms", JSON.stringify([visit]));
		get.mockResolvedValueOnce({ data: current ? [current] : [] });
		const { wrapper } = mountComponent(Home);
		await flushPromises();
		expect(wrapper.get(".recent-item").text()).toContain("Friday");
		expect(wrapper.find(".recent-point").exists()).toBe(false);
	});

	it("verifies a visit containing only an appointment before showing it", async () => {
		localStorage.setItem(
			"ott:recent-rooms",
			JSON.stringify([
				{
					name: "room",
					permanent: true,
					startsAt: Date.now() + 60000,
					lastSeen: Date.now(),
				},
			]),
		);
		get.mockResolvedValueOnce({ data: [] });
		const { wrapper } = mountComponent(Home);
		await flushPromises();
		expect(get).toHaveBeenCalledOnce();
		expect(wrapper.find(".recent-point").exists()).toBe(false);
	});

	it("drops a previously public hint when the page returns and the directory is unavailable", async () => {
		localStorage.setItem(
			"ott:recent-rooms",
			JSON.stringify([{ name: "room", permanent: true, position: 42, lastSeen: Date.now() }]),
		);
		const { wrapper } = mountComponent(Home);
		await flushPromises();
		expect(wrapper.find(".recent-point").exists()).toBe(true);
		const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		await flushPromises();
		expect(wrapper.find(".recent-point").exists()).toBe(false);
		state.mockRestore();
		get.mockRejectedValueOnce(new Error("offline"));
		document.dispatchEvent(new Event("visibilitychange"));
		await flushPromises();
		expect(get).toHaveBeenCalledTimes(2);
		expect(wrapper.find(".recent-point").exists()).toBe(false);
	});

	it("does not create a room for an empty link", async () => {
		const { wrapper } = mountComponent(Home);
		await flushPromises();

		await wrapper.find("form.hero-quickstart").trigger("submit");
		await flushPromises();

		expect(createRoomHelperMock).not.toHaveBeenCalled();
	});

	it("lists the rooms this browser has been in", async () => {
		localStorage.setItem(
			"ott:recent-rooms",
			JSON.stringify([
				{
					name: "friday-cinema",
					title: "周五夜间影院",
					permanent: true,
					lastSeen: Date.now(),
				},
			]),
		);

		const { wrapper } = mountComponent(Home);
		await flushPromises();

		const recent = wrapper.find('[data-cy="recent-rooms"]');
		expect(recent.exists()).toBe(true);
		expect(recent.text()).toContain("周五夜间影院");
		expect(get).not.toHaveBeenCalled();
	});

	it("hides the section when there is nothing to return to", async () => {
		const { wrapper } = mountComponent(Home);
		await flushPromises();

		expect(wrapper.find('[data-cy="recent-rooms"]').exists()).toBe(false);
	});
});
