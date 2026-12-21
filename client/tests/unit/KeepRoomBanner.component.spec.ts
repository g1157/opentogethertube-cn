import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import { PlayerStatus, Role } from "ott-common/models/types";
import KeepRoomBanner from "@/components/KeepRoomBanner.vue";
import { mountComponent } from "./component-test-utils";
import type { useRoomStore } from "@/store";
import { promoteRoom } from "@/util/roomcreator";

vi.mock("@/util/roomcreator", () => ({
	promoteRoom: vi.fn(),
}));

const promoteRoomMock = vi.mocked(promoteRoom);

function seedRoom(
	roomStore: ReturnType<typeof useRoomStore>,
	options: { isTemporary?: boolean; hasOwner?: boolean; queue?: number } = {},
) {
	const { isTemporary = true, hasOwner = false, queue = 1 } = options;
	roomStore.name = "keep-me";
	roomStore.title = "周五夜间影院";
	roomStore.isTemporary = isTemporary;
	roomStore.hasOwner = hasOwner;
	roomStore.queue = Array.from({ length: queue }, (_, i) => ({
		service: "direct" as const,
		id: `episode-${i}.mp4`,
		title: `Episode ${i}`,
	}));
}

describe("keep room banner", () => {
	beforeEach(() => {
		promoteRoomMock.mockReset();
		localStorage.clear();
	});

	it("offers to keep a temporary room that has something in the queue", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore);
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(true);
	});

	it("stays out of the way once the room is permanent", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { isTemporary: false });
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(false);
	});

	it("stays out of the way while the queue is still empty", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { queue: 0 });
		roomStore.currentSource = null;
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(false);
	});

	it("offers to keep a temporary room while a single movie is playing with an empty queue", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { queue: 0 });
		roomStore.currentSource = {
			service: "direct",
			id: "https://media.test/movie.mp4",
			title: "Solo Movie",
		};
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(true);
	});

	it("offers to keep a temporary room after a single movie finishes", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner, {
			props: { hasWatchedMedia: true },
		});
		seedRoom(roomStore, { queue: 0 });
		roomStore.currentSource = null;
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(true);
	});

	it("hides from a guest in someone else's room", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { hasOwner: true });
		usersStore.you.id = "guest";
		usersStore.initUsers([
			{
				id: "guest",
				name: "Guest",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.ready,
			},
		]);
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(false);
	});

	it("asks a guest to log in instead of calling the API", async () => {
		const { wrapper, miscStore, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore);
		await nextTick();

		await wrapper.find('[data-cy="keep-room-action"]').trigger("click");
		await flushPromises();

		expect(miscStore.showLoginForm).toBe(true);
		expect(promoteRoomMock).not.toHaveBeenCalled();
	});

	it("keeps the room and remembers it locally for the owner", async () => {
		promoteRoomMock.mockResolvedValue(undefined);
		const { wrapper, appStore, miscStore, roomStore, usersStore } =
			mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { hasOwner: true });
		appStore.user = { username: "owner", loggedIn: true, discordLinked: false };
		usersStore.you.id = "owner";
		usersStore.initUsers([
			{
				id: "owner",
				name: "Owner",
				role: Role.Owner,
				isLoggedIn: true,
				status: PlayerStatus.ready,
			},
		]);
		await nextTick();

		await wrapper.find('[data-cy="keep-room-action"]').trigger("click");
		await flushPromises();

		expect(promoteRoomMock).toHaveBeenCalledWith("keep-me");
		expect(miscStore.showLoginForm).toBe(false);
		const stored = JSON.parse(localStorage.getItem("ott:recent-rooms") ?? "[]");
		expect(stored[0]).toMatchObject({ name: "keep-me", permanent: true });
	});

	it("keeps the room after login when the login payload omits loggedIn", async () => {
		promoteRoomMock.mockResolvedValue(undefined);
		const { wrapper, appStore, miscStore, roomStore, usersStore } =
			mountComponent(KeepRoomBanner);
		seedRoom(roomStore, { hasOwner: true });
		appStore.login({ username: "owner", discordLinked: false });
		expect(appStore.user?.loggedIn).toBeUndefined();
		usersStore.you.id = "owner";
		usersStore.initUsers([
			{
				id: "owner",
				name: "Owner",
				role: Role.Owner,
				isLoggedIn: true,
				status: PlayerStatus.ready,
			},
		]);
		await nextTick();

		await wrapper.find('[data-cy="keep-room-action"]').trigger("click");
		await flushPromises();

		expect(promoteRoomMock).toHaveBeenCalledWith("keep-me");
		expect(miscStore.showLoginForm).toBe(false);
	});

	it("can be dismissed for this session", async () => {
		const { wrapper, roomStore } = mountComponent(KeepRoomBanner);
		seedRoom(roomStore);
		await nextTick();

		await wrapper.find('[data-cy="keep-room-dismiss"]').trigger("click");
		await nextTick();

		expect(wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(false);
	});
});
