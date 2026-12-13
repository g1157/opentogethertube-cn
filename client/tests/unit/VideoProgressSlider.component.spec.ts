import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { Role } from "ott-common/models/types";
import VideoProgressSlider from "@/components/controls/VideoProgressSlider.vue";
import { mountComponent } from "./component-test-utils";

const LEFT_PX_RE = /left:\s*([\d.]+)px/;

function mountSlider() {
	const utils = mountComponent(VideoProgressSlider);
	utils.store.state.room.grants.setRoleGrants(Role.UnregisteredUser, ["playback.seek"]);
	return utils;
}

describe("video progress slider length and pointer interactions", () => {
	it("stays disabled when neither the server nor the player knows the length", async () => {
		const { wrapper, store } = mountSlider();
		store.commit("room/SYNC", { currentSource: { service: "direct", id: "test.mp4" } });
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		expect(slider.attributes("aria-disabled")).toBe("true");
		expect(slider.classes()).toContain("is-disabled");
	});

	it("uses the locally measured duration as its range once known", async () => {
		const { wrapper, store } = mountSlider();
		store.commit("room/SYNC", { currentSource: { service: "direct", id: "test.mp4" } });
		store.commit("PLAYBACK_DURATION", 125.44);
		await nextTick();
		const slider = wrapper.get("#videoSlider");
		expect(slider.attributes("aria-disabled")).toBe("false");
		expect(slider.attributes("aria-valuemax")).toBe("125.4");
	});

	it("keeps the server length ahead of the local duration", async () => {
		const { wrapper, store } = mountSlider();
		store.commit("room/SYNC", {
			currentSource: { service: "direct", id: "test.mp4", length: 305 },
		});
		store.commit("PLAYBACK_DURATION", 120);
		await nextTick();
		expect(wrapper.get("#videoSlider").attributes("aria-valuemax")).toBe("305");
	});

	it("stays disabled with a positive max and does not throw when clicked in an empty room", async () => {
		const { wrapper, store } = mountSlider();
		store.commit("room/SYNC", { currentSource: null });
		store.commit("PLAYBACK_DURATION", null);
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

	it("seeks on pointer drag release and clamps the hover preview pill inside the track", async () => {
		const { wrapper, store, connection } = mountSlider();
		store.commit("room/SYNC", {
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
});
