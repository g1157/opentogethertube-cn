import { afterEach, describe, expect, it, vi } from "vitest";
import { RoomRequestType, type ServerMessageEvent } from "ott-common/models/messages";
import { createTestPinia, useToastStore } from "@/store";
import { ToastStyle } from "@/models/toast";
import { computeToastChatOffset } from "@/util/toast";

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

	it("lifts the toast stack clear of the floating chat handle only when they overlap", () => {
		const base = {
			viewportWidth: 1280,
			viewportHeight: 720,
			handleTop: 660,
			handleBottom: 692,
			handleLeft: 1204,
			handleRight: 1240,
			stackHeight: 80,
			stackWidth: 300,
		};
		// Stack occupies y=628..708; handle starts at 660 -> lift so the stack ends 8px above it.
		expect(computeToastChatOffset(base)).toBe(56);
		// Handle well above the stack: nothing to do.
		expect(computeToastChatOffset({ ...base, handleTop: 480, handleBottom: 512 })).toBe(0);
		// Handle on the opposite side of the viewport: nothing to do.
		expect(computeToastChatOffset({ ...base, handleLeft: 40, handleRight: 76 })).toBe(0);
		// Missing/zero-sized handle.
		expect(computeToastChatOffset({ ...base, handleTop: 0, handleBottom: 0 })).toBe(0);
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
