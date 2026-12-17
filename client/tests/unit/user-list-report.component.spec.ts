import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { PlayerStatus, Role } from "ott-common/models/types";
import UserList from "@/components/UserList.vue";
import { flush, mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), put: vi.fn() },
}));

vi.mock("@/common-http", () => ({ API }));

describe("UserList member report dialog", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		API.post.mockResolvedValue({ data: { success: true } });
	});

	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("keeps the report dialog open after the hover member menu closes", async () => {
		const { wrapper, appStore, usersStore } = mountComponent(UserList, {
			props: {
				users: [
					{
						id: "alice",
						name: "Alice",
						role: Role.RegisteredUser,
						isLoggedIn: true,
						status: PlayerStatus.ready,
					},
				],
			},
		});
		appStore.login({ username: "viewer", discordLinked: false });
		usersStore.setYou({ action: "you", info: { id: "viewer" } });
		await nextTick();

		const trigger = wrapper.get(".member-avatar-trigger");
		await trigger.trigger("mouseenter");
		await vi.waitFor(
			() => expect(document.querySelector('[data-cy="moderation-report"]')).not.toBeNull(),
			{ timeout: 1500 },
		);
		(document.querySelector('[data-cy="moderation-report"]') as HTMLElement).click();
		await flush();

		await trigger.trigger("mouseleave");
		await new Promise(resolve => setTimeout(resolve, 200));
		await nextTick();
		expect(document.querySelector('[data-cy="report-submit"]')).not.toBeNull();
	});
});
