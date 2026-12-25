import { flushPromises } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Account from "@/views/Account.vue";
import { prepareAvatar } from "@/util/avatar";
import { mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: {
		get: vi.fn(),
		post: vi.fn(),
		put: vi.fn(),
		patch: vi.fn(),
		delete: vi.fn(),
	},
}));

vi.mock("@/common-http", () => ({ API }));
vi.mock("@/util/avatar", async importOriginal => {
	const actual = await importOriginal<typeof import("@/util/avatar")>();
	return { ...actual, prepareAvatar: vi.fn() };
});

const baseAccount = {
	success: true,
	username: "viewer",
	email: null as string | null,
	discordLinked: false,
	hasPassword: true,
	avatarUrl: null as string | null,
	bio: null as string | null,
};

const dialogStub = {
	UiDialog: {
		props: ["modelValue"],
		template: '<div v-if="modelValue" role="dialog"><slot /></div>',
	},
};

async function mountAccount() {
	const result = mountComponent(Account, { global: { stubs: dialogStub } });
	await result.router.push("/account");
	await result.router.isReady();
	await flushPromises();
	return result;
}

describe("Account page", () => {
	let currentAccount: typeof baseAccount;

	beforeEach(() => {
		vi.resetAllMocks();
		currentAccount = { ...baseAccount };
		API.get.mockImplementation(async (url: string) => {
			if (url === "/user/account") {
				return { data: { ...currentAccount } };
			}
			throw new Error(`Unexpected GET ${url}`);
		});
		API.patch.mockResolvedValue({ data: { success: true } });
	});

	it("shows compact profile and security rows without loading playlists", async () => {
		const { wrapper } = await mountAccount();

		expect(wrapper.get('[data-cy="account-email-value"]').text()).toContain("尚未添加邮箱。");
		expect(wrapper.find('[data-cy="account-edit-email"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="account-edit-password"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="account-email"]').exists()).toBe(false);
		expect(API.get).not.toHaveBeenCalledWith("/user/playlists");
	});

	it("edits email with current password when the account has a password", async () => {
		const { wrapper } = await mountAccount();

		await wrapper.get('[data-cy="account-edit-email"]').trigger("click");
		await flushPromises();
		const input = wrapper.get('[data-cy="account-email"] input');
		await input.setValue("viewer@example.com");
		const pwInput = wrapper.get('[data-cy="account-email-current-password"] input');
		await pwInput.setValue("old-secret-123");
		await flushPromises();

		currentAccount.email = "viewer@example.com";
		await wrapper.get('[data-cy="account-save-email"]').trigger("submit");
		await flushPromises();
		await flushPromises();

		expect(API.patch).toHaveBeenCalledWith("/user/account", {
			email: "viewer@example.com",
			currentPassword: "old-secret-123",
		});
		expect(wrapper.find('[data-cy="account-email-dialog"]').exists()).toBe(false);
		expect(wrapper.get('[data-cy="account-email-value"]').text()).toBe("viewer@example.com");
	});

	it("edits email without current password when the account has no password", async () => {
		currentAccount = { ...baseAccount, discordLinked: true, hasPassword: false };
		const { wrapper } = await mountAccount();

		await wrapper.get('[data-cy="account-edit-email"]').trigger("click");
		await flushPromises();
		expect(wrapper.find('[data-cy="account-email-current-password"]').exists()).toBe(false);
		const input = wrapper.get('[data-cy="account-email"] input');
		await input.setValue("viewer@example.com");
		await flushPromises();

		currentAccount.email = "viewer@example.com";
		await wrapper.get('[data-cy="account-save-email"]').trigger("submit");
		await flushPromises();
		await flushPromises();

		expect(API.patch).toHaveBeenCalledWith("/user/account", {
			email: "viewer@example.com",
		});
		expect(wrapper.find('[data-cy="account-email-dialog"]').exists()).toBe(false);
		expect(wrapper.get('[data-cy="account-email-value"]').text()).toBe("viewer@example.com");
	});

	it("edits the bio inline", async () => {
		const { wrapper } = await mountAccount();
		await wrapper.get('[data-cy="account-bio"] input').setValue("Hello there");
		await flushPromises();

		currentAccount.bio = "Hello there";
		await wrapper.get('[data-cy="account-save-bio"]').trigger("click");
		await flushPromises();
		await flushPromises();

		expect(API.patch).toHaveBeenCalledWith("/user/account", { bio: "Hello there" });
	});

	it("uploads and removes a profile avatar", async () => {
		vi.mocked(prepareAvatar).mockResolvedValue(new Blob(["avatar"], { type: "image/jpeg" }));
		API.put.mockResolvedValue({
			data: { ...currentAccount, avatarUrl: "/api/user/avatar/1?v=new" },
		});
		API.delete.mockResolvedValue({
			data: { ...currentAccount, avatarUrl: null },
		});
		const { wrapper } = await mountAccount();

		const input = wrapper.get('[data-cy="account-avatar-input"]');
		const file = new File(["source"], "avatar.png", { type: "image/png" });
		Object.defineProperty(input.element, "files", {
			value: [file],
			configurable: true,
		});
		await input.trigger("change");
		await flushPromises();

		expect(prepareAvatar).toHaveBeenCalledWith(file);
		expect(API.put).toHaveBeenCalledWith(
			"/user/account/avatar",
			expect.any(Blob),
			expect.objectContaining({ headers: { "Content-Type": "image/jpeg" } }),
		);
		expect(wrapper.find('[data-cy="account-avatar-remove"]').exists()).toBe(true);
		expect(wrapper.find(".user-avatar img").attributes("src")).toBe("/api/user/avatar/1?v=new");

		await wrapper.get('[data-cy="account-avatar-remove"]').trigger("click");
		await flushPromises();
		expect(API.delete).toHaveBeenCalledWith("/user/account/avatar");
		expect(wrapper.find('[data-cy="account-avatar-remove"]').exists()).toBe(false);
	});

	it("disables Discord unlink until a password is set", async () => {
		currentAccount = { ...baseAccount, discordLinked: true, hasPassword: false };
		const { wrapper } = await mountAccount();

		expect(
			wrapper.get('[data-cy="account-unlink-discord"]').attributes("disabled"),
		).toBeDefined();
		expect(wrapper.text()).toContain("取消关联 Discord 前需要先设置密码。");
	});
});
