import { flushPromises } from "@vue/test-utils";
import { PlayerStatus, Role, type RoomUserInfo } from "ott-common/models/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App.vue";
import UserList from "@/components/UserList.vue";
import LocaleSelector from "@/components/navbar/LocaleSelector.vue";
import NavUser from "@/components/navbar/NavUser.vue";
import vuetify from "@/plugins/vuetify";
import { mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/common-http", () => ({ API }));

const account = { username: "观影用户", loggedIn: true, discordLinked: true };

function viewer(id: string): RoomUserInfo {
	return {
		id,
		name: id,
		role: Role.RegisteredUser,
		status: PlayerStatus.ready,
		isLoggedIn: true,
	};
}

describe("Navigation and user menus", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.stubGlobal("localStorage", {
			getItem: () => null,
			setItem: () => undefined,
			removeItem: () => undefined,
		});
		API.get.mockImplementation(async (path: string) => ({
			data: path === "/auth/grant" ? { token: "test-token" } : { loggedIn: false },
		}));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vuetify.display.update();
	});

	it("loads the room and login forms only when their dialogs open", async () => {
		vi.stubGlobal("innerWidth", 1440);
		vuetify.display.update();
		const { wrapper, miscStore, router } = mountComponent(App, {
			global: {
				stubs: {
					RouterView: true,
					Notifier: true,
					VDialog: {
						props: ["modelValue"],
						template: '<div v-if="modelValue" role="dialog"><slot /></div>',
					},
				},
			},
		});
		await router.isReady();
		await flushPromises();
		expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
		miscStore.setCreateRoomForm(true);
		await vi.waitFor(
			() => expect(wrapper.find('[role="dialog"] form input').exists()).toBe(true),
			{ timeout: 3000 },
		);
		expect(wrapper.get('[role="dialog"]').text()).toContain("创建房间");
		miscStore.setCreateRoomForm(false);
		await flushPromises();
		await wrapper.get('[data-cy="user-logged-out"]').trigger("click");
		await vi.waitFor(
			() =>
				expect(wrapper.find('[role="dialog"] input[type="password"]').exists()).toBe(true),
			{ timeout: 3000 },
		);
	});

	it("closes the account menu when entering fullscreen and keeps it closed on return", async () => {
		const { wrapper, appStore, router } = mountComponent(NavUser);
		await router.isReady();
		appStore.login(account);
		await flushPromises();
		const button = wrapper.get("button.nav-user");
		await button.trigger("click");
		await flushPromises();

		expect(button.attributes("aria-expanded")).toBe("true");
		const menu = document.getElementById(button.attributes("aria-controls") ?? "");
		expect(menu).not.toBeNull();
		expect(menu?.querySelector('a[href="/account"]')).not.toBeNull();
		appStore.setFullscreen(true);
		await flushPromises();
		expect(button.attributes("aria-expanded")).toBe("false");
		appStore.setFullscreen(false);
		await flushPromises();
		expect(button.attributes("aria-expanded")).toBe("false");
	});

	it("closes a language menu when navigating away from its anchor", async () => {
		const { wrapper, router } = mountComponent(LocaleSelector);
		await router.isReady();
		const button = wrapper.get('[data-cy="locale-selector"]');
		await button.trigger("click");
		await flushPromises();
		expect(button.attributes("aria-expanded")).toBe("true");

		await router.push("/rooms");
		await flushPromises();
		expect(button.attributes("aria-expanded")).toBe("false");
	});

	it("removes an open drawer menu when the mobile drawer closes", async () => {
		vi.stubGlobal("innerWidth", 375);
		vuetify.display.update();
		const { wrapper, appStore, router } = mountComponent(App, {
			global: {
				stubs: { RouterView: true, Notifier: true, LogInForm: true, CreateRoomForm: true },
			},
		});
		await router.isReady();
		await flushPromises();
		appStore.login(account);
		await flushPromises();
		await wrapper.get(".nav-shell > button").trigger("click");
		await flushPromises();
		const anchor = wrapper.get(".drawer-account .nav-user");
		await anchor.trigger("click");
		await flushPromises();
		const menuId = anchor.attributes("aria-controls") ?? "";
		expect(anchor.attributes("aria-expanded")).toBe("true");
		expect(document.getElementById(menuId)).not.toBeNull();

		await wrapper.get(".drawer-heading button").trigger("click");
		await flushPromises();
		expect(wrapper.find(".drawer-account").exists()).toBe(false);
		expect(document.getElementById(menuId)).toBeNull();
	});

	it("renders registered members as avatar cards and keeps guests compact", async () => {
		const guest: RoomUserInfo = {
			id: "guest",
			name: "访客",
			role: Role.UnregisteredUser,
			status: PlayerStatus.none,
			isLoggedIn: false,
		};
		const { wrapper, router } = mountComponent(UserList, {
			props: { users: [viewer("alice"), guest] },
		});
		await router.isReady();

		const registered = wrapper.get('[data-user-kind="registered"]');
		expect(registered.classes()).toContain("registered");
		expect(registered.find(".user-avatar").exists()).toBe(true);
		expect(registered.text()).toContain("注册用户");
		const guestRow = wrapper.get('[data-user-kind="guest"]');
		expect(guestRow.classes()).not.toContain("registered");
		expect(guestRow.find(".user-avatar").exists()).toBe(false);
	});

	it("does not transfer an open user menu to another person when someone leaves", async () => {
		const { wrapper, router } = mountComponent(UserList, {
			props: { users: [viewer("alice"), viewer("bob")] },
		});
		await router.isReady();
		const alice = wrapper.findAll(".user-actions")[0];
		await alice.trigger("click");
		await flushPromises();
		const menuId = alice.attributes("aria-controls") ?? "";
		expect(alice.attributes("aria-expanded")).toBe("true");

		await wrapper.setProps({ users: [viewer("bob")] });
		await flushPromises();
		expect(wrapper.get(".user .name").text()).toBe("bob");
		expect(wrapper.get(".user-actions").attributes("aria-expanded")).toBe("false");
		expect(document.getElementById(menuId)).toBeNull();
	});
});
