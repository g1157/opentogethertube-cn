import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Notifier from "@/components/Notifier.vue";
import { ToastStyle } from "@/models/toast";
import { useAppStore } from "@/store";
import { RoomRequestType } from "ott-common/models/messages";
import { fullscreenNoticeHost } from "@/util/toast";
import { mountComponent } from "./component-test-utils";

describe("Notifier component", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("renders a toast notification", async () => {
		const { wrapper, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		toastStore.addToast({ style: ToastStyle.Neutral, content: "test" });
		await wrapper.vm.$nextTick();

		expect(toastStore.notifications).toHaveLength(1);
	});

	it("keeps the landscape notification area clear of playback controls only during a video", async () => {
		const { wrapper, roomStore } = mountComponent(Notifier);
		expect(wrapper.get(".toast-list").classes()).not.toContain("toast-list--watching");
		await roomStore.sync({
			action: "sync",
			currentSource: { service: "direct", id: "https://example.org/film.mp4", title: "Film" },
		});
		await wrapper.vm.$nextTick();
		expect(wrapper.get(".toast-list").classes()).toContain("toast-list--watching");
		await roomStore.sync({ action: "sync", currentSource: null });
		await wrapper.vm.$nextTick();
		expect(wrapper.get(".toast-list").classes()).not.toContain("toast-list--watching");
	});

	it("renders a toast notification with a custom duration", async () => {
		const { wrapper, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		toastStore.addToast({ style: ToastStyle.Neutral, content: "test", duration: 1000 });
		await wrapper.vm.$nextTick();
		expect(toastStore.notifications).toHaveLength(1);

		vi.advanceTimersByTime(1000);
		await wrapper.vm.$nextTick();

		expect(toastStore.notifications).toHaveLength(0);
	});

	it("expires join/leave and seek notices using the viewer's separate durations", async () => {
		const { wrapper, eventsStore, settingsStore, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		settingsStore.update({ presenceNoticeSeconds: 1, seekNoticeSeconds: 2 });
		for (const type of [
			RoomRequestType.JoinRequest,
			RoomRequestType.LeaveRequest,
			RoomRequestType.SeekRequest,
		]) {
			await eventsStore.event({
				request: { type, value: 123 },
				user: { name: "Alice" },
				additional: { user: { name: "Bob" } },
			} as never);
		}
		await wrapper.vm.$nextTick();
		expect(toastStore.notifications).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(1000);
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].event?.request.type).toBe(RoomRequestType.SeekRequest);
		await vi.advanceTimersByTimeAsync(1000);
		expect(toastStore.notifications).toHaveLength(0);
	});

	it("can disable room activity notices without hiding errors", async () => {
		const { appStore, eventsStore, settingsStore, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		settingsStore.update({ presenceNoticeSeconds: 0, seekNoticeSeconds: 0 });
		for (const type of [
			RoomRequestType.JoinRequest,
			RoomRequestType.LeaveRequest,
			RoomRequestType.SeekRequest,
		]) {
			await eventsStore.event({
				request: { type, value: 123 },
				user: { name: "Alice" },
				additional: { user: { name: "Bob" } },
			} as never);
		}
		expect(toastStore.notifications).toHaveLength(0);
		await appStore.error({ action: "error", name: "VideoUnavailable" });
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].style).toBe(ToastStyle.Error);
	});

	for (const [toastStyle, className] of [
		[ToastStyle.Success, "bg-success"],
		[ToastStyle.Error, "bg-error"],
	] as const) {
		it(`renders a toast notification with ${className} style`, async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			toastStore.addToast({ content: "test", style: toastStyle });
			await wrapper.vm.$nextTick();

			expect(wrapper.get(".toast").classes()).toContain(className);
		});
	}

	it("renders toast structure used for dynamic sizing", async () => {
		const { wrapper, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		toastStore.addToast({ style: ToastStyle.Neutral, content: "test", duration: 1000 });
		await wrapper.vm.$nextTick();

		expect(wrapper.get(".toast-content").text()).toContain("test");
		expect((wrapper.get(".bar").element as HTMLElement).style.animationDuration).toBe("1000ms");
	});

	it("shows a close all button if there is more than 1 toast", async () => {
		const { wrapper, toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		toastStore.addToast({ style: ToastStyle.Neutral, content: "test" });
		toastStore.addToast({ style: ToastStyle.Neutral, content: "test" });
		await wrapper.vm.$nextTick();

		expect(toastStore.notifications).toHaveLength(2);
		await wrapper.get('[data-cy="toast-close-all"]').trigger("click");

		expect(toastStore.notifications).toHaveLength(0);
	});

	describe("fullscreen notices", () => {
		function withHost() {
			const host = document.createElement("div");
			document.body.append(host);
			fullscreenNoticeHost.value = host;
			useAppStore().setFullscreen(true);
			return host;
		}

		function teleportedText() {
			return [...document.querySelectorAll(".toast-list--fullscreen .toast")]
				.map(node => node.textContent ?? "")
				.join(" ");
		}

		beforeEach(() => {
			document.body.innerHTML = "";
			fullscreenNoticeHost.value = null;
		});

		afterEach(() => {
			fullscreenNoticeHost.value = null;
			document.body.innerHTML = "";
		});

		it("teleports notices into the player and keeps critical and content levels", async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			withHost();
			toastStore.addToast({ style: ToastStyle.Neutral, content: "error", level: "critical" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "played", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "joined" });
			await wrapper.vm.$nextTick();

			const text = teleportedText();
			expect(text).toContain("error");
			expect(text).toContain("played");
			expect(text).not.toContain("joined");
		});

		it("caps the stack and counts what it hid", async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			withHost();
			toastStore.addToast({ style: ToastStyle.Neutral, content: "one", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "two", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "three", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "four", level: "content" });
			await wrapper.vm.$nextTick();

			// Newest first, and the older notices collapse into the counter.
			const text = teleportedText();
			expect(text).toContain("three");
			expect(text).toContain("four");
			expect(text).not.toContain("one");
			expect(document.querySelector(".toast-more")?.textContent).toContain("2");
		});

		it("expands every pending notice from the counter and holds the new ones open", async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			withHost();
			toastStore.addToast({
				style: ToastStyle.Neutral,
				content: "played",
				level: "content",
				duration: 3000,
			});
			toastStore.addToast({
				style: ToastStyle.Neutral,
				content: "skipped",
				level: "critical",
				duration: 20000,
			});
			toastStore.addToast({ style: ToastStyle.Neutral, content: "joined", duration: 1000 });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "left", duration: 1000 });
			await wrapper.vm.$nextTick();
			expect(teleportedText()).not.toContain("joined");

			const toggle = document.querySelector<HTMLButtonElement>(
				'[data-cy="toast-more-toggle"]',
			);
			expect(toggle).not.toBeNull();
			toggle!.click();
			await wrapper.vm.$nextTick();

			// Everything shows, including the social notices fullscreen filters out, and the
			// expanded cards carry no countdown bar.
			const expandedText = teleportedText();
			expect(expandedText).toContain("played");
			expect(expandedText).toContain("skipped");
			expect(expandedText).toContain("joined");
			expect(expandedText).toContain("left");
			expect(document.querySelector('[data-cy="toast-more-toggle"]')).toBeNull();
			expect(document.querySelector(".toast .bar")).toBeNull();

			// The already-visible card keeps its own schedule; the newly revealed ones are
			// held open until closed, so their short durations do not expire mid-review.
			await vi.advanceTimersByTimeAsync(5000);
			await wrapper.vm.$nextTick();
			expect(toastStore.notifications).toHaveLength(3);
			expect(teleportedText()).toContain("joined");
			expect(teleportedText()).toContain("left");

			const collapse = document.querySelector<HTMLButtonElement>(
				'[data-cy="toast-collapse"]',
			);
			expect(collapse).not.toBeNull();
			collapse!.click();
			await wrapper.vm.$nextTick();
			expect(document.querySelector('[data-cy="toast-collapse"]')).toBeNull();
			expect(document.querySelector('[data-cy="toast-more-toggle"]')?.textContent).toContain(
				"2",
			);
		});

		it("closes individual notices and all of them from the review view", async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			withHost();
			toastStore.addToast({ style: ToastStyle.Neutral, content: "one", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "two", level: "content" });
			toastStore.addToast({ style: ToastStyle.Neutral, content: "three" });
			await wrapper.vm.$nextTick();
			document.querySelector<HTMLButtonElement>('[data-cy="toast-more-toggle"]')!.click();
			await wrapper.vm.$nextTick();
			expect(teleportedText()).toContain("one");

			const closeButtons =
				document.querySelectorAll<HTMLButtonElement>(".toast-actions button");
			expect(closeButtons.length).toBe(3);
			closeButtons[0].click();
			await wrapper.vm.$nextTick();
			expect(toastStore.notifications).toHaveLength(2);
			expect(teleportedText()).not.toContain("one");

			document.querySelector<HTMLButtonElement>('[data-cy="toast-close-all"]')!.click();
			await wrapper.vm.$nextTick();
			expect(toastStore.notifications).toHaveLength(0);
			// An emptied list ends the review view by itself.
			expect(document.querySelector('[data-cy="toast-collapse"]')).toBeNull();
			expect(document.querySelector('[data-cy="toast-more-toggle"]')).toBeNull();
		});

		it("caps the windowed stack instead of letting bursts pile up", async () => {
			const { wrapper, toastStore } = mountComponent(Notifier);
			toastStore.clearAllToasts();
			for (const content of ["one", "two", "three", "four", "five", "six"]) {
				toastStore.addToast({ style: ToastStyle.Neutral, content });
			}
			await wrapper.vm.$nextTick();

			expect(wrapper.find(".toast-list--fullscreen").exists()).toBe(false);
			// Newest first; the older cards collapse into the counter instead of stacking up.
			const rendered = wrapper.findAll(".toast").map(node => node.text());
			expect(rendered).toHaveLength(4);
			expect(rendered.join(" ")).toContain("six");
			expect(rendered.join(" ")).not.toContain("one");
			expect(wrapper.get(".toast-more").text()).toContain("2");
			// The hidden cards stay in the state and keep expiring on their own.
			expect(toastStore.notifications).toHaveLength(6);

			// The counter is a button in the windowed layout too.
			await wrapper.get('[data-cy="toast-more-toggle"]').trigger("click");
			expect(wrapper.findAll(".toast")).toHaveLength(6);
			expect(wrapper.get(".toast-list").classes()).toContain("toast-list--expanded");

			await wrapper.get('[data-cy="toast-collapse"]').trigger("click");
			expect(wrapper.findAll(".toast")).toHaveLength(4);
		});
	});

	it("keeps the last toast when a closed notification id is already gone", async () => {
		const { toastStore } = mountComponent(Notifier);
		toastStore.clearAllToasts();
		toastStore.addToast({ style: ToastStyle.Neutral, content: "kept" });
		toastStore.addToast({ style: ToastStyle.Neutral, content: "also-kept" });

		toastStore.removeToast(Symbol("gone"));
		expect(toastStore.notifications).toHaveLength(2);

		const removeId = toastStore.notifications[1].id;
		toastStore.removeToast(removeId);
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].content).toBe("kept");
	});
});
