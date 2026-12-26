import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, type Ref, unref } from "vue";
import { UiButton, UiInput, UiMenu } from "@/components/ui";
import {
	RoomRequestType,
	type ClientMessageRoomRequest,
	type ServerMessage,
} from "ott-common/models/messages";
import { PlayerStatus, Role } from "ott-common/models/types";
import Chat from "@/components/Chat.vue";
import { EMOJI_GROUPS } from "@/util/chat-emoji";
import { flush, mountComponent } from "./component-test-utils";

function chatActions(wrapper: ReturnType<typeof mountComponent>["wrapper"]) {
	// This VTU version keeps script-setup's public methods on the exposed instance.
	return wrapper.vm.$.exposed as {
		activateAndFocus(): void;
		setActivated(value: boolean): void;
		activated: Ref<boolean>;
	};
}

// The leave transition does not finish under jsdom, so the composer's state is read directly.
function chatActivated(wrapper: ReturnType<typeof mountComponent>["wrapper"]): boolean {
	return unref(chatActions(wrapper).activated);
}

// Vuetify reads matchMedia on mount, so the stub has to look like a real MediaQueryList.
function stubTouchDevice(touch: boolean) {
	vi.stubGlobal("matchMedia", (query: string) => {
		const media = new EventTarget();
		Object.defineProperties(media, {
			media: { value: query },
			matches: { get: () => touch && query === "(hover: none) and (pointer: coarse)" },
		});
		return media;
	});
}

describe("Chat component", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});
	it("shows resize handles on floating chat and hides them when docked", async () => {
		const { wrapper } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.find('[data-cy="chat-resize-width"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="chat-resize-height"]').exists()).toBe(true);
		await wrapper.get('[data-cy="chat-resize-width"]').trigger("keydown", { key: "ArrowLeft" });
		expect(wrapper.emitted("chat-resize-keydown")?.[0]?.[1]).toBe("width");
		await wrapper.get('[data-cy="chat-resize-height"]').trigger("dblclick");
		expect(wrapper.emitted("reset-chat-size")).toHaveLength(1);

		const docked = mountComponent(Chat, { props: { docked: true } });
		expect(docked.wrapper.find('[data-cy="chat-resize-width"]').exists()).toBe(false);
	});

	it("opens without focus, permits deliberate input focus, and preserves a closed draft", async () => {
		const { wrapper } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await nextTick();
		const input = wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).not.toBe(input.element);
		(input.element as HTMLInputElement).focus();
		expect(document.activeElement).toBe(input.element);
		await input.setValue("未发送的草稿");
		await wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
		expect(document.activeElement).not.toBe(input.element);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(
			(wrapper.get('[data-cy="chat-input"] input').element as HTMLInputElement).value,
		).toBe("未发送的草稿");
		expect(document.activeElement).not.toBe(
			wrapper.get('[data-cy="chat-input"] input').element,
		);
	});

	it("focuses an already open chat only when typing is explicitly requested", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).not.toBe(input.element);
		await input.setValue("继续编辑草稿");
		chatActions(wrapper).activateAndFocus();
		await nextTick();
		expect(document.activeElement).toBe(input.element);
		expect((input.element as HTMLInputElement).value).toBe("继续编辑草稿");
		expect(connection.sent).toEqual([]);
	});

	it("cancels pending focus when chat is closed and reopened for reading", async () => {
		const { wrapper } = mountComponent(Chat);
		chatActions(wrapper).activateAndFocus();
		chatActions(wrapper).setActivated(false);
		chatActions(wrapper).setActivated(true);
		await nextTick();
		const input = wrapper.get('[data-cy="chat-input"] input');
		expect(document.activeElement).not.toBe(input.element);
	});

	it("does not apply a pending focus request after unmount", async () => {
		const { wrapper } = mountComponent(Chat);
		const focus = vi.spyOn(HTMLElement.prototype, "focus");
		try {
			chatActions(wrapper).activateAndFocus();
			wrapper.unmount();
			await nextTick();
			expect(focus).not.toHaveBeenCalled();
		} finally {
			focus.mockRestore();
		}
	});

	it.each(["Enter", "NumpadEnter"])(
		"ignores held %s events before sending once on a fresh press",
		async code => {
			const { wrapper, connection } = mountComponent(Chat);
			chatActions(wrapper).activateAndFocus();
			await nextTick();
			const input = wrapper.get('[data-cy="chat-input"] input');
			await input.setValue("长按不要发送");
			await input.trigger("keydown", { key: "Enter", code, repeat: true });
			expect(connection.sent).toEqual([]);
			expect(wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
			expect((input.element as HTMLInputElement).value).toBe("长按不要发送");
			await input.trigger("keydown", { key: "Enter", code });
			expect(connection.sent).toEqual([
				{
					action: "req",
					request: { type: RoomRequestType.ChatRequest, text: "长按不要发送" },
				},
			]);
			expect(wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
			expect(document.activeElement).not.toBe(input.element);
		},
	);

	it.each([{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }])(
		"preserves the draft for a modified Enter %s",
		async modifiers => {
			const { wrapper, connection } = mountComponent(Chat);
			chatActions(wrapper).activateAndFocus();
			await nextTick();
			const input = wrapper.get('[data-cy="chat-input"] input');
			await input.setValue("保留组合键草稿");
			await input.trigger("keydown", { key: "Enter", ...modifiers });
			expect(connection.sent).toEqual([]);
			expect(wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);
			expect((input.element as HTMLInputElement).value).toBe("保留组合键草稿");
		},
	);

	it("lets Chinese IME confirm a candidate before Enter sends", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = wrapper.get('[data-cy="chat-input"] input');
		await input.setValue("中文消息");
		await input.trigger("compositionstart");
		await input.trigger("keydown", { key: "Enter" });
		expect(connection.sent).toEqual([]);
		await input.trigger("compositionend");
		await input.trigger("keydown", { key: "Enter", isComposing: true });
		await input.trigger("keydown", { key: "Enter", keyCode: 229 });
		expect(connection.sent).toEqual([]);
		await input.trigger("keydown", { key: "Enter" });
		expect(connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.ChatRequest, text: "中文消息" } },
		]);
	});
	it("sends the draft from the send button", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.get('[data-cy="chat-send"]').attributes("disabled")).toBeDefined();

		await wrapper.get('[data-cy="chat-input"] input').setValue("按钮发送");
		expect(wrapper.get('[data-cy="chat-send"]').attributes("disabled")).toBeUndefined();
		await wrapper.get('[data-cy="chat-send"]').trigger("click");

		expect(connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.ChatRequest, text: "按钮发送" } },
		]);
		expect(chatActivated(wrapper)).toBe(false);
	});

	it("sends when a mobile keyboard submits the composer instead of pressing a key", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await wrapper.get('[data-cy="chat-input"] input').setValue("输入法的发送键");
		await wrapper.get("form.input-box").trigger("submit");

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.ChatRequest, text: "输入法的发送键" },
			},
		]);
	});

	it("does not send a submit that arrives while a candidate is being picked", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = wrapper.get('[data-cy="chat-input"] input');
		await input.setValue("选词中");
		await input.trigger("compositionstart");
		await wrapper.get("form.input-box").trigger("submit");

		expect(connection.sent).toEqual([]);
		expect(chatActivated(wrapper)).toBe(true);
	});

	it("sends a soft keyboard's raw Enter code", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await wrapper.get('[data-cy="chat-input"] input').setValue("未知按键名");
		await wrapper
			.get('[data-cy="chat-input"]')
			.trigger("keydown", { key: "Unidentified", keyCode: 13 });

		expect(connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.ChatRequest, text: "未知按键名" } },
		]);
	});

	it("recovers when a composition ends without a compositionend event", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const input = wrapper.get('[data-cy="chat-input"] input');
		await input.setValue("键盘收起后仍可发送");
		await input.trigger("compositionstart");
		await input.trigger("keydown", { key: "Enter" });
		expect(connection.sent).toEqual([]);

		await input.trigger("blur");
		await input.trigger("keydown", { key: "Enter" });
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.ChatRequest, text: "键盘收起后仍可发送" },
			},
		]);
	});

	it("keeps the composer open and focused after sending on touch devices", async () => {
		stubTouchDevice(true);
		const { wrapper, connection } = mountComponent(Chat);
		chatActions(wrapper).activateAndFocus();
		await nextTick();
		const input = wrapper.get('[data-cy="chat-input"] input');
		await input.setValue("手机连发");
		await input.trigger("keydown", { key: "Enter" });
		await flush();

		expect(connection.sent).toEqual([
			{ action: "req", request: { type: RoomRequestType.ChatRequest, text: "手机连发" } },
		]);
		expect(chatActivated(wrapper)).toBe(true);
		expect((input.element as HTMLInputElement).value).toBe("");
		expect(document.activeElement).toBe(input.element);
	});

	it("offers the emoji panel on both pointer and touch devices and allows picking multiple emojis", async () => {
		const { wrapper } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.find('[data-cy="chat-emoji"]').exists()).toBe(true);

		stubTouchDevice(true);
		const mobile = mountComponent(Chat);
		await mobile.wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(mobile.wrapper.find('[data-cy="chat-emoji"]').exists()).toBe(true);

		await mobile.wrapper.get('[data-cy="chat-emoji"]').trigger("click");
		await flush();
		const buttons = document.querySelectorAll<HTMLButtonElement>('[data-cy="chat-emoji-item"]');
		expect(buttons.length).toBeGreaterThan(1);
		buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true }));
		buttons[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await flush();
		const mobileInput = mobile.wrapper.get('[data-cy="chat-input"] input');
		expect((mobileInput.element as HTMLInputElement).value).toBe(
			`${EMOJI_GROUPS[0].emoji[0]}${EMOJI_GROUPS[0].emoji[1]}`,
		);
	});

	it("opens the emoji panel inside the player while fullscreen is up", async () => {
		// A native fullscreen element only renders its own subtree: the panel has to attach to
		// the player container there, and to the page body otherwise.
		const { wrapper, appStore } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.getComponent(UiMenu).props("attach")).toBe(false);

		appStore.fullscreen = true;
		await nextTick();
		expect(wrapper.getComponent(UiMenu).props("attach")).toBe(".player-fullscreen");
	});

	it("keeps the composer row one control high so its parts line up", async () => {
		// Measured on the deployed build: the field's wrapper was 62px (an empty details area)
		// while the icon buttons were 48px, so the field sat above the buttons. Both are pinned.
		const { wrapper } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");

		expect(wrapper.getComponent(UiInput).props("hideDetails")).toBeTruthy();
		expect(wrapper.getComponent(UiInput).props("density")).toBe("compact");
		expect(wrapper.getComponent(UiMenu).getComponent(UiButton).props("size")).toBe("small");
		// The header's close button comes first; the composer's send button is the last one.
		const buttons = wrapper.findAllComponents(UiButton);
		expect(buttons[buttons.length - 1].props("size")).toBe("small");
	});

	it("inserts a picked emoji at the caret and keeps the composer focused", async () => {
		stubTouchDevice(false);
		const { wrapper } = mountComponent(Chat);
		chatActions(wrapper).activateAndFocus();
		await nextTick();
		const input = wrapper.get('[data-cy="chat-input"] input');
		await input.setValue("ab");
		(input.element as HTMLInputElement).setSelectionRange(1, 1);

		await wrapper.get('[data-cy="chat-emoji"]').trigger("click");
		await flush();
		const button = document.querySelector<HTMLButtonElement>('[data-cy="chat-emoji-item"]');
		expect(button).not.toBeNull();
		button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		await flush();

		const emoji = EMOJI_GROUPS[0].emoji[0];
		expect((input.element as HTMLInputElement).value).toBe(`a${emoji}b`);
		expect(document.activeElement).toBe(input.element);
		expect((input.element as HTMLInputElement).selectionStart).toBe(1 + emoji.length);
	});

	it("opens and closes from the buttons", async () => {
		const { wrapper } = mountComponent(Chat);

		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.find('[data-cy="chat-activate"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="chat-deactivate"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="chat-input"]').exists()).toBe(true);

		await wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
		expect(wrapper.find('[data-cy="chat-activate"]').exists()).toBe(true);
		expect(wrapper.find('[data-cy="chat-input"]').exists()).toBe(false);
	});

	it("sends the message when enter is pressed", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await wrapper.get('[data-cy="chat-input"] input').setValue("foo");
		await wrapper.get('[data-cy="chat-input"]').trigger("keydown", { key: "Enter" });

		const expected: ClientMessageRoomRequest = {
			action: "req",
			request: { type: RoomRequestType.ChatRequest, text: "foo" },
		};
		expect(connection.sent).toEqual([expected]);
	});

	it("does not send empty or escaped messages", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await wrapper.get('[data-cy="chat-input"]').trigger("keydown", { key: "Enter" });
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await wrapper.get('[data-cy="chat-input"] input').setValue("foo");
		await wrapper.get('[data-cy="chat-input"]').trigger("keydown", { key: "Escape" });

		expect(connection.sent).toEqual([]);
	});

	it("displays received messages", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		const message: ServerMessage = {
			action: "chat",
			from: {
				id: "1",
				name: "goober",
				isLoggedIn: false,
				status: PlayerStatus.ready,
				role: Role.UnregisteredUser,
			},
			text: "foo",
		};

		connection.mockReceive(message);
		await wrapper.vm.$nextTick();

		expect(wrapper.findAll(".message")).toHaveLength(1);
		expect(wrapper.get(".from").text()).toContain("goober");
		expect(wrapper.get(".text").text()).toContain("foo");
	});

	it("announces new messages only while chat is open", async () => {
		const { wrapper } = mountComponent(Chat);
		const log = wrapper.get(".messages");

		expect(log.attributes("role")).toBe("log");
		expect(log.attributes("aria-relevant")).toBe("additions");
		expect(log.attributes("aria-label")).toBeTruthy();
		// The floating overlay must not interrupt a screen reader on every message.
		expect(log.attributes("aria-live")).toBe("off");

		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await nextTick();

		expect(wrapper.get(".messages").attributes("aria-live")).toBe("polite");
	});

	it("keeps the log region but stops announcing when chat closes", async () => {
		const { wrapper } = mountComponent(Chat);
		chatActions(wrapper).setActivated(true);
		await nextTick();
		expect(wrapper.get(".messages").attributes("aria-live")).toBe("polite");

		await wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
		await nextTick();

		expect(wrapper.get(".messages").attributes("aria-live")).toBe("off");
		expect(wrapper.get(".messages").attributes("role")).toBe("log");
	});

	it("keeps the message list scrolled to the bottom when receiving messages", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		let frame!: FrameRequestCallback;
		const requestFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => {
			frame = fn;
			return 1;
		});
		const messages = wrapper.get(".messages").element as HTMLDivElement;
		Object.defineProperty(messages, "clientHeight", { configurable: true, value: 100 });
		Object.defineProperty(messages, "scrollHeight", { configurable: true, value: 300 });

		for (let i = 0; i < 8; i++) {
			connection.mockReceive({
				action: "chat",
				from: {
					id: "1",
					name: "goober",
					isLoggedIn: false,
					status: PlayerStatus.ready,
					role: Role.UnregisteredUser,
				},
				text: "foo",
			});
		}
		await wrapper.vm.$nextTick();
		await wrapper.vm.$nextTick();

		expect(requestFrame).toHaveBeenCalledTimes(1);
		frame(1);
		requestFrame.mockRestore();
		expect(messages.scrollTop).toBe(300);
	});

	it("shows incoming message preview and unread count in the below-video portrait bar without obscuring video", async () => {
		vi.useFakeTimers();
		try {
			const { wrapper, connection, settingsStore } = mountComponent(Chat, {
				props: { belowVideo: true },
			});
			expect(wrapper.find(".portrait-chat-bar").exists()).toBe(true);
			expect(wrapper.find(".manual-activate").exists()).toBe(false);
			expect(wrapper.get(".messages").isVisible()).toBe(false);
			expect(wrapper.find('[data-cy="chat-unread-count"]').exists()).toBe(false);

			connection.mockReceive({
				action: "chat",
				from: {
					id: "1",
					name: "bluenoblue",
					isLoggedIn: false,
					status: PlayerStatus.ready,
					role: Role.UnregisteredUser,
				},
				text: "12313",
			});
			await nextTick();

			expect(wrapper.get('[data-cy="portrait-chat-preview"]').text()).toContain("bluenoblue");
			expect(wrapper.get('[data-cy="portrait-chat-preview"]').text()).toContain("12313");
			expect(wrapper.get('[data-cy="chat-unread-count"]').text()).toBe("1");

			// Turning message overlay duration off hides the text preview while keeping unread count.
			settingsStore.update({ chatOverlaySeconds: 0 });
			await nextTick();
			expect(wrapper.get('[data-cy="portrait-chat-preview"]').text()).not.toContain("12313");
			expect(wrapper.get('[data-cy="chat-unread-count"]').text()).toBe("1");

			// Opening chat clears the unread badge and reveals the full history.
			await wrapper.get('[data-cy="chat-activate"]').trigger("click");
			await nextTick();
			expect(wrapper.find(".portrait-chat-bar").exists()).toBe(false);
			expect(wrapper.get(".messages").isVisible()).toBe(true);
			expect(wrapper.findAll(".message .text").map(item => item.text())).toEqual(["12313"]);

			await wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
			await nextTick();
			expect(wrapper.find(".portrait-chat-bar").exists()).toBe(true);
			expect(wrapper.find('[data-cy="chat-unread-count"]').exists()).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows a subtle unread count pill and accessible label on the collapsed desktop button", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		expect(wrapper.find('[data-cy="chat-activate-unread"]').exists()).toBe(false);

		connection.mockReceive({
			action: "chat",
			from: {
				id: "1",
				name: "alice",
				isLoggedIn: false,
				status: PlayerStatus.ready,
				role: Role.UnregisteredUser,
			},
			text: "hello",
		});
		await nextTick();

		const badge = wrapper.get('[data-cy="chat-activate-unread"]');
		expect(badge.text()).toBe("1");
		expect(wrapper.get('[data-cy="chat-activate"]').attributes("aria-label")).toContain("1");

		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await nextTick();
		await wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
		await nextTick();
		expect(wrapper.find('[data-cy="chat-activate-unread"]').exists()).toBe(false);
	});
});

describe("chat overlay duration", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	function message(text: string): ServerMessage {
		return {
			action: "chat",
			from: {
				id: "1",
				name: "goober",
				isLoggedIn: false,
				status: PlayerStatus.ready,
				role: Role.UnregisteredUser,
			},
			text,
		};
	}

	it("expires each message five seconds after receipt and keeps the history", async () => {
		const { wrapper, connection, settingsStore } = mountComponent(Chat);
		settingsStore.update({ chatOverlaySeconds: 5 });
		connection.mockReceive(message("first"));
		await vi.advanceTimersByTimeAsync(2000);
		connection.mockReceive(message("second"));
		await nextTick();
		expect(wrapper.findAll(".message.recent")).toHaveLength(2);

		await vi.advanceTimersByTimeAsync(3000);
		expect(wrapper.findAll(".message.recent .text").map(item => item.text())).toEqual([
			"second",
		]);
		await vi.advanceTimersByTimeAsync(2000);
		expect(wrapper.findAll(".message.recent")).toHaveLength(0);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.findAll(".message .text").map(item => item.text())).toEqual([
			"first",
			"second",
		]);
	});

	it("applies shorter and longer durations using original receipt times", async () => {
		const { wrapper, connection, settingsStore } = mountComponent(Chat);
		connection.mockReceive(message("first"));
		await vi.advanceTimersByTimeAsync(4000);
		connection.mockReceive(message("second"));
		settingsStore.update({ chatOverlaySeconds: 3 });
		await nextTick();
		expect(wrapper.findAll(".message.recent .text").map(item => item.text())).toEqual([
			"second",
		]);

		settingsStore.update({ chatOverlaySeconds: 10 });
		await nextTick();
		expect(wrapper.findAll(".message.recent")).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(6000);
		expect(wrapper.findAll(".message.recent .text").map(item => item.text())).toEqual([
			"second",
		]);
		await vi.advanceTimersByTimeAsync(4000);
		expect(wrapper.findAll(".message.recent")).toHaveLength(0);
	});

	it("turns overlays off immediately without dropping current or subsequent messages", async () => {
		const { wrapper, connection, settingsStore } = mountComponent(Chat);
		connection.mockReceive(message("before"));
		await nextTick();
		expect(wrapper.findAll(".message.recent")).toHaveLength(1);
		settingsStore.update({ chatOverlaySeconds: 0 });
		await nextTick();
		connection.mockReceive(message("after"));
		await nextTick();
		expect(wrapper.findAll(".message.recent")).toHaveLength(0);
		await vi.advanceTimersByTimeAsync(20000);
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		expect(wrapper.findAll(".message .text").map(item => item.text())).toEqual([
			"before",
			"after",
		]);
	});

	it("clears its pending expiry when chat unmounts", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		await nextTick();
		const baselineTimerCount = vi.getTimerCount();
		connection.mockReceive(message("pending"));
		await nextTick();
		await vi.advanceTimersByTimeAsync(20);
		expect(vi.getTimerCount()).toBe(baselineTimerCount + 1);
		wrapper.unmount();
		expect(vi.getTimerCount()).toBeLessThanOrEqual(baselineTimerCount);
		await vi.advanceTimersByTimeAsync(20000);
	});
});

describe("chat history and mute state", () => {
	const alice = {
		id: "alice",
		name: "alice",
		isLoggedIn: false,
		status: PlayerStatus.ready,
		role: Role.UnregisteredUser,
	};

	function setSelf(
		usersStore: ReturnType<typeof mountComponent>["usersStore"],
		mutedUntil: number | null,
	) {
		usersStore.initUsers([
			{
				id: "me",
				name: "Me",
				isLoggedIn: true,
				status: PlayerStatus.ready,
				role: Role.RegisteredUser,
				mutedUntil,
			},
		]);
		usersStore.setYou({ action: "you", info: { id: "me" } });
	}

	it("merges replayed history with live messages, deduplicates ids, and sorts by time", async () => {
		const { wrapper, connection, usersStore } = mountComponent(Chat);
		setSelf(usersStore, null);
		connection.mockReceive({
			action: "chat",
			id: "live-2",
			from: alice,
			text: "second",
			timestamp: 2000,
		});
		await nextTick();
		expect(wrapper.get('[data-cy="chat-activate-unread"]').text()).toBe("1");

		connection.mockReceive({
			action: "chat-history",
			messages: [
				{ id: "hist-1", from: alice, text: "first", timestamp: 1000 },
				{ id: "live-2", from: alice, text: "second", timestamp: 2000 },
			],
		});
		await nextTick();
		expect(wrapper.get('[data-cy="chat-activate-unread"]').text()).toBe("1");

		connection.mockReceive({
			action: "chat",
			id: "live-2",
			from: alice,
			text: "second",
			timestamp: 2000,
		});
		await nextTick();

		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await nextTick();
		expect(wrapper.findAll(".message .text").map(item => item.text())).toEqual([
			"first",
			"second",
		]);
	});

	it("ignores an empty history without adding messages", async () => {
		const { wrapper, connection } = mountComponent(Chat);
		connection.mockReceive({ action: "chat-history", messages: [] });
		await nextTick();
		await wrapper.get('[data-cy="chat-activate"]').trigger("click");
		await nextTick();
		expect(wrapper.findAll(".message")).toHaveLength(0);
	});

	it("disables chat input and reactions while muted and restores them on unmute", async () => {
		vi.useFakeTimers();
		try {
			const { wrapper, usersStore, connection } = mountComponent(Chat, {
				props: { reactionsEnabled: true },
			});
			setSelf(usersStore, Date.now() + 125_000);
			await wrapper.get('[data-cy="chat-activate"]').trigger("click");
			await nextTick();

			expect(wrapper.find('[data-cy="chat-muted"]').exists()).toBe(true);
			expect(wrapper.get('[data-cy="chat-muted"]').text()).toContain("2:05");
			expect(
				wrapper.get('[data-cy="chat-input"] input').attributes("disabled"),
			).toBeDefined();
			expect(wrapper.get('[data-cy="chat-emoji"]').attributes("disabled")).toBeDefined();
			expect(
				wrapper.get('[data-cy="chat-reactions-trigger"]').attributes("disabled"),
			).toBeDefined();
			expect(wrapper.get('[data-cy="chat-send"]').attributes("disabled")).toBeDefined();
			await wrapper.get('[data-cy="chat-send"]').trigger("click");
			expect(connection.sent).toEqual([]);

			await vi.advanceTimersByTimeAsync(2000);
			expect(wrapper.get('[data-cy="chat-muted"]').text()).toContain("2:03");

			usersStore.updateUser({ id: "me", mutedUntil: null });
			await nextTick();
			expect(
				wrapper.get('[data-cy="chat-input"] input').attributes("disabled"),
			).toBeUndefined();
			await wrapper.get('[data-cy="chat-input"] input').setValue("hello again");
			await nextTick();
			expect(wrapper.get('[data-cy="chat-send"]').attributes("disabled")).toBeUndefined();
			await wrapper.get('[data-cy="chat-send"]').trigger("click");
			expect(connection.sent).toEqual([
				{
					action: "req",
					request: { type: RoomRequestType.ChatRequest, text: "hello again" },
				},
			]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("lifts the mute automatically when the timeout expires", async () => {
		vi.useFakeTimers();
		try {
			const { wrapper, usersStore } = mountComponent(Chat);
			setSelf(usersStore, Date.now() + 2000);
			await wrapper.get('[data-cy="chat-activate"]').trigger("click");
			await nextTick();
			expect(wrapper.get('[data-cy="chat-muted"]').text()).toContain("0:02");

			await vi.advanceTimersByTimeAsync(2100);
			expect(
				wrapper.get('[data-cy="chat-input"] input').attributes("disabled"),
			).toBeUndefined();
			await wrapper.get('[data-cy="chat-input"] input').setValue("free");
			await nextTick();
			expect(wrapper.get('[data-cy="chat-send"]').attributes("disabled")).toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});
});
