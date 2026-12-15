import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import { usePortraitChatViewport } from "@/components/composables/portrait-chat-viewport";

function createFakeVisualViewport(height: number, offsetTop = 0) {
	const target = new EventTarget();
	const state = { height, offsetTop, width: 412, offsetLeft: 0, scale: 1 };
	Object.defineProperties(target, {
		height: { get: () => state.height },
		offsetTop: { get: () => state.offsetTop },
		width: { get: () => state.width },
		offsetLeft: { get: () => state.offsetLeft },
		scale: { get: () => state.scale },
	});
	return {
		viewport: target,
		update(nextHeight: number, nextOffsetTop = 0, nextScale = 1) {
			state.height = nextHeight;
			state.offsetTop = nextOffsetTop;
			state.scale = nextScale;
			target.dispatchEvent(new Event("resize"));
			target.dispatchEvent(new Event("scroll"));
		},
	};
}

describe("usePortraitChatViewport", () => {
	let originalInnerHeight: number;
	let originalScrollX: PropertyDescriptor | undefined;
	let originalScrollY: PropertyDescriptor | undefined;
	let currentScrollY = 0;

	beforeEach(() => {
		originalInnerHeight = window.innerHeight;
		originalScrollX = Object.getOwnPropertyDescriptor(window, "scrollX");
		originalScrollY = Object.getOwnPropertyDescriptor(window, "scrollY");
		currentScrollY = 120;
		Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
		Object.defineProperty(window, "scrollX", { configurable: true, get: () => 0 });
		Object.defineProperty(window, "scrollY", {
			configurable: true,
			get: () => currentScrollY,
		});
		vi.spyOn(window, "scrollTo").mockImplementation((options?: ScrollToOptions | number) => {
			if (options && typeof options === "object" && typeof options.top === "number") {
				currentScrollY = options.top;
			}
		});
	});

	afterEach(() => {
		document.documentElement.classList.remove("ott-portrait-chat-lock");
		Object.defineProperty(window, "innerHeight", {
			configurable: true,
			value: originalInnerHeight,
		});
		if (originalScrollX) {
			Object.defineProperty(window, "scrollX", originalScrollX);
		}
		if (originalScrollY) {
			Object.defineProperty(window, "scrollY", originalScrollY);
		}
		vi.restoreAllMocks();
	});

	function mountHarness(onChange?: () => void) {
		const active = ref(false);
		const isFullscreen = ref(false);
		let api!: ReturnType<typeof usePortraitChatViewport>;
		const wrapper = mount(
			defineComponent({
				setup() {
					api = usePortraitChatViewport(active, isFullscreen, onChange);
					return {};
				},
				template: "<div />",
			}),
		);
		return { wrapper, active, isFullscreen, api };
	}

	it("tracks visualViewport height and offsetTop while keyboard opens and restores scroll on close", async () => {
		const fake = createFakeVisualViewport(844, 0);
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: fake.viewport,
		});
		const onChange = vi.fn();
		const { wrapper, active, api } = mountHarness(onChange);

		active.value = true;
		await nextTick();
		expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(true);
		expect(api.style.value).toEqual({
			"--portrait-vv-top": "0px",
			"--portrait-vv-height": "844px",
		});
		expect(api.keyboardOpen.value).toBe(false);

		// Soft keyboard shrinks visualViewport and shifts offsetTop.
		currentScrollY = 380;
		fake.update(460, 140);
		await nextTick();
		expect(api.keyboardOpen.value).toBe(true);
		expect(api.style.value).toEqual({
			"--portrait-vv-top": "140px",
			"--portrait-vv-height": "460px",
		});
		expect(onChange).toHaveBeenCalled();

		// Dismissing the keyboard snaps any browser-nudged document scroll back to savedScroll.
		fake.update(844, 0);
		await nextTick();
		expect(api.keyboardOpen.value).toBe(false);
		expect(currentScrollY).toBe(120);

		// Closing portrait chat unlocks background scrolling and preserves original scroll.
		currentScrollY = 260;
		active.value = false;
		await nextTick();
		expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(false);
		expect(api.style.value).toBeUndefined();
		expect(currentScrollY).toBe(120);
		wrapper.unmount();
	});

	it("does not treat a pinch-zoom viewport shrink as an open keyboard", async () => {
		const fake = createFakeVisualViewport(844, 0);
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: fake.viewport,
		});
		const { wrapper, active, api } = mountHarness();

		active.value = true;
		await nextTick();
		fake.update(460, 0, 2);
		await nextTick();

		expect(api.keyboardOpen.value).toBe(false);
		expect(api.style.value?.["--portrait-vv-height"]).toBe("460px");
		wrapper.unmount();
	});

	it("does not clobber scroll position when exiting portrait chat directly into fullscreen", async () => {
		const fake = createFakeVisualViewport(844, 0);
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: fake.viewport,
		});
		const { wrapper, active, isFullscreen } = mountHarness();

		active.value = true;
		await nextTick();
		(window.scrollTo as ReturnType<typeof vi.fn>).mockClear();

		isFullscreen.value = true;
		active.value = false;
		await nextTick();
		expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(false);
		expect(window.scrollTo).not.toHaveBeenCalled();
		wrapper.unmount();
	});
});
