import { flushPromises } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Home from "@/views/Home.vue";
import { createRoomHelper } from "@/util/roomcreator";
import { mountComponent } from "./component-test-utils";

vi.mock("@/util/roomcreator", () => ({
	createRoomHelper: vi.fn().mockResolvedValue("room-1"),
}));

const createRoomHelperMock = vi.mocked(createRoomHelper);

describe("home", () => {
	beforeEach(() => {
		createRoomHelperMock.mockClear();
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
		expect(createRoomHelperMock.mock.calls[0][2]).toEqual({
			firstVideoUrl: "https://example.com/episode-03.mp4",
		});
	});

	it("keeps a same-origin playlist intact when starting a room from home", async () => {
		const { wrapper } = mountComponent(Home);
		const firstVideoUrl = window.location.origin + "/media/index.m3u8?clip=2";
		await wrapper.get(".quickstart-field input").setValue(firstVideoUrl);
		await wrapper.get("form").trigger("submit");
		expect(createRoomHelperMock.mock.calls[0][2]).toEqual({ firstVideoUrl });
	});

	it("starts with an empty room only on the explicit button", async () => {
		const { wrapper } = mountComponent(Home);
		await wrapper.get('[data-cy="home-create"]').trigger("click");
		expect(createRoomHelperMock).toHaveBeenCalledOnce();
		expect(createRoomHelperMock.mock.calls[0][2]).toBeUndefined();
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
		expect(wrapper.get(".recent-point").text()).toContain("24:18");
		await wrapper.get(".recent-forget").trigger("click");
		expect(wrapper.find(".recent-item").exists()).toBe(false);
		await wrapper.get('[data-cy="recent-undo"]').trigger("click");
		expect(JSON.parse(localStorage.getItem("ott:recent-rooms")!)).toEqual([item]);
		localStorage.removeItem("ott:recent-rooms");
		window.dispatchEvent(new StorageEvent("storage", { key: "ott:recent-rooms" }));
		await wrapper.vm.$nextTick();
		expect(wrapper.find(".recent-item").exists()).toBe(false);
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
	});

	it("hides the section when there is nothing to return to", async () => {
		const { wrapper } = mountComponent(Home);
		await flushPromises();

		expect(wrapper.find('[data-cy="recent-rooms"]').exists()).toBe(false);
	});
});
