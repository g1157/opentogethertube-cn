import { describe, expect, it } from "vitest";
import { createTestPinia, useToastStore } from "@/store";
import { ToastStyle } from "@/models/toast";

describe("toast queue", () => {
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
});
