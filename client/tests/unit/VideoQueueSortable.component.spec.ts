import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SortableOptions } from "sortablejs";
import { QueueMode } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import { RoomRequestType } from "ott-common/models/messages";
import { flush, mountComponent } from "./component-test-utils";

let capturedOptions: SortableOptions | undefined;
const destroy = vi.fn();
const option = vi.fn();

vi.mock("sortablejs", () => ({
	default: {
		create: vi.fn((_el: HTMLElement, options: SortableOptions) => {
			capturedOptions = options;
			return { option, destroy };
		}),
	},
}));

import VideoQueue from "@/components/VideoQueue.vue";

function queued(id: string, title: string): QueueItem {
	return { service: "youtube", id, title, description: "", length: 60 };
}

describe("VideoQueue drag reorder", () => {
	beforeEach(() => {
		capturedOptions = undefined;
		destroy.mockClear();
		option.mockClear();
	});

	it("sends an OrderRequest when an item is dropped in a new position", async () => {
		const { roomStore, connection } = mountComponent(VideoQueue);
		roomStore.name = "foo";
		roomStore.queue = [queued("1", "First"), queued("2", "Second")];
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await flush();

		expect(capturedOptions).toBeDefined();
		capturedOptions!.onEnd!({
			oldIndex: 0,
			newIndex: 1,
			item: document.createElement("div"),
			from: document.createElement("div"),
			to: document.createElement("div"),
		});

		expect(connection.sent).toContainEqual({
			action: "req",
			request: {
				type: RoomRequestType.OrderRequest,
				fromIdx: 0,
				toIdx: 1,
			},
		});
	});

	it("ignores drops that did not change the order and respects the permission", async () => {
		const { roomStore, connection } = mountComponent(VideoQueue);
		roomStore.name = "foo";
		roomStore.queue = [queued("1", "First"), queued("2", "Second")];
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await flush();

		capturedOptions!.onEnd!({
			oldIndex: 1,
			newIndex: 1,
			item: document.createElement("div"),
			from: document.createElement("div"),
			to: document.createElement("div"),
		});
		expect(connection.sent).toHaveLength(0);

		expect(
			capturedOptions!.onMove!(
				{
					oldIndex: 0,
					newIndex: 1,
					item: document.createElement("div"),
					from: document.createElement("div"),
					to: document.createElement("div"),
				},
				new Event("dragover"),
			),
		).toBe(true);
	});
});
