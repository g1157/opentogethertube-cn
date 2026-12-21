import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { API } from "@/common-http";
import { i18n } from "@/i18n";
import LogInForm from "@/components/LogInForm.vue";
import CreateRoomForm from "@/components/CreateRoomForm.vue";
import { flush, mountComponent } from "./component-test-utils";

describe("stage A review fixes", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("enables LogInForm submit without blurring password and logs in after validate()", async () => {
		vi.spyOn(API, "get").mockResolvedValue({ data: { discordEnabled: false } } as never);
		const postSpy = vi.spyOn(API, "post").mockResolvedValue({
			data: {
				success: true,
				token: "rotated-token-123",
				user: { username: "alice" },
			},
		} as never);

		const { wrapper, usersStore, appStore } = mountComponent(LogInForm);
		await flush();

		const callOrder: string[] = [];
		const setTokenSpy = vi.spyOn(usersStore, "setAuthToken").mockImplementation(() => {
			callOrder.push("setAuthToken");
		});
		const loginSpy = vi.spyOn(appStore, "login").mockImplementation(() => {
			callOrder.push("appStore.login");
		});

		const submitBtn = wrapper.find('[data-cy="login-button"]');
		expect(submitBtn.attributes("disabled")).toBeDefined();

		const userInput = wrapper.find('[data-cy="login-user"] input');
		const passwordInput = wrapper.find('[data-cy="login-password"] input');
		await userInput.setValue("alice");
		await passwordInput.setValue("secret123");
		await nextTick();

		// Submit button must become enabled without blurring the password field.
		expect(submitBtn.attributes("disabled")).toBeUndefined();

		await wrapper.find("form").trigger("submit");
		await vi.waitFor(() => {
			expect(wrapper.emitted("shouldClose")).toHaveLength(1);
		});

		expect(postSpy).toHaveBeenCalledWith("/user/login", {
			user: "alice",
			password: "secret123",
		});
		expect(setTokenSpy).toHaveBeenCalledWith("rotated-token-123");
		expect(loginSpy).toHaveBeenCalledWith({ username: "alice" });
		expect(callOrder).toEqual(["setAuthToken", "appStore.login"]);
	});

	it("keeps CreateRoomForm slug field visible while settings are collapsed", async () => {
		const { wrapper } = mountComponent(CreateRoomForm);
		await nextTick();

		const titleLabel = i18n.global.t("create-room-form.title");
		const slugLabel = i18n.global.t("create-room-form.name");
		expect(wrapper.text()).toContain(titleLabel);
		expect(wrapper.text()).toContain(slugLabel);

		const inputs = wrapper.findAll('input[type="text"]');
		expect(inputs.length).toBeGreaterThanOrEqual(2);

		await inputs[0].setValue("影院");
		await nextTick();

		// Slug field stays visible and empty for 2-char titles so the user can fill it immediately.
		expect(wrapper.text()).toContain(slugLabel);
		expect((inputs[1].element as HTMLInputElement).value).toBe("");
		const submitBtn = wrapper.find('button[type="submit"]');
		expect(submitBtn.attributes("disabled")).toBeDefined();
	});
});
