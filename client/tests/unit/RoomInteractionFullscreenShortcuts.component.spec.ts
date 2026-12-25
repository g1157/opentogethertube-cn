import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import Chat from "@/components/Chat.vue";
import VideoSettings from "@/components/controls/VideoSettings.vue";
import LayoutSwitcher from "@/components/controls/LayoutSwitcher.vue";
import { usePlaybackRate } from "@/components/composables";
import { RoomRequestType } from "ott-common/models/messages";
import { flush } from "./component-test-utils";
import { useRoomInteractionHarness } from "./room-interaction-helpers";

describe("room player fullscreen and shortcut interactions", () => {
	const h = useRoomInteractionHarness();

	it.each(["fallback", "native"])(
		"hides the cursor after clicking into %s fullscreen and wakes on mouse movement",
		async mode => {
			const container = h.page.wrapper.get(".video-subcontainer");
			const fullscreen = h.stubFullscreen(mode, container.element as HTMLElement);
			try {
				const controls = h.page.wrapper.get(".video-controls");
				await controls.trigger("pointerenter", { pointerType: "mouse" });
				await vi.advanceTimersByTimeAsync(4000);
				expect(controls.classes()).not.toContain("hide");
				const button = h.page.wrapper
					.findComponent(LayoutSwitcher)
					.findAll("button")
					.at(-1)!;
				await button.trigger("pointerdown", { pointerType: "mouse" });
				(button.element as HTMLButtonElement).focus();
				await button.trigger("pointerup", { pointerType: "mouse" });
				await button.trigger("click");
				expect(h.page.appStore.fullscreen).toBe(true);
				await vi.advanceTimersByTimeAsync(3000);
				expect(controls.classes()).toContain("hide");
				expect(container.classes()).toContain("player-fullscreen");
				expect(container.classes()).toContain("cursor-hidden");
				h.pointer("pointermove", 300, 150, "mouse");
				await nextTick();
				expect(container.classes()).not.toContain("cursor-hidden");
				expect(controls.classes()).not.toContain("hide");
			} finally {
				h.page.wrapper.unmount();
				fullscreen.restore();
			}
		},
	);

	it("keeps the portrait fallback rotation through Vue class changes and drops it on exit", async () => {
		vi.stubGlobal("screen", {});
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query === "(max-width: 800px)" || query === "(orientation: portrait)",
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		}));
		const container = h.page.wrapper.get(".video-subcontainer");
		const button = h.page.wrapper.findComponent(LayoutSwitcher).findAll("button").at(-1)!;
		await button.trigger("click");
		await nextTick();
		expect(container.classes()).toContain("player-rotated");
		await vi.advanceTimersByTimeAsync(3500);
		expect(container.classes()).toContain("cursor-hidden");
		expect(container.classes()).toContain("player-rotated");
		await button.trigger("click");
		await nextTick();
		expect(container.classes()).not.toContain("player-rotated");
	});

	it("keeps the fullscreen cursor and controls while paused or using a menu", async () => {
		h.key("KeyF");
		await nextTick();
		h.page.roomStore.applySync({ isPlaying: false });
		await nextTick();
		await vi.advanceTimersByTimeAsync(4000);
		expect(h.page.wrapper.get(".video-subcontainer").classes()).not.toContain("cursor-hidden");
		h.page.roomStore.applySync({ isPlaying: true });
		await nextTick();
		await h.page.wrapper.findComponent(VideoSettings).get("button").trigger("click");
		await vi.advanceTimersByTimeAsync(4000);
		expect(h.page.wrapper.get(".video-subcontainer").classes()).not.toContain("cursor-hidden");
		expect(h.page.wrapper.get(".video-controls").classes()).not.toContain("hide");
	});

	it("keeps reading chat visible and lets a picture tap close it without losing the draft", async () => {
		h.page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		await h.page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = h.page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).not.toBe(input.element);
		await input.setValue("稍后再发");
		await vi.advanceTimersByTimeAsync(4000);
		expect(h.page.wrapper.find(".chat.activated").exists()).toBe(true);
		expect(h.page.wrapper.get(".video-controls").classes()).not.toContain("hide");
		await h.tap();
		expect(h.page.wrapper.find(".chat.activated").exists()).toBe(false);
		expect(h.page.wrapper.get(".video-controls").classes()).toContain("hide");
		await h.tap();
		await h.page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(
			(h.page.wrapper.get('[data-cy="chat-input"] input').element as HTMLInputElement).value,
		).toBe("稍后再发");
		expect(h.page.connection.sent).toEqual([]);
	});

	it("commits one room seek only after releasing a swipe", async () => {
		// Pin the step so this asserts the gesture, not the shipped default.
		h.page.settingsStore.update({ seekSeconds: 30 });
		await nextTick();
		const position = h.page.wrapper.vm.truePosition;
		h.pointer("pointerdown");
		h.pointer("pointermove", 260);
		await nextTick();
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.wrapper.get(".player-gesture-hint").text()).toContain("松手跳转");
		h.pointer("pointerup", 260);
		await nextTick();
		expect(h.page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.SeekRequest, value: position + 30 } },
		]);
	});

	it("ends a held speed on losing window focus without also tapping the picture", async () => {
		h.pointer("pointerdown");
		await vi.advanceTimersByTimeAsync(500);
		const start = h.page.connection.sent[0] as any;
		expect(start.request.type).toBe(RoomRequestType.TemporaryPlaybackSpeedRequest);
		expect(start.request.action).toBe("start");
		window.dispatchEvent(new Event("blur"));
		h.pointer("pointerup");
		expect(h.page.connection.sent).toEqual([
			start,
			{ action: "req", request: { ...start.request, action: "stop" } },
		]);
	});

	it.each(["Enter", "NumpadEnter"])(
		"uses %s to focus chat first and sends only on the next press",
		async code => {
			h.page.settingsStore.update({ notesPanelOpen: false });
			await nextTick();
			const opening = h.key(code);
			await nextTick();
			const input = h.page.wrapper.get('[data-cy="chat-input"] input');
			expect(opening.defaultPrevented).toBe(true);
			expect(document.activeElement).toBe(input.element);
			expect(h.page.connection.sent).toEqual([]);
			await input.setValue("按回车发送");
			h.key(code, input.element);
			await nextTick();
			expect(h.page.connection.sent).toEqual([
				{
					action: "req",
					request: { type: RoomRequestType.ChatRequest, text: "按回车发送" },
				},
			]);
			expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
			expect(document.activeElement).not.toBe(input.element);
		},
	);

	it("keeps an escaped draft when reopening with Enter and ignores the held key", async () => {
		h.page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		h.key("Enter");
		await nextTick();
		const originalInput = h.page.wrapper.get('[data-cy="chat-input"] input');
		await originalInput.setValue("等下一次确认再发送");
		h.key("Escape", originalInput.element);
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		expect(h.page.connection.sent).toEqual([]);
		h.key("Enter");
		await nextTick();
		const input = h.page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).toBe(input.element);
		expect((input.element as HTMLInputElement).value).toBe("等下一次确认再发送");
		h.key("Enter", input.element, { repeat: true });
		await nextTick();
		expect(h.page.connection.sent).toEqual([]);
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		h.key("Enter", input.element);
		await nextTick();
		expect(h.page.connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.ChatRequest, text: "等下一次确认再发送" },
			},
		]);
		h.key("Enter", document.body, { repeat: true });
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
	});

	it("does not open chat for modified, composing or repeated Enter shortcuts", async () => {
		h.page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		for (const code of ["Enter", "NumpadEnter"]) {
			for (const options of [
				{ ctrlKey: true },
				{ altKey: true },
				{ metaKey: true },
				{ shiftKey: true },
				{ isComposing: true },
				{ keyCode: 229 },
				{ repeat: true },
			]) {
				expect(h.key(code, document.body, options).defaultPrevented).toBe(false);
			}
		}
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		expect(h.page.connection.sent).toEqual([]);
	});

	it("keeps Enter available to interactive elements and open dialogs", async () => {
		h.page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		const targets = document.createElement("div");
		targets.innerHTML =
			'<input><textarea></textarea><button>Action</button><a href="#">Link</a><div contenteditable="true"><span>Edit</span></div>';
		document.body.appendChild(targets);
		const dialog = document.createElement("dialog");
		dialog.setAttribute("open", "");
		try {
			for (const target of targets.querySelectorAll("input, textarea, button, a, span")) {
				for (const code of ["Enter", "NumpadEnter"]) {
					expect(h.key(code, target).defaultPrevented).toBe(false);
				}
			}
			document.body.appendChild(dialog);
			expect(h.key("Enter").defaultPrevented).toBe(false);
			expect(h.key("NumpadEnter").defaultPrevented).toBe(false);
			await nextTick();
			expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
			expect(h.page.connection.sent).toEqual([]);
		} finally {
			targets.remove();
			dialog.remove();
		}
	});

	it("keeps shortcuts working after source changes and does not steal typed characters", async () => {
		h.page.settingsStore.update({ notesPanelOpen: false });
		await nextTick();
		h.key("KeyT");
		await nextTick();
		const input = h.page.wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).toBe(input.element);
		h.key("KeyK", input.element);
		expect(h.page.connection.sent).toEqual([]);
		(input.element as HTMLInputElement).blur();
		h.key("KeyT");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
		h.page.roomStore.applySync({
			currentSource: { service: "youtube", id: "test-episode", title: "EP04", length: 600 },
		});
		await nextTick();
		h.key("KeyT");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		const reopened = h.page.wrapper.get('[data-cy="chat-input"] input')
			.element as HTMLInputElement;
		reopened.blur();
		h.key("KeyT");
		await nextTick();
		h.key("KeyF");
		await nextTick();
		expect(h.page.appStore.fullscreen).toBe(true);
		h.key("KeyT");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
		h.key("KeyT");
		await nextTick();
		h.key("KeyF");
		await nextTick();
		h.key("KeyK");
		expect(h.page.connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.PlaybackRequest, state: false } },
		]);
	});

	it("exposes the seek interval in player settings and keeps the menu visible while reading", async () => {
		const settings = h.page.wrapper.findComponent(VideoSettings);
		await settings.get("button").trigger("click");
		await vi.advanceTimersByTimeAsync(4000);
		expect(h.page.wrapper.get(".video-controls").classes()).not.toContain("hide");
		document.querySelector<HTMLElement>('[data-cy="player-more-toggle"]')!.click();
		await nextTick();
		const seekButtons = [
			...document.querySelectorAll<HTMLButtonElement>(".seek-step-options button"),
		];
		seekButtons.find(button => button.textContent?.includes("30"))!.click();
		await nextTick();
		expect(h.page.settingsStore.seekSeconds).toBe(30);
		h.key("Escape");
		await nextTick();
		expect(document.querySelector(".settings-menu-container")).toBeNull();
	});

	it("seeks by the same interval from the keyboard as from a swipe", async () => {
		h.installPlayer();
		h.page.settingsStore.update({ seekSeconds: 30 });
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const before = h.page.wrapper.vm.truePosition as number;

		h.key("ArrowRight");
		await nextTick();

		expect(h.page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before + 30 },
		});
	});

	it("stacks rapid arrow presses while the room has not answered yet", async () => {
		// Two presses inside one round trip used to compute from the same stale room
		// position and collapse into a single step; the pending target accumulates instead.
		h.installPlayer();
		h.page.settingsStore.update({ seekSeconds: 30 });
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const before = h.page.wrapper.vm.truePosition as number;

		h.key("ArrowRight");
		await nextTick();
		h.key("ArrowRight");
		await nextTick();

		const seeks = (
			h.page.connection.sent as { request?: { type: RoomRequestType; value: number } }[]
		)
			.filter(message => message?.request?.type === RoomRequestType.SeekRequest)
			.map(message => message.request!.value);
		expect(seeks).toEqual([before + 30, before + 60]);
	});

	it("seeks backward with J and forward with L", async () => {
		h.installPlayer();
		h.page.settingsStore.update({ seekSeconds: 10 });
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const before = h.page.wrapper.vm.truePosition as number;

		h.key("KeyJ");
		await nextTick();

		expect(h.page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before - 10 },
		});
	});

	it("seeks forward with L", async () => {
		h.installPlayer();
		h.page.settingsStore.update({ seekSeconds: 10 });
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const before = h.page.wrapper.vm.truePosition as number;

		h.key("KeyL");
		await nextTick();

		expect(h.page.connection.sent).toContainEqual({
			action: "req",
			request: { type: RoomRequestType.SeekRequest, value: before + 10 },
		});
	});

	it("seeks once per tap even when the key auto-repeats", async () => {
		h.installPlayer();
		h.page.settingsStore.update({ seekSeconds: 10 });
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: false,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const before = h.page.wrapper.vm.truePosition as number;

		h.key("ArrowRight");
		await nextTick();
		h.key("ArrowRight", document.body, { repeat: true });
		await nextTick();

		const seeks = h.page.connection.sent.filter(
			(m: any) => m?.request?.type === RoomRequestType.SeekRequest,
		);
		expect(seeks).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.SeekRequest, value: before + 10 },
			},
		]);
	});

	it("plays fast while the right arrow is held and restores on release", async () => {
		h.installPlayer();
		// The gesture is only offered where the player can actually bend the rate.
		usePlaybackRate().availablePlaybackRates.value = [0.5, 1, 2];
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: true,
		});
		await nextTick();
		h.page.connection.sent.length = 0;
		const speedActions = () =>
			h.page.connection.sent
				.filter(
					(m: any) => m?.request?.type === RoomRequestType.TemporaryPlaybackSpeedRequest,
				)
				.map((m: any) => m.request.action);

		// A tap is still a seek: releasing before the threshold must not start the gesture.
		h.key("ArrowRight");
		await vi.advanceTimersByTimeAsync(200);
		h.keyUp("ArrowRight");
		expect(speedActions()).toEqual([]);

		// Holding it starts the room's temporary speed and the release gives it back.
		h.key("ArrowRight");
		await vi.advanceTimersByTimeAsync(600);
		expect(speedActions()).toEqual(["start"]);
		h.keyUp("ArrowRight");
		await nextTick();
		expect(speedActions()).toEqual(["start", "stop"]);
	});
});
