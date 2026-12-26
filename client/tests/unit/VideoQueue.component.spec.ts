import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueueMode } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import VideoQueue from "@/components/VideoQueue.vue";
import { i18n } from "@/i18n";
import { flush, mountComponent } from "./component-test-utils";

const { queueCapabilities, API } = vi.hoisted(() => ({
	queueCapabilities: { maxQueueItems: 200, maxQueueImportLines: 200 },
	API: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/common-http", () => ({ API }));

vi.mock("@/util/backend-status", () => ({
	getQueueCapabilities: vi.fn(async () => ({ ...queueCapabilities })),
}));

const NEIGHBOURING_EPISODE = /\/(?:12|13)\.mp4$/;
const FIVE_NEXT_EPISODES = /\/(?:12|13|14|15|16)\.mp4$/;

function i18nCapacity(count: number, max: number, remaining: number): string {
	return i18n.global.t("video-queue.capacity", { count, max, remaining });
}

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
	beforeEach(() => {
		queueCapabilities.maxQueueItems = 200;
		queueCapabilities.maxQueueImportLines = 200;
		API.get.mockReset();
		API.post.mockReset();
	});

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

	it("shows the configured queue limit and remaining capacity", async () => {
		queueCapabilities.maxQueueItems = 3;
		const { wrapper } = mountQueue([queued("1", "First"), queued("2", "Second")]);
		await flush();
		const capacity = i18nCapacity(2, 3, 1);
		expect(wrapper.get('[data-cy="queue-capacity"]').text()).toContain(capacity);
		expect(wrapper.get('[data-cy="queue-capacity"]').text()).not.toContain("200");
	});

	it("shows the empty capacity and handles a full queue", async () => {
		queueCapabilities.maxQueueItems = 2;
		const empty = mountQueue([]);
		await flush();
		expect(empty.wrapper.get('[data-cy="queue-capacity"]').text()).toContain(
			i18nCapacity(0, 2, 2),
		);
		const full = mountQueue([queued("1", "First"), queued("2", "Second")]);
		await flush();
		expect(full.wrapper.get('[data-cy="queue-capacity"]').text()).toContain(
			i18nCapacity(2, 2, 0),
		);
	});

	it("probes same-series episodes from a queued direct item's three-dot menu and adds selected", async () => {
		const url = "https://example.com/anime/11.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			const found = NEIGHBOURING_EPISODE.test(input);
			return Promise.resolve({
				data: {
					success: true,
					result: found ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		API.post.mockResolvedValue({ data: { success: true } });
		const { wrapper } = mountQueue([
			{ service: "direct", id: url, title: "Ep 11", description: "", length: 100 },
		]);
		await flush();

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		expect(document.querySelector('[data-cy="menu-btn-probe-series"]')).not.toBeNull();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(wrapper.find('[data-cy="same-series"]').exists()).toBe(true);
		});
		expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
			i18n.global.t("add-preview.same-series", { count: 2 }),
		);

		await wrapper.get('[data-cy="same-series-select-none"]').trigger("click");
		await flush();
		const first = wrapper.get('[data-cy="same-series-episode"] input');
		await first.setValue(true);
		await first.trigger("input");
		await flush();
		await wrapper.get('[data-cy="same-series-add"]').trigger("click");
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		expect(API.post.mock.calls[0][1].videos.map((v: { id: string }) => v.id)).toEqual([
			"https://example.com/anime/12.mp4",
		]);
	});

	it("honours configured probe limit and reports empty when no later episodes exist", async () => {
		const url = "https://example.com/anime/11.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			const found = FIVE_NEXT_EPISODES.test(input);
			return Promise.resolve({
				data: {
					success: true,
					result: found ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		const { wrapper, settingsStore } = mountQueue([
			{ service: "direct", id: url, title: "Ep 11", description: "", length: 100 },
		]);
		settingsStore.seriesProbeLimit = 5;
		await flush();

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(wrapper.find('[data-cy="same-series"]').exists()).toBe(true);
		});
		expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
			i18n.global.t("add-preview.same-series", { count: 5 }),
		);
		expect(API.get).toHaveBeenCalledTimes(5);
	});

	it("probes each queued episode link independently and adds preview metadata", async () => {
		const episodes = [11, 12, 13, 14, 15].map(n => `https://example.com/anime/${n}.mp4`);
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			return Promise.resolve({
				data: {
					success: true,
					result: episodes.includes(input)
						? [
								{
									service: "direct",
									id: input,
									title: `Episode ${input}`,
									mime: "video/mp4",
								},
							]
						: [],
				},
			});
		});
		API.post.mockResolvedValue({ data: { success: true } });
		const { wrapper } = mountQueue([
			{ service: "direct", id: episodes[0], title: "Ep 11", description: "", length: 100 },
			{ service: "direct", id: episodes[1], title: "Ep 12", description: "", length: 100 },
		]);
		await flush();

		await wrapper.findAll('[data-cy="btn-menu"]')[0].trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
				i18n.global.t("add-preview.same-series", { count: 3 }),
			);
		});
		const firstProbeCalls = API.get.mock.calls.length;

		await wrapper.findAll('[data-cy="btn-menu"]')[1].trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(API.get.mock.calls.length).toBeGreaterThan(firstProbeCalls);
		});
		await vi.waitFor(() => {
			expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
				i18n.global.t("add-preview.same-series", { count: 3 }),
			);
		});

		await wrapper.get('[data-cy="same-series-select-none"]').trigger("click");
		await flush();
		const first = wrapper.get('[data-cy="same-series-episode"] input');
		await first.setValue(true);
		await first.trigger("input");
		await flush();
		await wrapper.get('[data-cy="same-series-add"]').trigger("click");
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		expect(API.post.mock.calls[0][1].videos[0]).toMatchObject({
			service: "direct",
			id: episodes[2],
			metadata: { title: `Episode ${episodes[2]}`, mime: "video/mp4" },
		});
	});
});
