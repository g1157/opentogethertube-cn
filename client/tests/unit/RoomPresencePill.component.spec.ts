import { describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { PlayerStatus, Role, type RoomUserInfo } from "ott-common/models/types";
import RoomPresencePill from "@/components/RoomPresencePill.vue";
import { flush, mountComponent } from "./component-test-utils";

function viewer(id: string, name: string, status = PlayerStatus.ready): RoomUserInfo {
	return {
		id,
		name,
		isLoggedIn: false,
		status,
		role: Role.UnregisteredUser,
	};
}

describe("room presence pill", () => {
	it("stays hidden until someone is present", () => {
		const { wrapper } = mountComponent(RoomPresencePill);
		expect(wrapper.find('[data-cy="room-presence-pill"]').exists()).toBe(false);
	});

	it("summarises synced viewers when a source is playing", () => {
		const { wrapper, usersStore, roomStore } = mountComponent(RoomPresencePill);
		roomStore.currentSource = { id: "src-1" } as never;
		usersStore.initUsers([
			viewer("a", "Alice"),
			viewer("b", "Bob"),
			viewer("c", "Carol"),
			viewer("d", "Dave"),
			viewer("e", "Eve"),
		]);
		usersStore.you.id = "a";
		return nextTick().then(() => {
			expect(wrapper.find('[data-cy="room-presence-pill"]').exists()).toBe(true);
			expect(wrapper.text()).toContain("5 人同步中");
			expect(wrapper.findAll(".presence-avatar")).toHaveLength(4);
			expect(wrapper.find(".presence-overflow").text()).toBe("+1");
			expect(wrapper.find('[data-cy="room-presence-pill"]').classes()).toContain("tone-ok");
		});
	});

	it("prioritises errors over buffering in the summary tone", async () => {
		const { wrapper, usersStore, roomStore } = mountComponent(RoomPresencePill);
		roomStore.currentSource = { id: "src-1" } as never;
		usersStore.initUsers([
			viewer("a", "Alice", PlayerStatus.ready),
			viewer("b", "Bob", PlayerStatus.buffering),
		]);
		await nextTick();
		expect(wrapper.text()).toContain("1 人缓冲中");
		expect(wrapper.find('[data-cy="room-presence-pill"]').classes()).toContain(
			"tone-buffering",
		);

		usersStore.updateUser({ id: "b", status: PlayerStatus.error });
		await nextTick();
		expect(wrapper.text()).toContain("1 人播放异常");
		expect(wrapper.find('[data-cy="room-presence-pill"]').classes()).toContain("tone-error");
	});

	it("shows an online count before playback starts", async () => {
		const { wrapper, usersStore } = mountComponent(RoomPresencePill);
		usersStore.initUsers([viewer("a", "Alice"), viewer("b", "Bob", PlayerStatus.none)]);
		await nextTick();
		expect(wrapper.text()).toContain("2 人在房");
		expect(wrapper.find('[data-cy="room-presence-pill"]').classes()).toContain("tone-idle");
	});

	it("hides pill when idle with an open sidebar and shows it while playing", async () => {
		const { wrapper, usersStore, roomStore } = mountComponent(RoomPresencePill, {
			props: {
				sidebarOpen: true,
			},
		});
		usersStore.initUsers([viewer("a", "Alice", PlayerStatus.none)]);
		await nextTick();
		expect(wrapper.find('[data-cy="room-presence-pill"]').exists()).toBe(false);

		roomStore.currentSource = { id: "src-1" } as never;
		await nextTick();
		expect(wrapper.find('[data-cy="room-presence-pill"]').exists()).toBe(true);
	});

	it("closes the popover with the close button and emits open-members from the footer", async () => {
		const { wrapper, usersStore } = mountComponent(RoomPresencePill);
		usersStore.initUsers([viewer("a", "Alice", PlayerStatus.none)]);
		await nextTick();

		await wrapper.get('[data-cy="room-presence-pill"]').trigger("click");
		await flush();
		await nextTick();

		const closeBtn = document.body.querySelector<HTMLButtonElement>(
			'[data-cy="presence-popover-close"]',
		);
		expect(closeBtn).not.toBeNull();
		closeBtn!.click();
		await flush();
		await nextTick();
		expect(document.body.querySelector(".v-menu.v-overlay--active")).toBeNull();

		await wrapper.get('[data-cy="room-presence-pill"]').trigger("click");
		await flush();
		await nextTick();

		const membersBtn = document.body.querySelector<HTMLButtonElement>(
			'[data-cy="presence-open-members"]',
		);
		expect(membersBtn).not.toBeNull();
		membersBtn!.click();
		await flush();
		await nextTick();
		expect(wrapper.emitted("open-members")).toHaveLength(1);
		expect(document.body.querySelector(".v-menu.v-overlay--active")).toBeNull();
	});
});
