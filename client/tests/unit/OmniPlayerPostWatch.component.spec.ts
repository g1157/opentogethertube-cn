import { flushPromises } from "@vue/test-utils";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PlayerStatus, Role } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import DirectPlayer from "@/components/players/DirectPlayer.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import { mountComponent } from "./component-test-utils";

vi.mock("@/util/backend-status", () => ({
	getSearchEnabled: vi.fn(async () => false),
}));

const sampleMovie: QueueItem = {
	service: "direct",
	id: "https://media.example/shows/spirited-away-s01e03.mp4",
	mime: "video/mp4",
	title: "Spirited Away S01E03",
};

const nextMovie: QueueItem = {
	service: "direct",
	id: "https://media.example/shows/totoro.mp4",
	mime: "video/mp4",
	title: "My Neighbor Totoro",
};

describe("OmniPlayer post-watch curtain and idle status reset", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
		vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
	});

	afterAll(() => {
		vi.restoreAllMocks();
	});

	it("resets stale PlayerStatus to none and clears buffer when source becomes null", async () => {
		const { wrapper, appStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie },
		});
		await flushPromises();

		const player = wrapper.getComponent(DirectPlayer);
		player.vm.$emit("ready");
		appStore.setPlaybackBuffer(72);
		expect(appStore.playerStatus).toBe(PlayerStatus.ready);
		expect(appStore.playerBufferPercent).toBe(72);

		await wrapper.setProps({ source: null });
		await flushPromises();

		expect(appStore.playerStatus).toBe(PlayerStatus.none);
		expect(appStore.playerBufferPercent).toBeNull();
	});

	it("shows post-watch curtain with title and episode badge after playing ends into an empty queue", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie },
		});
		roomStore.name = "cozy-room";
		roomStore.queue = [];
		roomStore.isTemporary = false;
		roomStore.grants.setRoleGrants(Role.Owner, ["manage-queue.add"]);
		await flushPromises();

		const player = wrapper.getComponent(DirectPlayer);
		player.vm.$emit("playing");

		await wrapper.setProps({ source: null });
		await flushPromises();

		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(false);
		expect(wrapper.get('[data-cy="post-watch-title"]').text()).toBe("Spirited Away");
		expect(wrapper.get('[data-cy="post-watch-episode"]').text()).toContain("3");
		expect(wrapper.find('[data-cy="post-watch-keep"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="post-watch-notes"]').exists()).toBe(false);
	});

	it("emits replay-last with the finished QueueItem after end event", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie },
		});
		roomStore.name = "cozy-room";
		roomStore.queue = [];
		roomStore.grants.setRoleGrants(Role.Owner, ["manage-queue.add"]);
		await flushPromises();

		const player = wrapper.getComponent(DirectPlayer);
		player.vm.$emit("end");

		await wrapper.setProps({ source: null });
		await flushPromises();

		await wrapper.get('[data-cy="post-watch-replay"]').trigger("click");
		expect(wrapper.emitted("replay-last")).toEqual([[sampleMovie]]);
	});

	it("shows keep-room CTA in temporary rooms when canKeepRoom is true and emits keep-room", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie, canKeepRoom: true },
		});
		roomStore.name = "temp-room";
		roomStore.queue = [];
		roomStore.isTemporary = true;
		roomStore.grants.setRoleGrants(Role.Owner, ["manage-queue.add"]);
		await flushPromises();

		wrapper.getComponent(DirectPlayer).vm.$emit("end");
		await wrapper.setProps({ source: null });
		await flushPromises();

		const keepBtn = wrapper.get('[data-cy="post-watch-keep"]');
		expect(wrapper.find('[data-cy="post-watch-notes"]').exists()).toBe(false);
		await keepBtn.trigger("click");
		expect(wrapper.emitted("keep-room")).toEqual([[]]);
	});

	it("shows leave-note CTA in permanent rooms with set-notes grant and emits open-post-watch-notes", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie, canKeepRoom: true },
		});
		roomStore.name = "perm-room";
		roomStore.queue = [];
		roomStore.isTemporary = false;
		roomStore.grants.setRoleGrants(Role.Owner, ["configure-room.set-notes"]);
		await flushPromises();

		wrapper.getComponent(DirectPlayer).vm.$emit("playing");
		await wrapper.setProps({ source: null });
		await flushPromises();

		expect(wrapper.find('[data-cy="post-watch-replay"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="post-watch-keep"]').exists()).toBe(false);
		const notesBtn = wrapper.get('[data-cy="post-watch-notes"]');
		await notesBtn.trigger("click");
		expect(wrapper.emitted("open-post-watch-notes")).toEqual([[]]);
	});

	it("clears post-watch curtain when a new source loads or the room changes", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie },
		});
		roomStore.name = "room-a";
		roomStore.queue = [];
		roomStore.grants.setRoleGrants(Role.Owner, ["manage-queue.add"]);
		await flushPromises();

		wrapper.getComponent(DirectPlayer).vm.$emit("end");
		await wrapper.setProps({ source: null });
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(true);

		await wrapper.setProps({ source: nextMovie });
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(false);

		wrapper.getComponent(DirectPlayer).vm.$emit("playing");
		await wrapper.setProps({ source: null });
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(true);

		roomStore.name = "room-b";
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(true);
	});

	it("keeps zero-state stage when queue is non-empty or video never played/ended", async () => {
		const { wrapper, roomStore } = mountComponent(OmniPlayer, {
			props: { source: sampleMovie },
		});
		roomStore.name = "cozy-room";
		roomStore.queue = [nextMovie];
		roomStore.grants.setRoleGrants(Role.Owner, ["manage-queue.add"]);
		await flushPromises();

		wrapper.getComponent(DirectPlayer).vm.$emit("end");
		await wrapper.setProps({ source: null });
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(true);

		roomStore.queue = [];
		await wrapper.setProps({ source: nextMovie });
		await flushPromises();
		wrapper.getComponent(DirectPlayer).vm.$emit("ready");
		await wrapper.setProps({ source: null });
		await flushPromises();
		expect(wrapper.find('[data-cy="post-watch-stage"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="zero-state-stage"]').exists()).toBe(true);
	});
});
