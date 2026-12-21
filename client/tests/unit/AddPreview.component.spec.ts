import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddPreview from "@/components/AddPreview.vue";
import { flush, mountComponent } from "./component-test-utils";
import { i18n } from "@/i18n";
import { MAX_PREVIEW_LINES } from "ott-common/constants";

const { API, searchStatus } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
	searchStatus: { enabled: true },
}));

vi.mock("@/common-http", () => ({ API }));
vi.mock("@/util/backend-status", () => ({
	getSearchEnabled: vi.fn(async () => searchStatus.enabled),
}));

const NEIGHBOURING_EPISODE = /\/(12|13)\.mp4$/;
const FIVE_NEXT_EPISODES = /\/(12|13|14|15|16)\.mp4$/;

describe("AddPreview component", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		API.get.mockReset();
		searchStatus.enabled = true;
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("retains the first chunk on failure and retries only the remaining links", async () => {
		vi.useFakeTimers();
		const page = (id: string) => ({
			data: {
				success: true,
				result: [{ service: "youtube", id, title: id, length: 100, description: "" }],
			},
		});
		API.get
			.mockResolvedValueOnce(page("one"))
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce(page("two"));
		const { wrapper } = mountComponent(AddPreview);
		await wrapper
			.get('[data-cy="add-preview-input"] textarea')
			.setValue(
				Array.from(
					{ length: MAX_PREVIEW_LINES + 1 },
					(_, i) => "https://example.com/" + i + ".mp4",
				).join("\n"),
			);
		await vi.advanceTimersByTimeAsync(1100);
		await flush();
		expect(wrapper.findAll(".video")).toHaveLength(1);
		await wrapper.get('[data-cy="add-preview-retry"]').trigger("click");
		await flush();
		expect(API.get).toHaveBeenCalledTimes(3);
		expect(API.get.mock.calls[2][0]).toBe(API.get.mock.calls[1][0]);
		expect(wrapper.findAll(".video")).toHaveLength(2);
	});
	it("immediately makes a single query if given a URL", async () => {
		API.get.mockResolvedValueOnce({
			data: {
				success: true,
				result: [
					{ service: "youtube", id: "1", title: "Foo", description: "Bar", length: 100 },
				],
			},
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;

		appStore.production = true;
		await wrapper.vm.$nextTick();
		await wrapper
			.get('[data-cy="add-preview-input"] textarea')
			.setValue("https://youtube.com/watch?v=LP8GRjv6AIo");
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		expect(API.get).toHaveBeenCalledWith(
			"/data/previewAdd?input=https%3A%2F%2Fyoutube.com%2Fwatch%3Fv%3DLP8GRjv6AIo",
			expect.objectContaining({ timeout: 45000, signal: expect.any(AbortSignal) }),
		);
		expect(wrapper.findAll(".video")).toHaveLength(1);
	});

	it("does not query non-URLs until manual search", async () => {
		API.get.mockResolvedValueOnce({
			data: {
				success: true,
				result: [
					{ service: "youtube", id: "1", title: "Foo", description: "Bar", length: 100 },
				],
			},
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;

		appStore.production = true;
		await wrapper.vm.$nextTick();
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue("foo");
		await flush();
		expect(API.get).not.toHaveBeenCalled();

		await wrapper.get('[data-cy="add-preview-manual-search"]').trigger("click");
		await flush();

		expect(API.get).toHaveBeenCalledWith("/data/previewAdd?input=foo", expect.any(Object));
		expect(wrapper.findAll(".video")).toHaveLength(1);
	});

	it("offers keyboard-accessible sample links and leaves composition Enter to the IME", async () => {
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await flush();
		const samples = wrapper.findAll(".samples button");
		expect(samples).toHaveLength(5);
		expect(samples[2].text()).toBe("MP4");
		const textarea = wrapper.get('[data-cy="add-preview-input"] textarea');
		await textarea.setValue("测试");
		await textarea.trigger("keydown", { key: "Enter", keyCode: 229 });
		expect(API.get).not.toHaveBeenCalled();
		await textarea.setValue("");
		await flush();
		await wrapper.findAll(".samples button")[2].trigger("click");
		expect((textarea.element as HTMLTextAreaElement).value).toBe(
			"https://vjs.zencdn.net/v/oceans.mp4",
		);
		wrapper.unmount();
	});

	it("does not show test videos in prod environment", async () => {
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper.vm.$nextTick();

		expect(wrapper.find('[data-cy="test-video"]').exists()).toBe(false);
	});

	it("stops a request that never responds, explains the timeout, and allows retry", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		API.get.mockImplementation(() => new Promise(() => undefined));
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper
			.get('[data-cy="add-preview-input"] textarea')
			.setValue("https://example.com/slow.mp4");
		await vi.advanceTimersByTimeAsync(1000);
		const { signal } = API.get.mock.calls[0][1];
		await vi.advanceTimersByTimeAsync(8000);
		expect(wrapper.get('[data-cy="add-preview-loading"]').text()).toContain(
			i18n.global.t("add-preview.loading-slow"),
		);
		await vi.advanceTimersByTimeAsync(37000);
		expect(signal.aborted).toBe(true);
		expect(wrapper.find('[data-cy="add-preview-loading"]').exists()).toBe(false);
		expect(wrapper.get('[data-cy="add-preview-error"]').text()).toContain(
			i18n.global.t("add-preview.messages.timeout"),
		);
		API.get.mockResolvedValueOnce({ data: { success: true, result: [] } });
		await wrapper.get('[data-cy="add-preview-retry"]').trigger("click");
		await flush();
		expect(API.get).toHaveBeenCalledTimes(2);
		expect(wrapper.find('[data-cy="add-preview-error"]').exists()).toBe(false);
	});

	it("cancels an older lookup and ignores its late result while the new link loads", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		let first!: (response: unknown) => void;
		let second!: (response: unknown) => void;
		API.get.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					first = resolve;
				}),
		);
		API.get.mockImplementationOnce(
			() =>
				new Promise(resolve => {
					second = resolve;
				}),
		);
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		const input = wrapper.get('[data-cy="add-preview-input"] textarea');
		await input.setValue("https://example.com/old.mp4");
		await vi.advanceTimersByTimeAsync(1000);
		const { signal } = API.get.mock.calls[0][1];
		await input.setValue("https://example.com/new.mp4");
		await vi.advanceTimersByTimeAsync(1000);
		expect(signal.aborted).toBe(true);
		first({
			data: { success: true, result: [{ service: "direct", id: "old", title: "Old video" }] },
		});
		await flush();
		expect(wrapper.find('[data-cy="add-preview-loading"]').exists()).toBe(true);
		expect(wrapper.findAll(".video")).toHaveLength(0);
		second({
			data: { success: true, result: [{ service: "direct", id: "new", title: "New video" }] },
		});
		await flush();
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-cy="add-preview-loading"]').exists()).toBe(false);
		expect(wrapper.text()).toContain("New video");
		expect(wrapper.text()).not.toContain("Old video");
	});

	it("does not probe for series episodes until the preview menu asks", async () => {
		const url = "https://example.com/anime/11.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			const found = input === url || NEIGHBOURING_EPISODE.test(input);
			return Promise.resolve({
				data: {
					success: true,
					result: found ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(url);
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		expect(API.get).toHaveBeenCalledTimes(1);
		expect(wrapper.find('[data-cy="same-series"]').exists()).toBe(false);

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		expect(document.querySelector('[data-cy="menu-btn-probe-series"]')).not.toBeNull();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await new Promise(resolve => setTimeout(resolve, 0));
		await flush();

		expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
			i18n.global.t("add-preview.same-series", { count: 2 }),
		);
		expect(wrapper.find('[data-cy="same-series-probing"]').exists()).toBe(false);
	});

	it("honours the configured probe limit", async () => {
		const url = "https://example.com/anime/11.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			const found = input === url || FIVE_NEXT_EPISODES.test(input);
			return Promise.resolve({
				data: {
					success: true,
					result: found ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		const { wrapper, appStore, settingsStore } = mountComponent(AddPreview);
		appStore.production = true;
		settingsStore.seriesProbeLimit = 5;
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(url);
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await new Promise(resolve => setTimeout(resolve, 0));
		await flush();

		expect(wrapper.get('[data-cy="same-series"]').text()).toContain(
			i18n.global.t("add-preview.same-series", { count: 5 }),
		);
		// One preview plus exactly five candidate checks.
		expect(API.get).toHaveBeenCalledTimes(6);
	});

	it("adds only the chosen probed episodes to the queue", async () => {
		const url = "https://example.com/anime/11.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			const found = input === url || NEIGHBOURING_EPISODE.test(input);
			return Promise.resolve({
				data: {
					success: true,
					result: found ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		API.post.mockResolvedValue({ data: { success: true } });
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(url);
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await new Promise(resolve => setTimeout(resolve, 0));
		await flush();

		await wrapper.get('[data-cy="same-series-select-none"]').trigger("click");
		await flush();
		const first = wrapper.get('[data-cy="same-series-episode"] input');
		await first.setValue(true);
		// Vuetify reads the checked state from the input event; setValue only emits change.
		await first.trigger("input");
		await flush();
		await wrapper.get('[data-cy="same-series-add"]').trigger("click");
		await flush();

		expect(API.post).toHaveBeenCalledTimes(1);
		expect(API.post.mock.calls[0][1].videos.map((video: { id: string }) => video.id)).toEqual([
			"https://example.com/anime/12.mp4",
		]);
	});

	it("says so when the series probe finds nothing", async () => {
		const url = "https://example.com/anime/7.mp4";
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			return Promise.resolve({
				data: {
					success: true,
					result: input === url ? [{ service: "direct", id: input, title: input }] : [],
				},
			});
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(url);
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		await wrapper.get('[data-cy="btn-menu"]').trigger("click");
		await flush();
		(document.querySelector('[data-cy="menu-btn-probe-series"]') as HTMLElement).click();
		await new Promise(resolve => setTimeout(resolve, 0));
		await flush();

		expect(wrapper.get('[data-cy="same-series-empty"]').text()).toBe(
			i18n.global.t("add-preview.same-series-empty"),
		);
	});

	it("clearing the input cancels pending and in-flight lookups", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		API.get.mockImplementation(() => new Promise(() => undefined));
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		const input = wrapper.get('[data-cy="add-preview-input"] textarea');
		await input.setValue("https://example.com/cancel.mp4");
		await input.setValue("");
		await vi.advanceTimersByTimeAsync(1000);
		expect(API.get).not.toHaveBeenCalled();
		await input.setValue("https://example.com/cancel.mp4");
		await vi.advanceTimersByTimeAsync(1000);
		const { signal } = API.get.mock.calls[0][1];
		await input.setValue("");
		expect(signal.aborted).toBe(true);
		expect(wrapper.find('[data-cy="add-preview-loading"]').exists()).toBe(false);
		await vi.advanceTimersByTimeAsync(45000);
		expect(wrapper.find('[data-cy="add-preview-error"]').exists()).toBe(false);
	});

	it("clears the input and notifies the room after adding a preview video", async () => {
		API.get.mockResolvedValueOnce({
			data: {
				success: true,
				result: [
					{
						service: "direct",
						id: "https://example.com/clip.mp4",
						title: "Clip",
						description: "",
						length: 30,
					},
				],
			},
		});
		API.post.mockResolvedValueOnce({ data: { success: true } });
		const { wrapper, appStore, roomStore } = mountComponent(AddPreview);
		appStore.production = true;
		roomStore.name = "demo";
		await wrapper.vm.$nextTick();

		const input = wrapper.get('[data-cy="add-preview-input"] textarea');
		await input.setValue("https://example.com/clip.mp4");
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		await wrapper.get('[data-cy="btn-add-to-queue"]').trigger("click");
		await flush();

		expect(wrapper.emitted("video-added")).toHaveLength(1);
		expect((input.element as HTMLTextAreaElement).value).toBe("");
	});

	it("previews a pasted multi-line queue even when search is disabled", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		searchStatus.enabled = false;
		const urls = ["https://example.com/one.mp4", "https://example.com/two.mp4"];
		API.get.mockResolvedValueOnce({
			data: {
				success: true,
				result: urls.map(url => ({ service: "direct", id: url, title: url })),
			},
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await flush();

		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(urls.join("\n"));
		await vi.advanceTimersByTimeAsync(1000);
		await flush();
		await wrapper.vm.$nextTick();

		expect(API.get).toHaveBeenCalledWith(
			`/data/previewAdd?input=${encodeURIComponent(urls.join("\n"))}`,
			expect.objectContaining({ timeout: 45000, signal: expect.any(AbortSignal) }),
		);
		expect(wrapper.findAll(".video")).toHaveLength(2);
		expect(wrapper.find('[data-cy="add-preview-manual-search"]').exists()).toBe(false);
	});

	it("splits an exported queue longer than the per-request line cap and keeps order", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		searchStatus.enabled = false;
		const urls = Array.from(
			{ length: MAX_PREVIEW_LINES + 1 },
			(_, index) => `https://example.com/${index}.mp4`,
		);
		API.get.mockImplementation((request: string) => {
			const input = new URLSearchParams(request.split("?")[1] ?? "").get("input") ?? "";
			return Promise.resolve({
				data: {
					success: true,
					result: input.split("\n").map(id => ({ service: "direct", id, title: id })),
				},
			});
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await flush();

		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(urls.join("\n"));
		await vi.advanceTimersByTimeAsync(1000);
		await flush();
		await vi.advanceTimersByTimeAsync(0);
		await flush();
		await wrapper.vm.$nextTick();

		expect(API.get).toHaveBeenCalledTimes(2);
		const inputs = API.get.mock.calls.map(
			([request]) =>
				new URLSearchParams((request as string).split("?")[1] ?? "").get("input") ?? "",
		);
		expect(inputs[0].split("\n")).toHaveLength(MAX_PREVIEW_LINES);
		expect(inputs[1]).toBe(urls[MAX_PREVIEW_LINES]);
		expect(wrapper.findAll(".video")).toHaveLength(MAX_PREVIEW_LINES + 1);
	});

	it("shows server and local line failures while keeping successful previews", async () => {
		const urls = ["https://example.com/good.mp4", "https://example.com/bad.mp4", "not a url"];
		API.get.mockResolvedValueOnce({
			data: {
				success: true,
				result: [{ service: "direct", id: urls[0], title: "Good" }],
				failures: [
					{
						line: 2,
						error: {
							name: "UnsupportedServiceException",
							message: "unsupported",
						},
					},
				],
			},
		});
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;

		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue(urls.join("\n"));
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();

		expect(API.get).toHaveBeenCalledWith(
			`/data/previewAdd?input=${encodeURIComponent(`${urls[0]}\n${urls[1]}`)}`,
			expect.any(Object),
		);
		const failures = wrapper.get('[data-cy="add-preview-failures"]');
		expect(failures.text()).toContain(
			i18n.global.t("add-preview.messages.partial-failures", { count: 2 }),
		);
		expect(failures.text()).toContain(
			i18n.global.t("add-preview.messages.line-failure", {
				line: 2,
				message: i18n.global.t("errors.UnsupportedServiceException"),
			}),
		);
		expect(failures.text()).toContain(
			i18n.global.t("add-preview.messages.line-failure", {
				line: 3,
				message: i18n.global.t("errors.InvalidVideoIdException"),
			}),
		);
		expect(wrapper.findAll(".video")).toHaveLength(1);
	});

	it("explains invalid URLs instead of repeating the placeholder when search is disabled", async () => {
		searchStatus.enabled = false;
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await flush();

		const input = wrapper.get('[data-cy="add-preview-input"] textarea');
		await input.setValue("not-a-url");
		await input.trigger("keydown", { keyCode: 13 });
		await flush();

		const errorText = wrapper.get('[data-cy="add-preview-error"]').text();
		expect(errorText).toContain(i18n.global.t("add-preview.messages.invalid-url-no-search"));
		expect(errorText).not.toBe(i18n.global.t("add-preview.placeholder-no-search"));
		expect(wrapper.find('[data-cy="add-preview-manual-search"]').exists()).toBe(false);
	});

	it("shows retry-after duration on 429 even when the error payload has a name", async () => {
		const { AxiosError } = await import("axios");
		const err = new AxiosError("Too Many Requests", "ERR_BAD_REQUEST", undefined, undefined, {
			status: 429,
			statusText: "Too Many Requests",
			headers: { "retry-after": "15" },
			config: { headers: {} } as never,
			data: {
				success: false,
				error: { name: "TooManyRequests", message: "slow down" },
			},
		});
		API.get.mockRejectedValueOnce(err);
		const { wrapper, appStore } = mountComponent(AddPreview);
		appStore.production = true;
		await wrapper.get('[data-cy="add-preview-input"] textarea').setValue("cats");
		await flush();
		await wrapper.get('[data-cy="add-preview-manual-search"]').trigger("click");
		await flush();

		expect(wrapper.get('[data-cy="add-preview-error"]').text()).toContain(
			i18n.global.t("errors.rate-limited", { duration: "15" }),
		);
	});

	it("clears stale preview results and re-requests when the adapter changes", async () => {
		API.get
			.mockResolvedValueOnce({
				data: {
					success: true,
					result: [{ service: "direct", id: "https://example.com/a.mp4", title: "Old" }],
				},
			})
			.mockResolvedValueOnce({
				data: {
					success: true,
					result: [{ service: "hls", id: "https://example.com/a.mp4", title: "New" }],
				},
			});
		const { wrapper, appStore, settingsStore } = mountComponent(AddPreview);
		appStore.production = true;
		settingsStore.enableAdapterSelector = true;
		await flush();

		await wrapper
			.get('[data-cy="add-preview-input"] textarea')
			.setValue("https://example.com/a.mp4");
		await new Promise(resolve => setTimeout(resolve, 1100));
		await flush();
		expect(wrapper.text()).toContain("Old");

		const selector = wrapper.findComponent('[data-cy="adapter-selector"]');
		(selector as unknown as { vm: { $emit: (e: string, v: string) => void } }).vm.$emit(
			"update:modelValue",
			"hls",
		);
		await flush();
		await flush();

		expect(API.get).toHaveBeenCalledTimes(2);
		expect(API.get.mock.calls[1][0]).toContain("&adapter=hls");
		expect(wrapper.text()).toContain("New");
		expect(wrapper.text()).not.toContain("Old");
	});
});
