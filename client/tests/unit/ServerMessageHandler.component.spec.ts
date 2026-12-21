import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, onUnmounted, ref } from "vue";
import {
	RoomRequestType,
	type ServerMessage,
	type ServerMessageSync,
} from "ott-common/models/messages";
import { useRoomServerBridge } from "@/components/composables/room-server-bridge";
import { useConnection } from "@/plugins/connection";
import { useAppStore, useRoomStore } from "@/store";
import type { RoomApi } from "@/util/roomapi";
import { mountComponent } from "./component-test-utils";

const BridgeHost = defineComponent({
	props: {
		onSync: { type: Function, default: undefined },
	},
	setup(props) {
		const connection = useConnection();
		useRoomServerBridge({
			connection,
			onSync: props.onSync as ((msg: ServerMessageSync) => void) | undefined,
		});
		return () => null;
	},
});

describe("room server bridge ownership", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("keeps the new room handlers when Vue sets up its replacement before the old unmount hook", async () => {
		const room = ref("first");
		const lifecycle: string[] = [];
		const roomView = defineComponent({
			props: { name: { type: String, required: true } },
			setup(props) {
				const name = props.name;
				lifecycle.push(`setup:${name}`);
				onUnmounted(() => lifecycle.push(`unmounted:${name}`));
				return () => h(BridgeHost);
			},
		});
		const harness = defineComponent({
			setup: () => () => h(roomView, { key: room.value, name: room.value }),
		});
		const { connection, roomStore } = mountComponent(harness);
		const sync = vi.spyOn(roomStore, "sync");
		connection.mockReceive({
			action: "sync",
			currentSource: { service: "direct", id: "https://media.example/first.mp4" },
			playbackPosition: 10,
			isPlaying: true,
		});
		expect(roomStore.currentSource?.id).toBe("https://media.example/first.mp4");

		room.value = "second";
		await nextTick();
		expect(lifecycle).toEqual(["setup:first", "setup:second", "unmounted:first"]);
		sync.mockClear();
		const message: ServerMessageSync = {
			action: "sync",
			currentSource: { service: "direct", id: "https://media.example/second.mp4" },
			playbackPosition: 25,
			isPlaying: true,
		};
		connection.mockReceive(message);
		await nextTick();
		expect(roomStore.currentSource?.id).toBe("https://media.example/second.mp4");
		expect(roomStore.playbackPosition).toBe(25);
		expect(sync).toHaveBeenCalledOnce();
		expect(sync).toHaveBeenCalledWith(message);
	});

	it("runs onSync strictly after room.sync has updated store state", async () => {
		const observedSourceIds: Array<string | undefined> = [];
		const { connection, roomStore } = mountComponent(
			defineComponent({
				setup() {
					const conn = useConnection();
					const room = useRoomStore();
					useRoomServerBridge({
						connection: conn,
						onSync: () => {
							observedSourceIds.push(room.currentSource?.id);
						},
					});
					return () => null;
				},
			}),
		);
		connection.mockReceive({
			action: "sync",
			currentSource: { service: "direct", id: "https://media.example/ordered.mp4" },
			playbackPosition: 42,
			isPlaying: true,
		});
		await nextTick();
		expect(roomStore.currentSource?.id).toBe("https://media.example/ordered.mp4");
		expect(observedSourceIds).toEqual(["https://media.example/ordered.mp4"]);
	});

	it("localizes a server error for the toast and logs the raw text instead of showing it", async () => {
		const { connection, toastStore } = mountComponent(BridgeHost);
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		connection.mockReceive({
			action: "error",
			name: "FfprobeError",
			message: "Could not read video information (raw detail)",
		});
		await nextTick();
		const notifications = toastStore.notifications;
		expect(notifications).toHaveLength(1);
		expect(notifications[0].content).toBe("无法读取视频信息，请确认链接可公开访问后重试。");
		expect(notifications[0].content).not.toContain("raw detail");
		expect(errorSpy).toHaveBeenCalled();

		connection.mockReceive({
			action: "error",
			name: "SomeUnexpectedError",
			message: "english",
		});
		await nextTick();
		expect(toastStore.notifications.at(-1)?.content).toBe("操作失败，请稍后再试。");
	});

	it("removes only its own subscriptions and preserves other sync and chat listeners", () => {
		const { wrapper, connection, appStore, eventsStore, notesStore, roomStore, usersStore } =
			mountComponent(BridgeHost);
		const spies = {
			sync: vi.spyOn(roomStore, "sync"),
			announcement: vi.spyOn(appStore, "announcement"),
			user: vi.spyOn(usersStore, "user"),
			you: vi.spyOn(usersStore, "setYou"),
			event: vi.spyOn(eventsStore, "event"),
			eventcustom: vi.spyOn(eventsStore, "eventCustom"),
			error: vi.spyOn(appStore, "error"),
			notes: vi.spyOn(notesStore, "setNotes"),
		};
		const externalSync = vi.fn();
		const externalChat = vi.fn();
		connection.addMessageHandler("sync", externalSync);
		connection.addMessageHandler("chat", externalChat);
		const messages: ServerMessage[] = [
			{ action: "sync" },
			{ action: "announcement", text: "hello" },
			{ action: "user", update: { kind: "init", value: [] } },
			{ action: "you", info: { id: "viewer" } },
			{
				action: "event",
				request: { type: RoomRequestType.JoinRequest } as never,
				user: { name: "Alice", isLoggedIn: false },
				additional: {},
			},
			{ action: "eventcustom", text: "custom" },
			{ action: "error", name: "SomeUnexpectedError" },
			{ action: "notes", notes: [], maxNotes: 200, maxLength: 1000 },
		];
		for (const message of messages) {
			connection.mockReceive(message);
		}
		for (const spy of Object.values(spies)) {
			expect(spy).toHaveBeenCalledTimes(1);
		}

		wrapper.unmount();
		for (const spy of Object.values(spies)) {
			spy.mockClear();
		}
		externalSync.mockClear();
		externalChat.mockClear();
		for (const message of [
			...messages,
			{ action: "chat", from: {} as never, text: "hi" } as ServerMessage,
		]) {
			connection.mockReceive(message);
		}
		for (const spy of Object.values(spies)) {
			expect(spy).not.toHaveBeenCalled();
		}
		expect(externalSync).toHaveBeenCalledOnce();
		expect(externalChat).toHaveBeenCalledOnce();
	});

	it("only notifies usernameChanged after login/logout commits and while connected", () => {
		const observedUsers: Array<string | null> = [];
		let notifyMock = vi.fn();
		const LoginBridgeHost = defineComponent({
			setup() {
				const connection = useConnection();
				const app = useAppStore();
				const roomapi = {
					notify: (msg: string) => {
						observedUsers.push(app.user?.username ?? null);
						notifyMock(msg);
					},
				} as unknown as RoomApi;
				useRoomServerBridge({ connection, roomapi });
				return () => null;
			},
		});

		const { connection, appStore } = mountComponent(LoginBridgeHost);
		connection.connected.value = false;
		notifyMock = vi.fn(() => {
			throw new Error("send(): connection is not connected");
		});

		expect(() => appStore.login({ username: "alice", discordLinked: false })).not.toThrow();
		expect(appStore.user?.username).toBe("alice");
		expect(() => appStore.logout()).not.toThrow();
		expect(appStore.user).toBeNull();
		expect(notifyMock).not.toHaveBeenCalled();

		connection.connected.value = true;
		notifyMock = vi.fn();
		appStore.login({ username: "bob", discordLinked: false });
		expect(appStore.user?.username).toBe("bob");
		expect(notifyMock).toHaveBeenCalledOnce();
		expect(notifyMock).toHaveBeenCalledWith("usernameChanged");
		expect(observedUsers).toEqual(["bob"]);
	});
});
