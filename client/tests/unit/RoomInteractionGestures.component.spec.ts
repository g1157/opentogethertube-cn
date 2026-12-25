import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import Chat from "@/components/Chat.vue";
import LayoutSwitcher from "@/components/controls/LayoutSwitcher.vue";
import { usePlayerBrightness, MIN_PLAYER_BRIGHTNESS } from "@/util/player-brightness";
import { RoomRequestType } from "ott-common/models/messages";
import { PlayerStatus, Role } from "ott-common/models/types";
import { flush } from "./component-test-utils";
import { useRoomInteractionHarness } from "./room-interaction-helpers";

describe("room player gesture, portrait and post-watch interactions", () => {
	const h = useRoomInteractionHarness();

	it("keeps adjusting the fullscreen brightness after the drag passes a limit", async () => {
		const playerBrightness = usePlayerBrightness();
		// Start at the floor: pulling further down cannot change anything, and the pull back
		// up has to pay off immediately instead of first undoing the overshoot. That is the
		// difference between accumulating the reported increments and mapping the finger's
		// absolute offset — with the absolute mapping the user would have to drag the whole
		// way back before the picture brightened at all.
		playerBrightness.setBrightness(MIN_PLAYER_BRIGHTNESS);
		h.page.roomStore.applySync({
			currentSource: { service: "direct", id: "https://example.test/source", length: 600 },
			isPlaying: true,
		});
		h.page.appStore.setFullscreen(true);
		await nextTick();

		const surface = h.page.wrapper.get(".player-gesture-surface").element as HTMLElement;
		surface.getBoundingClientRect = () =>
			({
				left: 0,
				top: 0,
				right: 400,
				bottom: 400,
				width: 400,
				height: 400,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			}) as DOMRect;
		const press = (type: string, y: number) => {
			const event = new MouseEvent(type, {
				clientX: 100,
				clientY: y,
				button: 0,
				bubbles: true,
				cancelable: true,
			});
			Object.assign(event, { pointerId: 1, pointerType: "touch", isPrimary: true });
			surface.dispatchEvent(event);
		};

		press("pointerdown", 200);
		press("pointermove", 300);
		await nextTick();
		expect(playerBrightness.brightness.value).toBeCloseTo(MIN_PLAYER_BRIGHTNESS, 5);

		press("pointermove", 240);
		await nextTick();
		expect(playerBrightness.brightness.value).toBeCloseTo(MIN_PLAYER_BRIGHTNESS + 0.15, 5);
		press("pointerup", 240);
		playerBrightness.setBrightness(1);

		// Fullscreen also has to claim the vertical pan: with `touch-action: pan-y` the
		// browser took the drag for scrolling/pull-to-refresh and cancelled the pointer
		// mid-gesture — the level changed once and then stopped even with the finger down.
		expect(surface.classList.contains("level-gestures")).toBe(true);
	});

	it("keeps the brightness scrim transparent until a swipe dims it", async () => {
		// Regression: the scrim read a settings field that had moved into its own module, so
		// its opacity computed to NaN and the browser fell back to fully opaque — a black
		// picture for every viewer on every device while the audio kept playing.
		const playerBrightness = usePlayerBrightness();
		const dimmer = h.page.wrapper.get(".player-dimmer").element as HTMLElement;
		expect(dimmer.style.opacity).toBe("0");

		playerBrightness.setBrightness(0.5);
		await nextTick();
		expect(dimmer.style.opacity).toBe("0.5");

		playerBrightness.setBrightness(1);
		await nextTick();
		expect(dimmer.style.opacity).toBe("0");
	});

	it.each(["fallback", "native"])(
		"preserves one chat, its history and draft across %s fullscreen and source changes",
		async mode => {
			h.page.settingsStore.update({ notesPanelOpen: false });
			await nextTick();
			const target = h.page.wrapper.get(".video-subcontainer").element as HTMLElement;
			const fullscreen = h.stubFullscreen(mode, target);

			try {
				h.page.roomStore.applySync({
					currentSource: {
						service: "youtube",
						id: "test-episode",
						title: "EP04",
						length: 600,
					},
				});
				await nextTick();
				h.key("KeyT");
				await nextTick();
				const input = h.page.wrapper.get('[data-cy="chat-input"] input');
				await input.setValue("切换布局后继续发送");
				const receive = async (text: string) => {
					h.page.connection.mockReceive({
						action: "chat",
						from: {
							id: "alice",
							name: "Alice",
							isLoggedIn: false,
							status: PlayerStatus.ready,
							role: Role.UnregisteredUser,
						},
						text,
					});
					await nextTick();
				};
				await receive("较早的消息");
				await vi.advanceTimersByTimeAsync(20001);
				await receive("刚收到的消息");
				const chat = h.page.wrapper.get(".chat").element;
				const chatInstance = h.page.wrapper.findComponent(Chat).vm.$;
				const addHandler = vi.spyOn(h.page.connection, "addMessageHandler");
				const removeHandler = vi.spyOn(h.page.connection, "removeMessageHandler");
				const messages = h.page.wrapper.get(".messages");
				Object.defineProperty(messages.element, "scrollHeight", {
					configurable: true,
					value: 400,
				});
				Object.defineProperty(messages.element, "clientHeight", {
					configurable: true,
					value: 100,
				});
				messages.element.scrollTop = 80;
				await messages.trigger("scroll");
				const expected = ["较早的消息", "刚收到的消息"];
				const expectPreserved = (container: string) => {
					expect(h.page.wrapper.get(`${container} .chat`).element).toBe(chat);
					expect(h.page.wrapper.findAllComponents(Chat)).toHaveLength(1);
					expect(h.page.wrapper.findComponent(Chat).vm.$).toBe(chatInstance);
					expect(h.page.wrapper.get(".chat").classes()).toContain("activated");
					expect(h.page.wrapper.vm.chatOpen).toBe(true);
					expect(
						h.page.wrapper.findAll(".message .text").map(message => message.text()),
					).toEqual(expected);
					expect(
						(
							h.page.wrapper.get('[data-cy="chat-input"] input')
								.element as HTMLInputElement
						).value,
					).toBe("切换布局后继续发送");
					expect(messages.element.scrollTop).toBe(80);
				};
				(input.element as HTMLInputElement).blur();
				expectPreserved(".out-video-chat");
				h.key("KeyF");
				await nextTick();
				expect(h.page.appStore.fullscreen).toBe(true);
				expectPreserved(".in-video-chat");
				await receive("全屏内的新消息");
				expected.push("全屏内的新消息");
				fullscreen.exit();
				await nextTick();
				expect(h.page.appStore.fullscreen).toBe(false);
				expectPreserved(".out-video-chat");
				h.page.roomStore.applySync({
					currentSource: {
						service: "direct",
						id: "https://example.test/05.mp4",
						length: 600,
					},
				});
				await nextTick();
				expectPreserved(".in-video-chat");
				h.page.roomStore.applySync({
					currentSource: { service: "youtube", id: "test-episode-6", length: 600 },
				});
				await nextTick();
				await receive("切换来源后的消息");
				expected.push("切换来源后的消息");
				expectPreserved(".out-video-chat");
				expect(addHandler.mock.calls.filter(([action]) => action === "chat")).toHaveLength(
					0,
				);
				expect(
					removeHandler.mock.calls.filter(([action]) => action === "chat"),
				).toHaveLength(0);
			} finally {
				h.page.wrapper.unmount();
				fullscreen.restore();
			}
		},
	);

	it("docks portrait chat below the video and pins the player above the keyboard when open", async () => {
		const originalWidth = window.innerWidth;
		const originalHeight = window.innerHeight;
		const vvTarget = new EventTarget();
		const vvState = { height: 915, offsetTop: 0, width: 412, offsetLeft: 0 };
		Object.defineProperty(window, "innerWidth", { configurable: true, value: 412 });
		Object.defineProperty(window, "innerHeight", { configurable: true, value: 915 });
		Object.defineProperties(vvTarget, {
			height: { get: () => vvState.height },
			offsetTop: { get: () => vvState.offsetTop },
			width: { get: () => vvState.width },
			offsetLeft: { get: () => vvState.offsetLeft },
		});
		Object.defineProperty(window, "visualViewport", {
			configurable: true,
			value: vvTarget,
		});
		window.dispatchEvent(new Event("resize"));
		await nextTick();

		try {
			expect(h.page.wrapper.find(".in-video-chat .chat").exists()).toBe(false);
			expect(h.page.wrapper.find(".out-video-chat.portrait-chat-dock .chat").exists()).toBe(
				true,
			);

			h.page.connection.mockReceive({
				action: "chat",
				from: {
					id: "alice",
					name: "Alice",
					isLoggedIn: false,
					status: PlayerStatus.ready,
					role: Role.UnregisteredUser,
				},
				text: "竖屏消息不挡画面",
			});
			await nextTick();
			expect(h.page.wrapper.get('[data-cy="portrait-chat-preview"]').text()).toContain(
				"竖屏消息不挡画面",
			);

			await h.page.wrapper.get('[data-cy="chat-activate"]').trigger("click");
			await nextTick();
			expect(h.page.wrapper.get(".video-subcontainer").classes()).toContain(
				"portrait-chat-pinned",
			);
			expect(h.page.wrapper.get(".out-video-chat").classes()).toContain("portrait-chat-open");
			expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(
				true,
			);

			// Video controls can still auto-hide in portrait split-view, and tapping the picture
			// toggles controls without closing chat.
			await vi.advanceTimersByTimeAsync(3500);
			expect(h.page.wrapper.get(".video-controls").classes()).toContain("hide");
			await h.tap();
			expect(h.page.wrapper.get(".video-controls").classes()).not.toContain("hide");
			expect(h.page.wrapper.find(".chat.activated").exists()).toBe(true);

			// Opening the virtual keyboard shrinks visualViewport without losing the pinned player.
			vvState.height = 460;
			vvState.offsetTop = 0;
			vvTarget.dispatchEvent(new Event("resize"));
			await nextTick();
			const roomEl = h.page.wrapper.get(".room").element as HTMLElement;
			expect(roomEl.style.getPropertyValue("--portrait-vv-height")).toBe("460px");
			expect(h.page.wrapper.get(".chat").classes()).toContain("keyboard-open");

			await h.page.wrapper.get('[data-cy="chat-deactivate"]').trigger("click");
			await nextTick();
			expect(h.page.wrapper.get(".video-subcontainer").classes()).not.toContain(
				"portrait-chat-pinned",
			);
			expect(document.documentElement.classList.contains("ott-portrait-chat-lock")).toBe(
				false,
			);
		} finally {
			Object.defineProperty(window, "innerWidth", {
				configurable: true,
				value: originalWidth,
			});
			Object.defineProperty(window, "innerHeight", {
				configurable: true,
				value: originalHeight,
			});
			window.dispatchEvent(new Event("resize"));
		}
	});

	it("hides VideoControls and keeps KeepRoomBanner visible after a single movie ends", async () => {
		h.page.roomStore.isTemporary = true;
		h.page.roomStore.hasOwner = false;
		h.page.roomStore.queue = [];
		h.page.roomStore.applySync({
			currentSource: null,
			isPlaying: false,
			playbackPosition: 0,
		});
		await nextTick();

		expect(h.page.wrapper.find(".video-controls").exists()).toBe(false);
		expect(h.page.wrapper.find('[data-cy="keep-room-banner"]').exists()).toBe(true);
		expect(h.page.wrapper.find(".voice-bar:not(.voice-bar-idle)").exists()).toBe(false);
		const subcontainer = h.page.wrapper.get(".video-subcontainer").element as HTMLElement;
		expect(subcontainer.style.getPropertyValue("--player-controls-height")).toBe("0px");
	});

	it("replays the last video with metadata and respects queue permissions", async () => {
		const omni = h.page.wrapper.findComponent({ name: "OmniPlayer" });
		const item = {
			service: "direct" as const,
			id: "https://example.test/solo.mp4",
			title: "Solo Film",
			mime: "video/mp4",
			length: 300,
			subtitleUrl: "https://example.test/solo.vtt",
		};
		omni.vm.$emit("replay-last", item);
		await nextTick();
		expect(h.page.connection.sent).toEqual([]);

		h.page.roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
			"manage-queue.play-now",
			"manage-queue.add",
		]);
		omni.vm.$emit("replay-last", item);
		await nextTick();
		expect(h.page.connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.PlayNowRequest,
					video: {
						service: "direct",
						id: "https://example.test/solo.mp4",
						subtitleUrl: "https://example.test/solo.vtt",
						metadata: {
							title: "Solo Film",
							mime: "video/mp4",
							length: 300,
						},
					},
				},
			},
		]);
	});

	it("handles keep-room and open-post-watch-notes events from OmniPlayer", async () => {
		h.page.roomStore.isTemporary = true;
		h.page.roomStore.hasOwner = false;
		const omni = h.page.wrapper.findComponent({ name: "OmniPlayer" });
		omni.vm.$emit("keep-room");
		await flush();
		expect(h.page.miscStore.showLoginForm).toBe(true);

		h.page.roomStore.isTemporary = false;
		await nextTick();
		omni.vm.$emit("open-post-watch-notes");
		await nextTick();
		expect(h.page.wrapper.find('[data-cy="sidebar-tab-notes"]').classes()).toContain(
			"is-active",
		);
	});
});
