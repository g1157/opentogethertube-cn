import { describe, expect, it } from "vitest";
import { nextTick } from "vue";
import type { QueueItem } from "ott-common/models/video";
import UpNextPill from "@/components/controls/UpNextPill.vue";
import { mountComponent } from "./component-test-utils";

const CURRENT: QueueItem = {
	service: "direct",
	id: "https://media.test/ep1.mp4",
	title: "Space Show Ep 1",
};

const NEXT: QueueItem = {
	service: "direct",
	id: "https://media.test/ep2.mp4",
	title: "Space Show Ep 2",
};

const ANOTHER: QueueItem = {
	service: "direct",
	id: "https://media.test/ep3.mp4",
	title: "Space Show Ep 3",
};

describe("UpNextPill", () => {
	it("stays hidden when more than 15 seconds remain", () => {
		const { wrapper } = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 80,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});

		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);
	});

	it("stays hidden when paused, live, or missing a next item", () => {
		const paused = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 90,
				duration: 100,
				isPlaying: false,
				canSkip: true,
			},
		});
		expect(paused.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		const live = mountComponent(UpNextPill, {
			props: {
				currentSource: { ...CURRENT, isLive: true },
				nextItem: NEXT,
				currentTime: 90,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});
		expect(live.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		const noNext = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: null,
				currentTime: 90,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});
		expect(noNext.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);
	});

	it("stays hidden when duration is zero or non-finite or remaining is <= 0.5s", () => {
		const zero = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 0,
				duration: 0,
				isPlaying: true,
				canSkip: true,
			},
		});
		expect(zero.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		const infinite = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 10,
				duration: Infinity,
				isPlaying: true,
				canSkip: true,
			},
		});
		expect(infinite.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		const ended = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 99.6,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});
		expect(ended.wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);
	});

	it("shows within the last 15 seconds with countdown and episode label", () => {
		const { wrapper } = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 89.2,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});

		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(true);
		expect(wrapper.find(".up-next-count").text()).toBe("11");
		expect(wrapper.find(".up-next-title").text()).toBe("2 · Space Show Ep 2");
		expect(wrapper.find('[data-cy="up-next-play-now"]').exists()).toBe(true);
	});

	it("hides play-now when canSkip is false and emits play-next when allowed", async () => {
		const denied = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 92,
				duration: 100,
				isPlaying: true,
				canSkip: false,
			},
		});
		expect(denied.wrapper.find('[data-cy="up-next-play-now"]').exists()).toBe(false);

		const allowed = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 92,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});
		await allowed.wrapper.find('[data-cy="up-next-play-now"]').trigger("click");
		expect(allowed.wrapper.emitted("play-next")).toHaveLength(1);
	});

	it("dismisses for the current source and reappears when the source changes", async () => {
		const { wrapper } = mountComponent(UpNextPill, {
			props: {
				currentSource: CURRENT,
				nextItem: NEXT,
				currentTime: 90,
				duration: 100,
				isPlaying: true,
				canSkip: true,
			},
		});

		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(true);

		await wrapper.find('[data-cy="up-next-dismiss"]').trigger("click");
		await nextTick();
		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		await wrapper.setProps({ currentTime: 94 });
		await nextTick();
		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(false);

		await wrapper.setProps({
			currentSource: NEXT,
			nextItem: ANOTHER,
			currentTime: 90,
		});
		await nextTick();
		expect(wrapper.find('[data-cy="up-next-pill"]').exists()).toBe(true);
		expect(wrapper.find(".up-next-title").text()).toBe("3 · Space Show Ep 3");
	});
});
