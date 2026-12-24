import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { RoomRequestType } from "ott-common/models/messages";
import { PlayerStatus, Role, type RoomUserInfo } from "ott-common/models/types";
import { Grants } from "ott-common/permissions";
import UserList from "@/components/UserList.vue";
import { flush, mountComponent } from "./component-test-utils";

const { API } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), put: vi.fn() },
}));

vi.mock("@/common-http", () => ({ API }));

function user(
	id: string,
	name: string,
	role: Role,
	extra: Partial<RoomUserInfo> = {},
): RoomUserInfo {
	return {
		id,
		name,
		role,
		isLoggedIn: role !== Role.UnregisteredUser,
		status: PlayerStatus.ready,
		...extra,
	};
}

async function openMenu(wrapper: ReturnType<typeof mountComponent>["wrapper"], index = 0) {
	const trigger = wrapper.findAll(".user-actions")[index];
	expect(trigger).toBeDefined();
	await trigger.trigger("click");
	await flushPromises();
	return trigger.attributes("aria-controls") ?? "";
}

function menuItem(menuId: string, selector: string): HTMLElement | null {
	return document.getElementById(menuId)?.querySelector(selector) ?? null;
}

describe("UserList moderation and ownership actions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		API.post.mockResolvedValue({ data: { success: true } });
	});

	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("lets a moderator mute a member for each duration", async () => {
		const mod = user("mod", "Mod", Role.Moderator);
		const alice = user("alice", "Alice", Role.RegisteredUser);
		const { wrapper, usersStore, roomStore, connection } = mountComponent(UserList, {
			props: { users: [mod, alice] },
		});
		usersStore.you = mod;
		usersStore.users = new Map([
			[mod.id, mod],
			[alice.id, alice],
		]);
		roomStore.grants = new Grants();
		await flushPromises();

		const menuId = await openMenu(wrapper);
		expect(menuItem(menuId, '[data-cy="user-mute-300"]')).not.toBeNull();
		expect(menuItem(menuId, '[data-cy="user-mute-900"]')).not.toBeNull();
		expect(menuItem(menuId, '[data-cy="user-mute-3600"]')).not.toBeNull();
		expect(menuItem(menuId, '[data-cy="user-unmute"]')).toBeNull();
		expect(menuItem(menuId, '[data-cy="user-transfer-ownership"]')).toBeNull();

		menuItem(menuId, '[data-cy="user-mute-900"]')!.click();
		await flush();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId: "alice",
					action: "mute",
					durationSeconds: 900,
				},
			},
		]);
	});

	it("shows the muted badge and offers unmute for a muted member", async () => {
		const mod = user("mod", "Mod", Role.Moderator);
		const alice = user("alice", "Alice", Role.RegisteredUser, {
			mutedUntil: Date.now() + 60_000,
		});
		const { wrapper, usersStore, roomStore, connection } = mountComponent(UserList, {
			props: { users: [mod, alice] },
		});
		usersStore.you = mod;
		usersStore.users = new Map([
			[mod.id, mod],
			[alice.id, alice],
		]);
		roomStore.grants = new Grants();
		await flushPromises();

		expect(wrapper.find(".muted-label").exists()).toBe(true);

		const menuId = await openMenu(wrapper);
		expect(menuItem(menuId, '[data-cy="user-mute-300"]')).toBeNull();
		expect(menuItem(menuId, '[data-cy="user-unmute"]')).not.toBeNull();
		menuItem(menuId, '[data-cy="user-unmute"]')!.click();
		await flush();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.MuteUserRequest,
					clientId: "alice",
					action: "unmute",
				},
			},
		]);
	});

	it("hides mute and ownership actions when the viewer lacks permission", async () => {
		const viewer = user("viewer", "Viewer", Role.UnregisteredUser, { isLoggedIn: false });
		const alice = user("alice", "Alice", Role.RegisteredUser);
		const { wrapper, usersStore, roomStore } = mountComponent(UserList, {
			props: { users: [viewer, alice] },
		});
		usersStore.you = viewer;
		usersStore.users = new Map([
			[viewer.id, viewer],
			[alice.id, alice],
		]);
		roomStore.grants = new Grants();
		await flushPromises();

		expect(wrapper.find(".user-actions").exists()).toBe(false);
	});

	it("does not offer mute or transfer on equal or higher roles", async () => {
		const mod = user("mod", "Mod", Role.Moderator);
		const otherMod = user("mod2", "OtherMod", Role.Moderator);
		const owner = user("owner", "Owner", Role.Owner);
		const { wrapper, usersStore, roomStore } = mountComponent(UserList, {
			props: { users: [mod, otherMod, owner] },
		});
		usersStore.you = mod;
		usersStore.users = new Map([
			[mod.id, mod],
			[otherMod.id, otherMod],
			[owner.id, owner],
		]);
		roomStore.grants = new Grants();
		await flushPromises();

		const menuId = await openMenu(wrapper, 0);
		expect(menuItem(menuId, '[data-cy="user-mute-300"]')).toBeNull();
		expect(menuItem(menuId, '[data-cy="user-transfer-ownership"]')).toBeNull();
		expect(menuItem(menuId, '[data-cy="user-unmute"]')).toBeNull();
	});

	it("lets the owner offer ownership transfer only to logged-in members", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const alice = user("alice", "Alice", Role.RegisteredUser);
		const guest = user("guest", "Guest", Role.UnregisteredUser, { isLoggedIn: false });
		const { wrapper, usersStore, roomStore } = mountComponent(UserList, {
			props: { users: [owner, alice, guest] },
		});
		usersStore.you = owner;
		usersStore.users = new Map([
			[owner.id, owner],
			[alice.id, alice],
			[guest.id, guest],
		]);
		roomStore.grants = new Grants();
		await flushPromises();

		const ownerMenuId = await openMenu(wrapper, 0);
		expect(menuItem(ownerMenuId, '[data-cy="user-transfer-ownership"]')).not.toBeNull();
		menuItem(ownerMenuId, '[data-cy="user-transfer-ownership"]')!.click();
		await flush();
		expect(wrapper.emitted("transfer-ownership")?.[0]).toEqual([alice]);

		const guestMenuId = await openMenu(wrapper, 1);
		expect(menuItem(guestMenuId, '[data-cy="user-transfer-ownership"]')).toBeNull();
	});
});
