import { flushPromises } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RoomCommandPalette from "@/components/RoomCommandPalette.vue";
import RoomSidebar from "@/components/RoomSidebar.vue";
import VideoQueue from "@/components/VideoQueue.vue";
import UserProfile from "@/views/UserProfile.vue";
import { mountComponent } from "./component-test-utils";

const { API, exportQueueSpy } = vi.hoisted(() => ({
	API: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
	exportQueueSpy: vi.fn(() => "exported"),
}));

vi.mock("@/common-http", () => ({ API }));
vi.mock("ott-common/queueexport", async importOriginal => {
	const actual = await importOriginal<typeof import("ott-common/queueexport")>();
	return { ...actual, exportQueue: exportQueueSpy };
});

describe("Track 4 UI polish & accessibility", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("ignores Enter with keyCode 229 (IME composition) in RoomCommandPalette", async () => {
		const { wrapper } = mountComponent(RoomCommandPalette, {
			props: { modelValue: true },
			global: {
				stubs: {
					UiDialog: {
						props: ["modelValue"],
						template: '<div v-if="modelValue"><slot /></div>',
					},
				},
			},
		});
		await flushPromises();

		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229 }));
		await flushPromises();
		expect(wrapper.emitted("update:modelValue")).toBeUndefined();

		window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
		await flushPromises();
		expect(wrapper.emitted("update:modelValue")).toEqual([[false]]);
		wrapper.unmount();
	});

	it("wires ARIA tablist/tabpanel attributes, roving tabindex, and keyboard switching in RoomSidebar", async () => {
		const { wrapper } = mountComponent(RoomSidebar, {
			props: {
				sidebarTab: "chat",
				showNotesTab: true,
				notesCount: 2,
				users: [],
				isResizing: false,
				activeWidth: 340,
				minWidth: 260,
				maxWidth: 520,
			},
			global: {
				stubs: {
					UserList: true,
					RoomNotes: true,
				},
			},
		});

		const chatTab = wrapper.get('[data-cy="sidebar-tab-chat"]');
		const membersTab = wrapper.get('[data-cy="sidebar-tab-members"]');
		const notesTab = wrapper.get('[data-cy="sidebar-tab-notes"]');

		expect(chatTab.attributes("tabindex")).toBe("0");
		expect(membersTab.attributes("tabindex")).toBe("-1");
		expect(notesTab.attributes("tabindex")).toBe("-1");

		const panelId = chatTab.attributes("aria-controls")!;
		expect(wrapper.get(`[id="${panelId}"]`).attributes("role")).toBe("tabpanel");
		expect(wrapper.get(`[id="${panelId}"]`).attributes("aria-labelledby")).toBe(
			chatTab.attributes("id"),
		);

		const tablist = wrapper.get('[role="tablist"]');
		await tablist.trigger("keydown", { key: "ArrowRight" });
		await tablist.trigger("keydown", { key: "End" });
		await tablist.trigger("keydown", { key: "ArrowLeft" });
		await tablist.trigger("keydown", { key: "Home" });

		expect(wrapper.emitted("update:sidebarTab")).toEqual([
			["members"],
			["notes"],
			["notes"],
			["chat"],
		]);
	});

	it("renders an inline Unblock button on blocked UserProfile and reloads profile after unblocking", async () => {
		API.get.mockRejectedValueOnce({ response: { status: 404 } }).mockResolvedValueOnce({
			data: {
				success: true,
				username: "blocked-friend",
				avatarUrl: null,
				bio: "Back again",
				memberSince: Date.now(),
				profileHidden: false,
				ownedRooms: [],
			},
		});
		API.delete.mockResolvedValueOnce({ data: { success: true } });

		const { wrapper, router, blocksStore } = mountComponent(UserProfile);
		blocksStore.add("blocked-friend");
		await router.push("/u/blocked-friend");
		await router.isReady();
		await flushPromises();

		expect(wrapper.find('[data-cy="profile-blocked"]').exists()).toBe(true);
		await wrapper.get('[data-cy="profile-unblock"]').trigger("click");
		await flushPromises();

		expect(API.delete).toHaveBeenCalledWith("/user/blocks/blocked-friend");
		expect(blocksStore.isBlocked("blocked-friend")).toBe(false);
		expect(wrapper.find('[data-cy="profile-card"]').exists()).toBe(true);
		expect(wrapper.text()).toContain("Back again");
	});

	it("skips computing exportedQueue while the export dialog is closed", async () => {
		const { wrapper, roomStore } = mountComponent(VideoQueue);
		roomStore.queue = [
			{ service: "youtube", id: "abc", title: "Clip", description: "", length: 60 },
		];
		await flushPromises();
		expect(exportQueueSpy).not.toHaveBeenCalled();

		const exportBtn = wrapper.findAll("button").find(btn => btn.text().includes("导出"));
		expect(exportBtn).toBeDefined();
		await exportBtn!.trigger("click");
		await flushPromises();
		expect(exportQueueSpy).toHaveBeenCalledTimes(1);
	});
});
