import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { RoomRequestType } from "ott-common/models/messages";
import { PlayerStatus, Role, type RoomUserInfo } from "ott-common/models/types";
import OwnershipTransferDialog from "@/components/OwnershipTransferDialog.vue";
import { ToastStyle } from "@/models/toast";
import { flush, mountComponent } from "./component-test-utils";

function user(id: string, name: string, role: Role, isLoggedIn = true): RoomUserInfo {
	return {
		id,
		name,
		role,
		isLoggedIn,
		status: PlayerStatus.ready,
	};
}

function setUsers(
	usersStore: ReturnType<typeof mountComponent>["usersStore"],
	users: RoomUserInfo[],
	self: RoomUserInfo,
) {
	usersStore.initUsers(users);
	usersStore.setYou({ action: "you", info: { id: self.id } });
}

function element(selector: string): HTMLElement | null {
	return document.querySelector(selector);
}

async function waitForElement(selector: string): Promise<HTMLElement> {
	await flushPromises();
	await nextTick();
	await vi.waitFor(() => expect(element(selector)).not.toBeNull(), { timeout: 1500 });
	return element(selector)!;
}

describe("OwnershipTransferDialog", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("confirms an offer as the owner and shows the pending offer with cancel", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const { wrapper, usersStore, connection } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob], owner);
		await nextTick();

		const exposed = wrapper.vm as unknown as { offer(target: RoomUserInfo): void };
		exposed.offer(bob);
		await waitForElement('[data-cy="ownership-transfer-confirm"]');

		element('[data-cy="ownership-transfer-send"]')!.click();
		await flush();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.TransferOwnershipRequest,
					action: "offer",
					targetClientId: "bob",
				},
			},
		]);

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-waiting"]');
		expect(element('[data-cy="ownership-transfer-countdown"]')).not.toBeNull();
		expect(element('[data-cy="ownership-transfer-offer"]')).toBeNull();

		element('[data-cy="ownership-transfer-cancel"]')!.click();
		await flush();
		expect(connection.sent[1]).toEqual({
			action: "req",
			request: {
				type: RoomRequestType.TransferOwnershipRequest,
				action: "cancel",
			},
		});
	});

	it("ignores an offer request from a non-owner", async () => {
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const carol = user("carol", "Carol", Role.RegisteredUser);
		const { wrapper, usersStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [bob, carol], bob);
		await nextTick();

		const exposed = wrapper.vm as unknown as { offer(target: RoomUserInfo): void };
		exposed.offer(carol);
		await flush();
		expect(element('[data-cy="ownership-transfer-confirm"]')).toBeNull();
	});

	it("lets the target accept an incoming offer and reports the promotion", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const { usersStore, connection, toastStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob], bob);
		await nextTick();

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-offer"]');
		expect(element('[data-cy="ownership-transfer-countdown"]')).not.toBeNull();

		element('[data-cy="ownership-transfer-accept"]')!.click();
		await flush();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.TransferOwnershipRequest,
					action: "accept",
				},
			},
		]);

		connection.mockReceive({
			action: "ownership-transfer",
			state: "accepted",
			from: owner,
			to: { ...bob, role: Role.Owner },
		});
		await flushPromises();
		await nextTick();
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].style).toBe(ToastStyle.Success);
		expect(toastStore.notifications[0].content).not.toBe("");
	});

	it("lets the target decline an incoming offer", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const { usersStore, connection, toastStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob], bob);
		await nextTick();

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-offer"]');
		element('[data-cy="ownership-transfer-decline"]')!.click();
		await flush();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.TransferOwnershipRequest,
					action: "decline",
				},
			},
		]);

		connection.mockReceive({
			action: "ownership-transfer",
			state: "declined",
			from: owner,
			to: bob,
		});
		await flushPromises();
		await nextTick();
		expect(toastStore.notifications).toHaveLength(0);
	});

	it("notifies the owner when the target declines and clears the pending offer", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const { usersStore, connection, toastStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob], owner);
		await nextTick();

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-waiting"]');

		connection.mockReceive({
			action: "ownership-transfer",
			state: "declined",
			from: owner,
			to: bob,
		});
		await flushPromises();
		await nextTick();
		expect(toastStore.notifications).toHaveLength(1);
		expect(toastStore.notifications[0].content).toContain("Bob");
	});

	it("notifies the target about cancellation and expiry", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const { usersStore, connection, toastStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob], bob);
		await nextTick();

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-offer"]');
		connection.mockReceive({
			action: "ownership-transfer",
			state: "cancelled",
			from: owner,
			to: bob,
		});
		await flushPromises();
		await nextTick();
		expect(toastStore.notifications).toHaveLength(1);

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: bob,
			expiresAt: Date.now() + 60_000,
		});
		await waitForElement('[data-cy="ownership-transfer-offer"]');
		connection.mockReceive({
			action: "ownership-transfer",
			state: "expired",
			from: owner,
			to: bob,
		});
		await flushPromises();
		await nextTick();
		expect(toastStore.notifications).toHaveLength(2);
	});

	it("ignores ownership messages between other users", async () => {
		const owner = user("owner", "Owner", Role.Owner);
		const bob = user("bob", "Bob", Role.RegisteredUser);
		const carol = user("carol", "Carol", Role.RegisteredUser);
		const { usersStore, connection, toastStore } = mountComponent(OwnershipTransferDialog);
		setUsers(usersStore, [owner, bob, carol], bob);
		await nextTick();

		connection.mockReceive({
			action: "ownership-transfer",
			state: "offered",
			from: owner,
			to: carol,
			expiresAt: Date.now() + 60_000,
		});
		connection.mockReceive({
			action: "ownership-transfer",
			state: "accepted",
			from: owner,
			to: carol,
		});
		await flushPromises();
		await nextTick();
		expect(element('[data-cy="ownership-transfer-offer"]')).toBeNull();
		expect(element('[data-cy="ownership-transfer-waiting"]')).toBeNull();
		expect(toastStore.notifications).toHaveLength(0);
	});
});
