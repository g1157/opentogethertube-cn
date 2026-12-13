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
