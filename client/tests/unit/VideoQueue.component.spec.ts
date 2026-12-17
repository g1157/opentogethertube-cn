import { describe, expect, it } from "vitest";
import { QueueMode } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import VideoQueue from "@/components/VideoQueue.vue";
import { flush, mountComponent } from "./component-test-utils";

function queued(id: string, title: string): QueueItem {
	return { service: "youtube", id, title, description: "", length: 60 };
}

function mountQueue(queue: QueueItem[] = [], queueMode: QueueMode = QueueMode.Manual) {
	const result = mountComponent(VideoQueue);
	result.roomStore.name = "foo";
	result.roomStore.queue = queue;
	result.roomStore.applySync({ queueMode });
	return result;
}

describe("VideoQueue component", () => {
	it("keeps a continuous prefix across expansion and resets on room change", async () => {
		const { wrapper, roomStore } = mountQueue(
			Array.from({ length: 200 }, (_, i) => queued(String(i), "row " + i)),
		);
		await flush();
		expect(wrapper.findAll('[role="listitem"]')).toHaveLength(16);
		expect(wrapper.findAll("*").length).toBeLessThan(2100);
		await wrapper.get('[data-cy="queue-more"]').trigger("click");
		expect(wrapper.findAll('[role="listitem"]')[31].text()).toContain("row 31");
		roomStore.name = "different";
		await flush();
		expect(wrapper.findAll('[role="listitem"]')).toHaveLength(16);
	});
	it("exposes the queue as a labelled list with one list item per video", async () => {
		const { wrapper } = mountQueue([queued("1", "First"), queued("2", "Second")]);
		await flush();

		const list = wrapper.get('[role="list"]');
		expect(list.attributes("aria-label")).toBeTruthy();

		const items = wrapper.findAll('[role="listitem"]');
		expect(items).toHaveLength(2);
		// Screen readers only report "第 M 项，共 N 项" when the items are owned by the list.
		for (const item of items) {
			expect(item.element.parentElement).toBe(list.element);
		}
		expect(items[0].text()).toContain("First");
		expect(items[1].text()).toContain("Second");
	});

	it("counts playable time after trims, including totals above a day, and suppresses partial sums", async () => {
		const { wrapper, roomStore } = mountQueue([
			{ ...queued("1", "Long"), length: 86400 },
			{ ...queued("2", "Short"), startAt: 10, endAt: 40 },
		]);
		await flush();
		expect(wrapper.get(".queue-total").text()).toContain("24:00:30");
		roomStore.applySync({ queue: [{ ...queued("3", "Live"), isLive: true }] });
		await flush();
		expect(wrapper.find(".queue-total").exists()).toBe(false);
		expect(wrapper.get(".video-length").text()).toBe("直播");
		roomStore.applySync({ queue: [{ ...queued("4", "Unknown"), length: undefined }] });
		await flush();
		expect(wrapper.find(".queue-total").exists()).toBe(false);
		expect(wrapper.get(".video-length").text()).toBe("—");
	});

	it("groups repeated hosts and never prints signed addresses in rows", async () => {
		const { wrapper } = mountQueue(
			["08", "09"].map(title => {
				const id = "https://user:secret@media.example/show/" + title + ".mp4?token=private";
				return {
					service: "direct",
					id,
					title,
					description: "Full Link: " + id,
					length: 100,
				};
			}),
		);
		await flush();
		expect(wrapper.get(".queue-host").text()).toBe("media.example");
		expect(wrapper.findAll(".video-title").map(row => row.text())).toEqual([
			"第 8 集",
			"第 9 集",
		]);
		expect(wrapper.find(".description").exists()).toBe(false);
		expect(wrapper.find(".queue-cover").exists()).toBe(false);
		expect(wrapper.text()).not.toContain("private");
		expect(wrapper.text()).not.toContain("secret");
	});

	it("keeps the list and its name when the queue is empty", async () => {
		const { wrapper } = mountQueue([]);
		await flush();

		expect(wrapper.get('[role="list"]').attributes("aria-label")).toBeTruthy();
		expect(wrapper.findAll('[role="listitem"]')).toHaveLength(0);
	});
});
