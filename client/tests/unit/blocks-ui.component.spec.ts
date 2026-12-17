import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { ServerMessageChat, RoomNote } from "ott-common/models/messages";
import { PlayerStatus, Role } from "ott-common/models/types";
import AccountBlockedUsersCard from "@/components/AccountBlockedUsersCard.vue";
import Chat from "@/components/Chat.vue";
import RoomNotes from "@/components/RoomNotes.vue";
import UserModerationActions from "@/components/UserModerationActions.vue";
import { flush, mountComponent } from "./component-test-utils";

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

function chatMessage(name: string, isLoggedIn: boolean, text: string): ServerMessageChat {
	return {
		action: "chat",
		from: {
			id: `client-${name}`,
			name,
			isLoggedIn,
			status: PlayerStatus.ready,
			role: isLoggedIn ? Role.RegisteredUser : Role.UnregisteredUser,
		},
		text,
	};
}

function note(id: number, authorName: string, text: string, authorIsLoggedIn: boolean): RoomNote {
	return {
		id,
		authorName,
		authorIsLoggedIn,
		text,
		createdAt: "2026-12-17T12:00:00.000Z",
	};
}

describe("blocked users UI integration", () => {
	beforeEach(() => {
		vi.resetAllMocks();
		API.post.mockResolvedValue({ data: { success: true } });
		API.delete.mockResolvedValue({ data: { success: true } });
		API.get.mockResolvedValue({ data: { success: true, data: [] } });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("loads blocked usernames once and keeps the store in sync", async () => {
		API.get.mockResolvedValue({ data: { success: true, data: ["Alice"] } });
		const { blocksStore, appStore } = mountComponent(UserModerationActions, {
			props: { username: "Alice" },
		});
		appStore.login({ username: "viewer", discordLinked: false });

		await blocksStore.loadBlocks();
		await blocksStore.loadBlocks();
		expect(API.get).toHaveBeenCalledTimes(1);
		expect(API.get).toHaveBeenCalledWith("/user/blocks");
		expect(blocksStore.isBlocked("alice")).toBe(true);

		await blocksStore.unblockUser("Alice");
		expect(API.delete).toHaveBeenCalledWith("/user/blocks/Alice");
		expect(blocksStore.isBlocked("Alice")).toBe(false);

		await blocksStore.blockUser("Alice");
		expect(API.post).toHaveBeenCalledWith("/user/blocks/Alice");
		expect(blocksStore.isBlocked("Alice")).toBe(true);

		appStore.logout();
		await blocksStore.loadBlocks();
		expect(blocksStore.isBlocked("Alice")).toBe(false);
	});

	it("filters blocked logged-in chat while preserving guests with the same nickname", async () => {
		const { wrapper, connection, blocksStore } = mountComponent(Chat);
		blocksStore.add("BlockedUser");
		connection.mockReceive(chatMessage("BlockedUser", true, "hidden message"));
		connection.mockReceive(chatMessage("BlockedUser", false, "guest message"));
		await nextTick();

		expect(wrapper.findAll(".message")).toHaveLength(1);
		expect(wrapper.text()).toContain("guest message");
		expect(wrapper.text()).not.toContain("hidden message");
	});

	it("filters blocked logged-in notes while preserving guests with the same nickname", async () => {
		const { wrapper, notesStore, blocksStore } = mountComponent(RoomNotes);
		blocksStore.add("Alice");
		notesStore.setNotes({
			action: "notes",
			notes: [note(1, "Alice", "blocked note", true), note(2, "Alice", "guest note", false)],
			maxNotes: 200,
			maxLength: 1000,
		});
		await nextTick();

		expect(wrapper.find('[data-cy="note-1"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="note-2"]').exists()).toBe(true);
	});

	it("initializes moderation state from the store, syncs toggles, and emits report", async () => {
		const { wrapper, appStore, blocksStore } = mountComponent(UserModerationActions, {
			props: { username: "Alice" },
		});
		appStore.login({ username: "viewer", discordLinked: false });
		blocksStore.add("Alice");
		await nextTick();
		expect(wrapper.get('[data-cy="moderation-block"]').text()).toBe("取消屏蔽");

		await wrapper.get('[data-cy="moderation-block"]').trigger("click");
		await flush();
		expect(API.delete).toHaveBeenCalledWith("/user/blocks/Alice");
		expect(blocksStore.isBlocked("Alice")).toBe(false);
		await nextTick();
		expect(wrapper.get('[data-cy="moderation-block"]').text()).toBe("屏蔽");

		await wrapper.get('[data-cy="moderation-block"]').trigger("click");
		await flush();
		expect(API.post).toHaveBeenCalledWith("/user/blocks/Alice");
		expect(blocksStore.isBlocked("Alice")).toBe(true);

		await wrapper.get('[data-cy="moderation-report"]').trigger("click");
		expect(wrapper.emitted("report")).toHaveLength(1);
	});

	it("does not render moderation actions for an empty username", async () => {
		const { wrapper, appStore } = mountComponent(UserModerationActions, {
			props: { username: "" },
		});
		appStore.login({ username: "viewer", discordLinked: false });
		await nextTick();
		expect(wrapper.find(".user-moderation").exists()).toBe(false);
	});

	it("lists blocked users in the account card and unblocks them", async () => {
		API.get.mockResolvedValue({ data: { success: true, data: ["Alice", "Bob"] } });
		const { wrapper, appStore, blocksStore } = mountComponent(AccountBlockedUsersCard);
		appStore.login({ username: "viewer", discordLinked: false });
		await blocksStore.loadBlocks();
		await flush();
		expect(wrapper.findAll('[data-cy="blocked-user-row"]')).toHaveLength(2);

		await wrapper.get('[data-cy="blocked-user-unblock"]').trigger("click");
		await flush();
		expect(API.delete).toHaveBeenCalledWith("/user/blocks/Alice");
		expect(blocksStore.isBlocked("Alice")).toBe(false);
		expect(wrapper.findAll('[data-cy="blocked-user-row"]')).toHaveLength(1);
	});
});
