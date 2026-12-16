import { describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { BufferGateMode, PlayerStatus, Role } from "ott-common/models/types";
import BufferGateNotice from "@/components/BufferGateNotice.vue";
import { mountComponent } from "./component-test-utils";

describe("buffer gate notice", () => {
	it("shows eligible buffering names only while the enabled room is paused", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(BufferGateNotice);
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, ["playback.play-pause"]);
		roomStore.applySync({
			bufferGateMode: BufferGateMode.Pause,
			isPlaying: false,
			currentSource: { service: "direct", id: "test.mp4" },
		});
		usersStore.initUsers([
			{
				id: "alice",
				name: "Alice",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.ready,
			},
			{
				id: "bob",
				name: "Bob",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.buffering,
			},
			{
				id: "carol",
				name: "Carol",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.error,
			},
		]);
		await nextTick();
		expect(wrapper.text()).toContain("Bob");
		expect(wrapper.text()).not.toContain("Carol");
		roomStore.applySync({ isPlaying: true });
		await nextTick();
		expect(wrapper.find('[data-cy="buffer-gate-notice"]').exists()).toBe(false);
		roomStore.applySync({ isPlaying: false, bufferGateMode: BufferGateMode.Off });
		await nextTick();
		expect(wrapper.find('[data-cy="buffer-gate-notice"]').exists()).toBe(false);
	});

	it("shows a paused solo room's buffering notice even when the setting is off", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(BufferGateNotice);
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, ["playback.play-pause"]);
		roomStore.applySync({
			bufferGateMode: BufferGateMode.Off,
			isPlaying: false,
			currentSource: { service: "direct", id: "test.mp4" },
		});
		usersStore.initUsers([
			{
				id: "alice",
				name: "Alice",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.buffering,
			},
		]);
		await nextTick();
		expect(wrapper.find('[data-cy="buffer-gate-notice"]').exists()).toBe(true);
		expect(wrapper.text()).toContain("Alice");
	});

	it("keeps a shared room's notice gated by the setting", async () => {
		const { wrapper, roomStore, usersStore } = mountComponent(BufferGateNotice);
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, ["playback.play-pause"]);
		roomStore.applySync({
			bufferGateMode: BufferGateMode.Off,
			isPlaying: false,
			currentSource: { service: "direct", id: "test.mp4" },
		});
		usersStore.initUsers([
			{
				id: "alice",
				name: "Alice",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.ready,
			},
			{
				id: "bob",
				name: "Bob",
				role: Role.UnregisteredUser,
				isLoggedIn: false,
				status: PlayerStatus.buffering,
			},
		]);
		await nextTick();
		expect(wrapper.find('[data-cy="buffer-gate-notice"]').exists()).toBe(false);
	});
});
