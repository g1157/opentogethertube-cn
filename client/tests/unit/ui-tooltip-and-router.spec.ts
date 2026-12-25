import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, ref } from "vue";
import UiTooltip from "@/components/ui/UiTooltip.vue";
import { isChunkLoadError, tryRecoverChunkError } from "@/router";

describe("UiTooltip activator=parent portal", () => {
	afterEach(() => {
		document.body.innerHTML = "";
	});

	it("teleports to document.body without throwing when hovered, focused, and clicked", async () => {
		const Host = defineComponent({
			components: { UiTooltip },
			setup() {
				const open = ref(false);
				return { open };
			},
			template: `
				<button type="button" data-test="trigger" @click="open = !open">
					Trigger
					<UiTooltip activator="parent" location="bottom" :disabled="open">
						Theme
					</UiTooltip>
				</button>
			`,
		});

		const wrapper = mount(Host, { attachTo: document.body });
		const button = wrapper.get('[data-test="trigger"]');

		await button.trigger("mouseenter");
		let tooltip = document.body.querySelector('[role="tooltip"]');
		expect(tooltip).not.toBeNull();
		expect(tooltip?.textContent?.trim()).toBe("Theme");

		// Simulate click lifecycle: pointerdown -> focusin -> click (which sets disabled=true)
		await button.trigger("pointerdown");
		expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

		await button.trigger("focusin");
		tooltip = document.body.querySelector('[role="tooltip"]');
		expect(tooltip).not.toBeNull();

		await button.trigger("click");
		expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

		wrapper.unmount();
	});

	it("supports controlled v-model dismissal on parent tooltips", async () => {
		const Host = defineComponent({
			components: { UiTooltip },
			setup() {
				const shown = ref(false);
				return { shown };
			},
			template: `
				<button type="button" data-test="btn">
					Layout
					<UiTooltip activator="parent" location="top" v-model="shown">
						Theater
					</UiTooltip>
				</button>
			`,
		});

		const wrapper = mount(Host, { attachTo: document.body });
		const button = wrapper.get('[data-test="btn"]');

		await button.trigger("mouseenter");
		expect(wrapper.vm.shown).toBe(true);
		expect(document.body.querySelector('[role="tooltip"]')).not.toBeNull();

		wrapper.vm.shown = false;
		await wrapper.vm.$nextTick();
		expect(document.body.querySelector('[role="tooltip"]')).toBeNull();

		wrapper.unmount();
	});
});

describe("router chunk error recovery", () => {
	beforeEach(() => {
		window.sessionStorage.clear();
	});

	it("detects dynamic import and CSS preload chunk errors", () => {
		expect(
			isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: /a.js")),
		).toBe(true);
		expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
		expect(isChunkLoadError(new Error("Unable to preload CSS for /assets/Room.css"))).toBe(
			true,
		);
		expect(isChunkLoadError(new Error("Network timeout"))).toBe(false);
		expect(isChunkLoadError(null)).toBe(false);
	});

	it("navigates once per target within the cooldown window to avoid reload loops", () => {
		const navigate = vi.fn();
		expect(tryRecoverChunkError("/room/blue", navigate)).toBe(true);
		expect(navigate).toHaveBeenCalledTimes(1);
		expect(navigate).toHaveBeenCalledWith("/room/blue");

		// Second immediate failure for the same destination must not loop.
		expect(tryRecoverChunkError("/room/blue", navigate)).toBe(false);
		expect(navigate).toHaveBeenCalledTimes(1);

		// A different destination is still allowed once.
		expect(tryRecoverChunkError("/room/other", navigate)).toBe(true);
		expect(navigate).toHaveBeenCalledTimes(2);
	});
});
