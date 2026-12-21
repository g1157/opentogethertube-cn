import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomRequestType, type ServerMessageEvent } from "ott-common/models/messages";
import { createTestPinia, useToastStore } from "@/store";
import { ToastStyle } from "@/models/toast";

function makeEvent(type: RoomRequestType, name = "Alice"): ServerMessageEvent {
	return {
		action: "event",
		request: { type } as ServerMessageEvent["request"],
		user: { name, isLoggedIn: true },
		additional: {},
	};
}

describe("toast queue", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("keeps a bounded history and drops the oldest notices", () => {
		createTestPinia();
		const toastStore = useToastStore();
		for (let index = 0; index < 100; index++) {
			toastStore.addToast({
				content: `notice-${index}`,
				style: ToastStyle.Neutral,
			});
		}
		expect(toastStore.notifications).toHaveLength(30);
		expect(toastStore.notifications[0].content).toBe("notice-70");
		expect(toastStore.notifications.at(-1)?.content).toBe("notice-99");
	});

	it("does not clobber unrelated neutral non-event toasts emitted within 3s", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		createTestPinia();
		const toastStore = useToastStore();

		toastStore.addToast({
			content: "copied-invite",
			style: ToastStyle.Neutral,
			level: "social",
		});
		vi.advanceTimersByTime(500);
		toastStore.addToast({
			content: "saved-preference",
			style: ToastStyle.Neutral,
			level: "social",
		});

		expect(toastStore.notifications).toHaveLength(2);
		expect(toastStore.notifications[0].content).toBe("copied-invite");
		expect(toastStore.notifications[1].content).toBe("saved-preference");
	});

	it("coalesces rapid identical room events in place", () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
		createTestPinia();
		const toastStore = useToastStore();

		toastStore.addToast({
			content: "Alice joined",
			style: ToastStyle.Neutral,
			event: makeEvent(RoomRequestType.JoinRequest, "Alice"),
		});
		vi.advanceTimersByTime(1000);
		toastStore.addToast({
			content: "Alice joined again",
			style: ToastStyle.Neutral,
			event: makeEvent(RoomRequestType.JoinRequest, "Alice"),
		});

		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].content).toBe("Alice joined again");
	});
});
