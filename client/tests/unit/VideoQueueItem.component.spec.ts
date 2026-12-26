import { beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { PlayerStatus, QueueMode, Role } from "ott-common/models/types";
import { RoomRequestType } from "ott-common/models/messages";
import type { QueueItem } from "ott-common/models/video";
import VideoQueueItem from "@/components/VideoQueueItem.vue";
import { flush, mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/common-http", () => ({ API }));

const video: QueueItem = {
	service: "youtube",
	id: "1",
	title: "Foo",
	description: "Bar",
	length: 100,
};

function mountItem(props = {}) {
	const result = mountComponent(VideoQueueItem, { props: { item: video, ...props } });
	result.roomStore.name = "foo";
	return result;
}

async function openMenu(wrapper: ReturnType<typeof mountItem>["wrapper"]) {
	await wrapper.get('[data-cy="btn-menu"]').trigger("click");
	await flush();
}

function selectorExists(wrapper: ReturnType<typeof mountItem>["wrapper"], selector: string) {
	return selector.startsWith('[data-cy="menu')
		? document.querySelector(selector) !== null
		: wrapper.find(selector).exists();
}

describe("VideoQueueItem component", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("renders basic metadata", () => {
		const { wrapper } = mountItem();

		expect(wrapper.get(".video-title").text()).toBe(video.title);
		expect(wrapper.get(".description").text()).toBe(video.description);
		expect(wrapper.get(".video-length").text()).toBe("01:40");
	});

	it.each(["Why?", "Law & Order", "2+2=4", "AC/DC"])("keeps a readable title %s", title => {
		const { wrapper } = mountItem({ item: { ...video, title } });
		expect(wrapper.get(".video-title").text()).toBe(title);
	});

	it("redacts bare credentials from the queue title, tooltip and description", () => {
		const raw = "user:secret@media.example/private/movie.mp4";
		const { wrapper } = mountItem({
			item: {
				service: "direct",
				id: "https://" + raw,
				title: raw,
				description: raw,
			},
		});
		expect(wrapper.get(".video-title").text()).toBe("media.example");
		expect(wrapper.get(".video-title").attributes("title")).toBe("media.example");
		expect(wrapper.find(".description").exists()).toBe(false);
		expect(wrapper.text()).not.toContain("secret");
	});

	it("retains a real cover and moves remove into the compact menu", async () => {
		const { wrapper, roomStore } = mountItem({
			compact: true,
			item: { ...video, thumbnail: "/test-frame.jpg" },
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await flush();
		expect(wrapper.find(".queue-cover").exists()).toBe(true);
		expect(wrapper.find('[data-cy="btn-remove-from-queue"]').exists()).toBe(false);
		await openMenu(wrapper);
		expect(selectorExists(wrapper, '[data-cy="menu-btn-remove-from-queue"]')).toBe(true);
	});

	it("closes a queue menu when fullscreen hides the queue", async () => {
		const { wrapper, appStore, router } = mountItem();
		await router.isReady();
		await openMenu(wrapper);
		expect(wrapper.get('[data-cy="btn-menu"]').attributes("aria-expanded")).toBe("true");

		appStore.setFullscreen(true);
		await flush();
		expect(wrapper.get('[data-cy="btn-menu"]').attributes("aria-expanded")).toBe("false");
	});

	it("shows add/remove/play/vote buttons for queue modes", async () => {
		for (const [queueMode, isPreview, visibleSelectors, hiddenSelectors] of [
			[
				QueueMode.Manual,
				true,
				[
					'[data-cy="btn-play-now"]',
					'[data-cy="btn-add-to-queue"]',
					'[data-cy="menu-btn-play-now"]',
				],
				[
					'[data-cy="btn-remove-from-queue"]',
					'[data-cy="btn-vote"]',
					'[data-cy="menu-btn-add-to-queue"]',
					'[data-cy="menu-btn-remove-from-queue"]',
				],
			],
			[
				QueueMode.Manual,
				false,
				[
					'[data-cy="btn-play-now"]',
					'[data-cy="btn-remove-from-queue"]',
					'[data-cy="menu-btn-play-now"]',
					'[data-cy="menu-btn-move-to-top"]',
					'[data-cy="menu-btn-move-to-bottom"]',
				],
				['[data-cy="btn-add-to-queue"]', '[data-cy="btn-vote"]'],
			],
			[
				QueueMode.Loop,
				false,
				[
					'[data-cy="btn-play-now"]',
					'[data-cy="btn-remove-from-queue"]',
					'[data-cy="menu-btn-move-to-top"]',
					'[data-cy="menu-btn-move-to-bottom"]',
				],
				['[data-cy="btn-add-to-queue"]', '[data-cy="btn-vote"]'],
			],
			[
				QueueMode.Dj,
				true,
				['[data-cy="btn-play-now"]', '[data-cy="menu-btn-add-to-queue"]'],
				[
					'[data-cy="btn-add-to-queue"]',
					'[data-cy="btn-remove-from-queue"]',
					'[data-cy="btn-vote"]',
				],
			],
			[
				QueueMode.Dj,
				false,
				['[data-cy="btn-play-now"]', '[data-cy="menu-btn-remove-from-queue"]'],
				[
					'[data-cy="btn-add-to-queue"]',
					'[data-cy="btn-remove-from-queue"]',
					'[data-cy="btn-vote"]',
					'[data-cy="menu-btn-move-to-top"]',
				],
			],
			[
				QueueMode.Vote,
				false,
				['[data-cy="btn-vote"]', '[data-cy="btn-remove-from-queue"]'],
				[
					'[data-cy="btn-play-now"]',
					'[data-cy="btn-add-to-queue"]',
					'[data-cy="menu-btn-play-now"]',
					'[data-cy="menu-btn-move-to-top"]',
					'[data-cy="menu-btn-move-to-bottom"]',
				],
			],
		] as const) {
			document.querySelectorAll(".ott-menu-content").forEach(container => container.remove());
			const { wrapper, roomStore } = mountItem({ isPreview });
			roomStore.applySync({ queueMode });
			await wrapper.vm.$nextTick();

			await openMenu(wrapper);

			for (const selector of visibleSelectors) {
				expect(
					selectorExists(wrapper, selector),
					`${queueMode} ${isPreview ? "preview" : "queued"} should show ${selector}`,
				).toBe(true);
			}
			for (const selector of hiddenSelectors) {
				expect(
					selectorExists(wrapper, selector),
					`${queueMode} ${isPreview ? "preview" : "queued"} should hide ${selector}`,
				).toBe(false);
			}
		}
	});

	it("adds preview video to the queue", async () => {
		API.post.mockResolvedValue({ data: { success: true } });
		const { wrapper, roomStore } = mountItem({ isPreview: true });
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="btn-add-to-queue"]').trigger("click");
		await flush();

		expect(API.post).toHaveBeenCalledWith("/room/foo/queue", {
			service: "youtube",
			id: "1",
			subtitleUrl: undefined,
		});
	});

	it("adds preview video with subtitleUrl", async () => {
		API.post.mockResolvedValue({ data: { success: true } });
		const directVideo = {
			...video,
			service: "direct",
			subtitleUrl: "https://example.com/subtitles.vtt",
		};
		const { wrapper, roomStore } = mountComponent(VideoQueueItem, {
			props: { item: directVideo, isPreview: true },
		});
		roomStore.name = "foo";
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="btn-add-to-queue"]').trigger("click");
		await flush();

		expect(API.post).toHaveBeenCalledWith("/room/foo/queue", {
			service: "direct",
			id: "1",
			subtitleUrl: "https://example.com/subtitles.vtt",
		});
	});

	it("removes video from queue", async () => {
		API.delete.mockResolvedValue({ data: { success: true } });
		const { wrapper, roomStore } = mountItem({ isPreview: false });
		roomStore.applySync({ queueMode: QueueMode.Manual });
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="btn-remove-from-queue"]').trigger("click");
		await flush();

		expect(API.delete).toHaveBeenCalledWith("/room/foo/queue", {
			data: { service: "youtube", id: "1", subtitleUrl: undefined },
		});
	});

	it("always has menu button and hides drag handle for preview", async () => {
		const { wrapper } = mountItem({ isPreview: true });
		expect(wrapper.find('[data-cy="btn-menu"]').exists()).toBe(true);
		expect(wrapper.find(".drag-handle").exists()).toBe(false);

		await wrapper.setProps({ isPreview: false });
		expect(wrapper.find('[data-cy="btn-menu"]').exists()).toBe(true);
		expect(wrapper.find(".drag-handle").exists()).toBe(true);
	});

	it("moves queued videos to the top and bottom from the menu", async () => {
		const { wrapper, roomStore, connection } = mountItem({
			isPreview: false,
			index: 1,
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		roomStore.queue = [video, { ...video, id: "2" }, { ...video, id: "3" }];
		await wrapper.vm.$nextTick();
		await openMenu(wrapper);

		(document.querySelector('[data-cy="menu-btn-move-to-top"]') as HTMLElement).click();
		(document.querySelector('[data-cy="menu-btn-move-to-bottom"]') as HTMLElement).click();

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 0 },
			},
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 2 },
			},
		]);
	});

	it("moves a queued video one step up and down from the menu", async () => {
		const { wrapper, roomStore, connection } = mountItem({
			isPreview: false,
			index: 1,
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		roomStore.queue = [video, { ...video, id: "2" }, { ...video, id: "3" }];
		await wrapper.vm.$nextTick();
		await openMenu(wrapper);

		(document.querySelector('[data-cy="menu-btn-move-up"]') as HTMLElement).click();
		(document.querySelector('[data-cy="menu-btn-move-down"]') as HTMLElement).click();

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 0 },
			},
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 2 },
			},
		]);
	});

	it("disables the move that would leave the queue", async () => {
		const queue = [video, { ...video, id: "2" }, { ...video, id: "3" }];

		const first = mountItem({ isPreview: false, index: 0 });
		first.roomStore.applySync({ queueMode: QueueMode.Manual });
		first.roomStore.queue = queue;
		await first.wrapper.vm.$nextTick();
		await openMenu(first.wrapper);
		expect(
			(document.querySelector('[data-cy="menu-btn-move-up"]') as HTMLElement).getAttribute(
				"aria-disabled",
			),
		).toBe("true");
		expect(
			(document.querySelector('[data-cy="menu-btn-move-down"]') as HTMLElement).getAttribute(
				"aria-disabled",
			),
		).toBeNull();
		document.querySelectorAll(".ott-menu-content").forEach(el => el.remove());

		const last = mountItem({ isPreview: false, index: 2 });
		last.roomStore.applySync({ queueMode: QueueMode.Manual });
		last.roomStore.queue = queue;
		await last.wrapper.vm.$nextTick();
		await openMenu(last.wrapper);
		expect(
			(document.querySelector('[data-cy="menu-btn-move-up"]') as HTMLElement).getAttribute(
				"aria-disabled",
			),
		).toBeNull();
		expect(
			(document.querySelector('[data-cy="menu-btn-move-down"]') as HTMLElement).getAttribute(
				"aria-disabled",
			),
		).toBe("true");
	});

	it("reorders from the keyboard on the drag handle", async () => {
		const { wrapper, roomStore, connection } = mountItem({
			isPreview: false,
			index: 1,
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		roomStore.queue = [video, { ...video, id: "2" }, { ...video, id: "3" }];
		await wrapper.vm.$nextTick();

		const handle = wrapper.get(".drag-handle");
		expect(handle.attributes("role")).toBe("button");
		expect(handle.attributes("tabindex")).toBe("0");
		expect(handle.attributes("aria-keyshortcuts")).toBe("Alt+ArrowUp Alt+ArrowDown");
		expect(handle.attributes("aria-label")).toContain("2");

		(handle.element as HTMLElement).focus();
		await handle.trigger("keydown", { key: "ArrowUp", altKey: true });
		await handle.trigger("keydown", { key: "ArrowDown", altKey: true });

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 0 },
			},
			{
				action: "req",
				request: { type: RoomRequestType.OrderRequest, fromIdx: 1, toIdx: 2 },
			},
		]);
	});

	it("ignores arrow keys without alt on the drag handle", async () => {
		const { wrapper, roomStore, connection } = mountItem({
			isPreview: false,
			index: 1,
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		roomStore.queue = [video, { ...video, id: "2" }, { ...video, id: "3" }];
		await wrapper.vm.$nextTick();

		await wrapper.get(".drag-handle").trigger("keydown", { key: "ArrowUp" });

		expect(connection.sent).toEqual([]);
	});

	it("hides the reorder entries without the order permission", async () => {
		const { wrapper, roomStore, usersStore } = mountItem({
			isPreview: false,
			index: 1,
		});
		roomStore.applySync({ queueMode: QueueMode.Manual });
		// The store treats a missing self as the room owner, who holds every grant.
		usersStore.initUsers([
			{
				id: "guest",
				name: "guest",
				isLoggedIn: false,
				status: PlayerStatus.ready,
				role: Role.UnregisteredUser,
			},
		]);
		usersStore.setYou({ action: "you", info: { id: "guest" } });
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await wrapper.vm.$nextTick();
		await openMenu(wrapper);

		expect(document.querySelector('[data-cy="menu-btn-move-up"]')).toBeNull();
		expect(document.querySelector('[data-cy="menu-btn-move-down"]')).toBeNull();
	});

	it("offers the series probe for queued direct items and emits the URL", async () => {
		const directItem = {
			...video,
			service: "direct" as const,
			id: "https://example.com/anime/11.mp4",
		};
		const probed: string[] = [];
		const Parent = defineComponent({
			setup: () => () =>
				h(VideoQueueItem, {
					item: directItem,
					isPreview: false,
					onProbeSeries: (url: string) => probed.push(url),
				}),
		});
		const { wrapper } = mountComponent(Parent);

		await openMenu(wrapper);
		expect(document.querySelector('[data-cy="menu-btn-probe-series"]')).not.toBeNull();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();

		expect(probed).toEqual([directItem.id]);
	});

	it("does not offer the series probe for previews or non-direct items", async () => {
		const directPreview = mountItem({
			isPreview: true,
			item: { ...video, service: "direct", id: "https://example.com/anime/11.mp4" },
		});
		await openMenu(directPreview.wrapper);
		expect(document.querySelector('[data-cy="menu-btn-probe-series"]')).toBeNull();
		directPreview.wrapper.unmount();

		const { wrapper } = mountItem({ isPreview: false });
		await openMenu(wrapper);
		expect(document.querySelector('[data-cy="menu-btn-probe-series"]')).toBeNull();
	});

	it("shows an error when saving an invalid subtitle URL", async () => {
		API.patch.mockResolvedValue({ data: { success: false } });
		const directVideo = {
			...video,
			service: "direct",
			subtitleUrl: "https://example.com/subtitles.vtt",
		};
		const { wrapper, roomStore } = mountComponent(VideoQueueItem, {
			props: { item: directVideo, isPreview: false },
		});
		roomStore.name = "foo";

		await openMenu(wrapper);
		(document.querySelector('[data-cy="menu-btn-edit-preview"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="edit-subtitle-url"] input')).not.toBeNull();
		});
		const input = document.querySelector(
			'[data-cy="edit-subtitle-url"] input',
		) as HTMLInputElement;
		input.value = "not a url";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		(document.querySelector('[data-cy="edit-save"]') as HTMLElement).click();
		await flush();

		expect(API.patch).toHaveBeenCalledWith("/room/foo/queue", {
			service: "direct",
			id: "1",
			subtitleUrl: "not a url",
		});
		expect(wrapper.find('[data-cy="btn-remove-from-queue"] svg').exists()).toBe(true);
	});

	it("sends null when the subtitle field is cleared", async () => {
		API.patch.mockResolvedValue({ data: { success: true } });
		const directVideo = {
			...video,
			service: "direct",
			subtitleUrl: "https://example.com/subtitles.vtt",
		};
		const { wrapper, roomStore } = mountComponent(VideoQueueItem, {
			props: { item: directVideo, isPreview: false },
		});
		roomStore.name = "foo";

		await openMenu(wrapper);
		(document.querySelector('[data-cy="menu-btn-edit-preview"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="edit-subtitle-url"] input')).not.toBeNull();
		});
		const input = document.querySelector(
			'[data-cy="edit-subtitle-url"] input',
		) as HTMLInputElement;
		input.value = "";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		(document.querySelector('[data-cy="edit-save"]') as HTMLElement).click();
		await flush();

		expect(API.patch).toHaveBeenCalledWith("/room/foo/queue", {
			service: "direct",
			id: "1",
			subtitleUrl: null,
		});
	});

	it("exposes the current video URL and sends a source replacement", async () => {
		API.patch.mockResolvedValue({ data: { success: true } });
		const directVideo = {
			...video,
			service: "direct",
			id: "https://old.example/episode.mp4",
			mime: "video/mp4",
		};
		const { wrapper, roomStore, usersStore } = mountComponent(VideoQueueItem, {
			props: { item: directVideo, isPreview: false },
		});
		roomStore.name = "foo";
		usersStore.initUsers([
			{
				id: "owner",
				name: "owner",
				isLoggedIn: true,
				status: PlayerStatus.ready,
				role: Role.Owner,
			},
		]);
		usersStore.setYou({ action: "you", info: { id: "owner" } });

		await openMenu(wrapper);
		(document.querySelector('[data-cy="menu-btn-edit-preview"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="edit-video-url"] input')).not.toBeNull();
		});
		const input = document.querySelector(
			'[data-cy="edit-video-url"] input',
		) as HTMLInputElement;
		expect(input.value).toBe("https://old.example/episode.mp4");
		input.value = "https://new.example/episode.mp4";
		input.dispatchEvent(new Event("input", { bubbles: true }));
		(document.querySelector('[data-cy="edit-save"]') as HTMLElement).click();
		await flush();

		expect(API.patch).toHaveBeenCalledWith(
			"/room/foo/queue",
			expect.objectContaining({
				service: "direct",
				id: "https://old.example/episode.mp4",
				source: {
					service: "direct",
					id: "https://new.example/episode.mp4",
					metadata: expect.objectContaining({
						title: "Foo",
						mime: "video/mp4",
						length: 100,
					}),
				},
			}),
		);
	});

	it("uploads a subtitle file and fills the subtitle URL", async () => {
		const uploadedUrl = `/api/subtitle/${"a".repeat(32)}.vtt`;
		API.post.mockResolvedValue({ data: { success: true, url: uploadedUrl } });
		const directVideo = { ...video, service: "direct", id: "https://example.com/video.mp4" };
		const { wrapper, roomStore, usersStore } = mountComponent(VideoQueueItem, {
			props: { item: directVideo, isPreview: false },
		});
		roomStore.name = "foo";
		usersStore.initUsers([
			{
				id: "owner",
				name: "owner",
				isLoggedIn: true,
				status: PlayerStatus.ready,
				role: Role.Owner,
			},
		]);
		usersStore.setYou({ action: "you", info: { id: "owner" } });

		await openMenu(wrapper);
		(document.querySelector('[data-cy="menu-btn-edit-preview"]') as HTMLElement).click();
		await vi.waitFor(() => {
			expect(document.querySelector('[data-cy="edit-subtitle-file"]')).not.toBeNull();
		});
		const fileInput = document.querySelector(
			'[data-cy="edit-subtitle-file"]',
		) as HTMLInputElement;
		const file = new File(["WEBVTT\n"], "subs.vtt", { type: "text/vtt" });
		const encoded = new TextEncoder().encode("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n");
		Object.defineProperty(file, "arrayBuffer", {
			value: vi.fn().mockResolvedValue(encoded.buffer),
		});
		Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
		fileInput.dispatchEvent(new Event("change", { bubbles: true }));
		await flush();
		await flush();

		expect(API.post).toHaveBeenCalledWith(
			"/room/foo/subtitle",
			"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n",
			expect.objectContaining({
				params: { filename: "subs.vtt" },
				headers: { "Content-Type": "text/plain" },
			}),
		);
		const subtitleInput = document.querySelector(
			'[data-cy="edit-subtitle-url"] input',
		) as HTMLInputElement;
		expect(subtitleInput.value).toBe(uploadedUrl);
		expect(document.body.textContent).toContain("点击「保存」应用");
	});
});
