import { describe, expect, it, vi } from "vitest";
import ShareInvite from "@/components/ShareInvite.vue";
import { mountComponent } from "./component-test-utils";

describe("ShareInvite component", () => {
	it("renders full url without query params if there is no short url present", () => {
		const { wrapper, roomStore } = mountComponent(ShareInvite);
		roomStore.name = "foobar";

		expect(
			(wrapper.get('[data-cy="share-invite-link"] input').element as HTMLInputElement).value,
		).not.toContain("foobar");
	});

	it("renders with short url if present", async () => {
		const { wrapper, appStore, roomStore } = mountComponent(ShareInvite);
		roomStore.name = "foobar";
		appStore.shortUrl = "ottr.cc";
		await wrapper.vm.$nextTick();

		expect(
			(wrapper.get('[data-cy="share-invite-link"] input').element as HTMLInputElement).value,
		).toBe("https://ottr.cc/foobar");
	});

	it("selects the entire current URL on dialog entry after the focus trap opens", async () => {
		const { wrapper, appStore, roomStore } = mountComponent(ShareInvite, {
			attachTo: document.body,
		});
		roomStore.name = "Friday";
		appStore.shortUrl = "ott.example";
		await wrapper.vm.$nextTick();
		(wrapper.vm as unknown as { selectLink: () => void }).selectLink();
		const input = wrapper.get("input").element as HTMLInputElement;
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(0);
		expect(input.selectionEnd).toBe("https://ott.example/Friday".length);
		wrapper.unmount();
	});

	it("copies the link to the clipboard when the copy button is clicked", async () => {
		const writeText = vi.fn();
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const { wrapper, appStore, roomStore } = mountComponent(ShareInvite);
		roomStore.name = "foobar";
		appStore.shortUrl = "ottr.cc";
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="share-invite-link"] [role="button"]').trigger("click");

		expect(writeText).toHaveBeenCalledWith("https://ottr.cc/foobar");
	});

	it("becomes success color when you click copy", async () => {
		vi.useFakeTimers();
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn() },
		});
		const { wrapper, appStore, roomStore } = mountComponent(ShareInvite);
		roomStore.name = "foobar";
		appStore.shortUrl = "ottr.cc";
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="share-invite-link"] [role="button"]').trigger("click");
		expect(wrapper.get('[data-cy="share-invite-link"]').classes()).toContain("text-success");

		vi.advanceTimersByTime(3000);
		await wrapper.vm.$nextTick();
		expect(wrapper.get('[data-cy="share-invite-link"]').classes()).not.toContain(
			"text-success",
		);
		vi.useRealTimers();
	});

	it("shows visible feedback when copying fails", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
		});
		const execCommand = vi.fn().mockReturnValue(false);
		Object.defineProperty(document, "execCommand", {
			configurable: true,
			value: execCommand,
		});
		const { wrapper, appStore, roomStore } = mountComponent(ShareInvite);
		roomStore.name = "foobar";
		appStore.shortUrl = "ottr.cc";
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="share-invite-link"] [role="button"]').trigger("click");
		await Promise.resolve();
		await wrapper.vm.$nextTick();

		expect(wrapper.text()).toContain("自动复制失败");
		consoleError.mockRestore();
	});
});
