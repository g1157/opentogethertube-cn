import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { PlayerStatus, Role } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import VideoProgressSlider from "@/components/controls/VideoProgressSlider.vue";
import { mountComponent } from "./component-test-utils";

const LEFT_PX_RE = /left:\s*([\d.]+)px/;

function mountSlider() {
	const utils = mountComponent(VideoProgressSlider);
	utils.usersStore.setYou({ action: "you", info: { id: "guest" } });
	utils.usersStore.initUsers([
		{
			id: "guest",
			name: "Guest",
			isLoggedIn: false,
			role: Role.UnregisteredUser,
			status: PlayerStatus.ready,
		},
	]);
	utils.roomStore.grants.setRoleGrants(Role.UnregisteredUser, ["playback.seek"]);
	return utils;
}

describe("video progress slider length and pointer interactions", () => {
	it("stays disabled when neither the server nor the player knows the length", async () => {
		const { wrapper, roomStore } = mountSlider();
		roomStore.applySync({ currentSource: { service: "direct", id: "test.mp4" } });
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		expect(slider.attributes("aria-disabled")).toBe("true");
		expect(slider.classes()).toContain("is-disabled");
	});

	it("uses the locally measured duration as its range once known", async () => {
		const { wrapper, appStore, roomStore } = mountSlider();
		roomStore.applySync({ currentSource: { service: "direct", id: "test.mp4" } });
		appStore.setPlaybackDuration(125.44);
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		expect(slider.attributes("aria-disabled")).toBe("false");
		expect(slider.attributes("aria-valuemax")).toBe("125.4");
	});

	it("keeps the server length ahead of the local duration", async () => {
		const { wrapper, appStore, roomStore } = mountSlider();
		roomStore.applySync({
			currentSource: { service: "direct", id: "test.mp4", length: 305 },
		});
		appStore.setPlaybackDuration(120);
		await nextTick();
		expect(wrapper.get("#videoSlider").attributes("aria-valuemax")).toBe("305");
	});

	it("stays disabled with a positive max and does not throw when clicked in an empty room", async () => {
		const { wrapper, appStore, roomStore } = mountSlider();
		roomStore.applySync({ currentSource: null });
		appStore.setPlaybackDuration(null);
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		expect(slider.attributes("aria-disabled")).toBe("true");
		expect(Number(slider.attributes("aria-valuemax"))).toBeGreaterThan(0);
		await expect(
			slider.trigger("pointerdown", { button: 0, clientX: 50 }),
		).resolves.toBeUndefined();
		await expect(
			slider.trigger("pointerup", { button: 0, clientX: 50 }),
		).resolves.toBeUndefined();
	});

	it("uses the configured keyboard step and clamps all seeks without triggering room shortcuts", async () => {
		const { wrapper, roomStore, settingsStore, connection } = mountSlider();
		roomStore.applySync({
			currentSource: { service: "direct", id: "a.mp4", length: 200 },
		});
		settingsStore.update({ seekSeconds: 30 });
		await wrapper.setProps({ currentPosition: 10 });
		const slider = wrapper.get("#videoSlider");
		const shortcut = vi.fn();
		slider.element.parentElement?.addEventListener("keydown", shortcut);
		for (const [key, value] of [
			["ArrowRight", 40],
			["ArrowLeft", 0],
			["PageUp", 30],
			["PageDown", 0],
			["Home", 0],
			["End", 200],
		] as const) {
			await slider.trigger("keydown", { key });
			expect(connection.sent.at(-1)).toMatchObject({ request: { value } });
		}
		expect(shortcut).not.toHaveBeenCalled();
		await slider.trigger("keydown", { key: "ArrowRight", ctrlKey: true });
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await nextTick();
		await slider.trigger("keydown", { key: "End" });
		expect(connection.sent).toHaveLength(6);
	});

	async function startDrag(clientX = 100) {
		const { wrapper, appStore, roomStore, settingsStore, usersStore, connection } =
			mountSlider();
		const source: QueueItem = { service: "direct", id: "a.mp4", length: 200 };
		roomStore.applySync({ currentSource: source });
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		vi.spyOn(slider.element, "getBoundingClientRect").mockReturnValue(
			new DOMRect(0, 0, 200, 20),
		);
		const pointer = { button: 0, clientX, pointerId: 1 };
		await slider.trigger("pointerdown", pointer);
		expect(slider.classes()).toContain("is-dragging");
		return {
			appStore,
			roomStore,
			settingsStore,
			usersStore,
			source,
			slider,
			connection,
			async releaseCancelledDrag() {
				await nextTick();
				expect(slider.classes()).not.toContain("is-dragging");
				expect(wrapper.get("#seek-preview").classes()).toContain("hide");
				await slider.trigger("pointerup", { ...pointer, clientX: 150 });
				return connection.sent;
			},
		};
	}

	it.each([{ id: "b.mp4", length: 480 }, { service: "hls" as const }])(
		"cancels a drag on media change %o",
		async change => {
			const { roomStore, source, releaseCancelledDrag } = await startDrag();
			roomStore.applySync({ currentSource: { ...source, ...change } });
			expect(await releaseCancelledDrag()).toHaveLength(0);
		},
	);

	it("cancels a drag even when permission is restored before release", async () => {
		const { roomStore, slider, releaseCancelledDrag } = await startDrag();
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await nextTick();
		expect(slider.attributes("aria-disabled")).toBe("true");
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, ["playback.seek"]);
		expect(await releaseCancelledDrag()).toHaveLength(0);
	});

	it("cancels a drag on lost capture", async () => {
		const { slider, releaseCancelledDrag } = await startDrag();
		await slider.trigger("lostpointercapture", { pointerId: 1 });
		expect(await releaseCancelledDrag()).toHaveLength(0);
	});

	it("ignores another pointer and keeps the drag through metadata updates", async () => {
		const { roomStore, source, slider, connection } = await startDrag(50);
		roomStore.applySync({ currentSource: { ...source, title: "Updated" } });
		for (const event of ["pointerdown", "pointermove", "pointercancel", "pointerup"]) {
			await slider.trigger(event, { button: 0, clientX: 150, pointerId: 2 });
		}
		expect(slider.attributes("aria-valuenow")).toBe("50");
		await slider.trigger("pointerup", { clientX: 80, pointerId: 1 });
		expect(connection.sent).toHaveLength(1);
		expect(connection.sent[0]).toMatchObject({ request: { value: 80 } });
	});

	it("uses the vertical screen axis for the rotated track and recenters hidden previews", async () => {
		const { wrapper, roomStore, connection } = mountSlider();
		roomStore.applySync({
			currentSource: { service: "direct", id: "film.mp4", length: 58 },
		});
		await nextTick();
		const track = wrapper.get("#videoSlider");
		track.element.parentElement!.classList.add("player-rotated");
		vi.spyOn(track.element, "getBoundingClientRect").mockReturnValue(
			new DOMRect(48, 8, 28, 828),
		);
		const point = { clientX: 62, button: 0, pointerId: 1 };
		await track.trigger("pointerenter", { ...point, clientY: 215 });
		expect(wrapper.get("#seek-preview").text()).toBe("00:14");
		await track.trigger("pointerdown", { ...point, clientY: 215 });
		await track.trigger("pointermove", { ...point, clientY: 629 });
		expect(wrapper.get("#seek-preview").text()).toBe("00:43");
		expect(track.attributes("aria-valuenow")).toBe("43.5");
		await track.trigger("pointerup", { ...point, clientY: 629 });
		expect(connection.sent).toHaveLength(1);
		expect(connection.sent[0]).toMatchObject({ request: { value: 43.5 } });
		await track.trigger("pointerleave", point);
		expect(wrapper.get("#seek-preview").attributes("style")).toContain("left: 50%");
	});

	it("seeks on pointer drag release and clamps the hover preview pill inside the track", async () => {
		const { wrapper, roomStore, connection } = mountSlider();
		roomStore.applySync({
			currentSource: { service: "direct", id: "test.mp4", length: 200 },
		});
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		vi.spyOn(slider.element, "getBoundingClientRect").mockReturnValue({
			left: 100,
			top: 50,
			right: 300,
			bottom: 70,
			width: 200,
			height: 20,
			x: 100,
			y: 50,
			toJSON: () => ({}),
		});

		await slider.trigger("pointerenter", { clientX: 102, pointerId: 1 });
		const previewStyle = wrapper.get("#seek-preview").attributes("style") ?? "";
		// Even near the left edge (2px into track), the preview pill stays clamped >= 32px.
		const leftMatch = LEFT_PX_RE.exec(previewStyle);
		expect(leftMatch).not.toBeNull();
		expect(Number(leftMatch?.[1])).toBeGreaterThanOrEqual(30);

		await slider.trigger("pointerdown", { button: 0, clientX: 200, pointerId: 1 });
		expect(connection.sent).toEqual([]);
		await slider.trigger("pointerup", { button: 0, clientX: 250, pointerId: 1 });
		expect(connection.sent).toHaveLength(1);
		expect(connection.sent[0]).toMatchObject({
			action: "req",
			request: { value: 150 },
		});
	});

	it("renders buffer segments from snapshots and falls back to percent when spans are empty", async () => {
		const { wrapper, appStore, roomStore } = mountSlider();
		roomStore.applySync({
			currentSource: { service: "hls", id: "stream.m3u8", length: 200 },
		});
		appStore.setPlaybackBufferSpans({
			length: 0,
			start: () => 0,
			end: () => 0,
		});
		appStore.setPlaybackBuffer(0.4);
		await nextTick();
		expect(wrapper.findAll(".scrubber-buffer")).toHaveLength(1);
		expect(wrapper.get(".scrubber-buffer").attributes("style")).toContain("width: 40%");

		appStore.setPlaybackBufferSpans({
			length: 2,
			start: (i: number) => (i === 0 ? 0 : 100),
			end: (i: number) => (i === 0 ? 50 : 150),
		});
		await nextTick();
		const segs = wrapper.findAll(".scrubber-buffer");
		expect(segs).toHaveLength(2);
		expect(segs[0].attributes("style")).toContain("width: 25%");
		expect(segs[1].attributes("style")).toContain("left: 50%");
	});
});
