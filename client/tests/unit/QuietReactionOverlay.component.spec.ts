import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import QuietReactionOverlay from "@/components/players/QuietReactionOverlay.vue";

describe("QuietReactionOverlay", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("mounts pushed reaction particles with matching glyphs and auto-removes after 1800ms", async () => {
		const wrapper = mount(QuietReactionOverlay);
		const vm = wrapper.vm as unknown as {
			push: (reaction: "heart" | "laugh" | "wow" | "clap" | "popcorn", name?: string) => void;
		};

		vm.push("heart", "Alice");
		vm.push("popcorn");
		await nextTick();

		const items = wrapper.findAll(".quiet-reaction-particle");
		expect(items).toHaveLength(2);
		expect(items[0].attributes("data-reaction")).toBe("heart");
		expect(items[0].attributes("title")).toBe("Alice");
		expect(items[0].text()).toBe("❤️");
		expect(items[1].attributes("data-reaction")).toBe("popcorn");
		expect(items[1].text()).toBe("🍿");

		vi.advanceTimersByTime(1799);
		await nextTick();
		expect(wrapper.findAll(".quiet-reaction-particle")).toHaveLength(2);

		vi.advanceTimersByTime(1);
		await nextTick();
		expect(wrapper.findAll(".quiet-reaction-particle")).toHaveLength(0);
	});

	it("caps concurrent particles at 6 and evicts the oldest", async () => {
		const wrapper = mount(QuietReactionOverlay);
		const vm = wrapper.vm as unknown as {
			push: (reaction: "heart" | "laugh" | "wow" | "clap" | "popcorn", name?: string) => void;
		};

		const sequence = [
			"heart",
			"laugh",
			"wow",
			"clap",
			"popcorn",
			"heart",
			"wow",
			"clap",
		] as const;
		for (const reaction of sequence) {
			vm.push(reaction);
		}
		await nextTick();

		const items = wrapper.findAll(".quiet-reaction-particle");
		expect(items).toHaveLength(6);
		expect(items.map(item => item.attributes("data-reaction"))).toEqual([
			"wow",
			"clap",
			"popcorn",
			"heart",
			"wow",
			"clap",
		]);
		expect(vi.getTimerCount()).toBe(6);

		vi.advanceTimersByTime(1800);
		await nextTick();
		expect(wrapper.findAll(".quiet-reaction-particle")).toHaveLength(0);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("clears pending timers cleanly on unmount", async () => {
		const wrapper = mount(QuietReactionOverlay);
		const vm = wrapper.vm as unknown as {
			push: (reaction: "heart" | "laugh" | "wow" | "clap" | "popcorn", name?: string) => void;
		};

		vm.push("heart");
		vm.push("laugh");
		await nextTick();
		expect(vi.getTimerCount()).toBe(2);

		wrapper.unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});
