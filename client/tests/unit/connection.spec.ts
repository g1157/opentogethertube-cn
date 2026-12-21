import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OttRoomConnectionReal } from "@/plugins/connection";
import { getServerClockOffsetMs, resetLatencySamples } from "@/util/connection-latency";

const { getNewToken } = vi.hoisted(() => ({
	getNewToken: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/stores/users", () => ({
	useUsersStore: () => ({ getNewToken }),
}));

class TestWebSocket extends EventTarget {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	static sockets: TestWebSocket[] = [];
	readyState = TestWebSocket.CONNECTING;
	send = vi.fn();
	close = vi.fn(() => {
		this.readyState = TestWebSocket.CLOSING;
	});
	constructor(readonly url: string) {
		super();
		TestWebSocket.sockets.push(this);
	}
	open() {
		this.readyState = TestWebSocket.OPEN;
		this.dispatchEvent(new Event("open"));
	}
	message(data: unknown) {
		this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
	}
	finishClose(code = 1006) {
		this.readyState = TestWebSocket.CLOSED;
		this.dispatchEvent(new CloseEvent("close", { code }));
	}
}

describe("room WebSocket recovery", () => {
	let connection: OttRoomConnectionReal;
	beforeEach(() => {
		// The monotonic clock is faked together with the wall clock. With only `Date` faked,
		// every advance looks like a system clock step to the latency estimate, which then
		// asks for a fresh probe — a real reaction, but not the behaviour under test here.
		vi.useFakeTimers({
			toFake: [
				"setTimeout",
				"clearTimeout",
				"setInterval",
				"clearInterval",
				"Date",
				"performance",
			],
		});
		const saved = new Map<string, string>();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => saved.get(key) ?? null,
			setItem: (key: string, value: string) => saved.set(key, value),
			removeItem: (key: string) => saved.delete(key),
			clear: () => saved.clear(),
		});
		vi.spyOn(Math, "random").mockReturnValue(0.5);
		vi.spyOn(console, "info").mockImplementation(() => undefined);
		vi.spyOn(console, "log").mockImplementation(() => undefined);
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		vi.stubGlobal("WebSocket", TestWebSocket);
		TestWebSocket.sockets = [];
		getNewToken.mockReset();
		localStorage.setItem("token", "test-session");
		connection = new OttRoomConnectionReal();
		connection.addMessageHandler("sync", () => undefined);
		resetLatencySamples();
	});
	afterEach(() => {
		connection.disconnect();
		localStorage.clear();
		resetLatencySamples();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	function join() {
		connection.connect("test-room");
		const socket = TestWebSocket.sockets.at(-1)!;
		socket.open();
		socket.message({ action: "sync", name: "test-room" });
		return socket;
	}

	function sentProbes(socket: TestWebSocket): unknown[] {
		return socket.send.mock.calls
			.map(([text]) => JSON.parse(text as string))
			.filter(message => message.action === "ping");
	}

	it("bursts probes once the server shares its clock, and only then", () => {
		const socket = join();
		const onJoin = sentProbes(socket).length;
		// An older server answers without its own clock, so the offset is unknowable and a
		// burst would only be dropped replies nobody can use.
		socket.message({ action: "pong", t0: Date.now() });
		vi.advanceTimersByTime(1000);
		expect(sentProbes(socket)).toHaveLength(onJoin);

		// The first reply with a server time starts the burst: the offset comes from the
		// sample with the smallest round trip, and one probe is the least reliable sample.
		socket.message({ action: "pong", t0: Date.now(), serverTime: Date.now() });
		vi.advanceTimersByTime(250);
		expect(sentProbes(socket)).toHaveLength(onJoin + 1);
		vi.advanceTimersByTime(500);
		expect(sentProbes(socket)).toHaveLength(onJoin + 3);
	});

	it("starts every connection with a fresh clock estimate", () => {
		const socket = join();
		socket.message({ action: "pong", t0: Date.now(), serverTime: Date.now() + 60_000 });
		expect(getServerClockOffsetMs()).toBeCloseTo(60_000, -1);

		// A reconnect may land on another server, so the old offset describes nothing.
		connection.reconnect();
		const second = TestWebSocket.sockets[1];
		second.open();
		second.message({ action: "sync", name: "test-room" });
		expect(getServerClockOffsetMs()).toBeNull();
	});

	it("does not count dropped burst probes as unanswered", () => {
		const socket = join();
		socket.message({ action: "pong", t0: Date.now(), serverTime: Date.now() });
		// Three burst probes go unanswered; that must not look like a dead socket.
		vi.advanceTimersByTime(750);
		expect(connection.connected.value).toBe(true);
		vi.advanceTimersByTime(15000);
		vi.advanceTimersByTime(15000);
		expect(connection.connected.value).toBe(true);
		// Only the periodic probes count, and they run out as they always did.
		vi.advanceTimersByTime(15000);
		expect(connection.connected.value).toBe(false);
	});

	it("authenticates on open and only reports connected after the full room sync", () => {
		const connected = vi.fn();
		connection.addEventHandler("connected", connected);
		connection.connect("test-room");
		const socket = TestWebSocket.sockets[0];
		socket.open();
		expect(socket.send).toHaveBeenCalledWith('{"action":"auth","token":"test-session"}');
		expect(connection.connected.value).toBe(false);
		socket.message({ action: "sync", name: "test-room" });
		expect(connection.connected.value).toBe(true);
		expect(connected).toHaveBeenCalledTimes(1);
		// Answer the periodic probes: an unanswered run is treated as a half-open socket.
		for (let i = 0; i < 4; i++) {
			vi.advanceTimersByTime(15000);
			socket.message({ action: "pong", t0: Date.now() });
		}
		expect(TestWebSocket.sockets).toHaveLength(1);
	});

	it("reconnects a half-open socket whose probes stop being answered", () => {
		const socket = join();
		// The join sends one probe immediately; answer it so the run starts at zero.
		socket.message({ action: "pong", t0: Date.now() });
		vi.advanceTimersByTime(15000);
		vi.advanceTimersByTime(15000);
		vi.advanceTimersByTime(15000);
		expect(connection.connected.value).toBe(false);
		expect(connection.issue.value).toBe("network");
		expect(socket.close).toHaveBeenCalled();
		vi.advanceTimersByTime(1000);
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it("times out a proxy that leaves the upgrade pending, then reconnects", () => {
		connection.connect("test-room");
		const first = TestWebSocket.sockets[0];
		vi.advanceTimersByTime(15000);
		expect(connection.issue.value).toBe("timeout");
		expect(first.close).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1000);
		expect(TestWebSocket.sockets).toHaveLength(2);
		const second = TestWebSocket.sockets[1];
		expect(second.url).toContain("?reconnect=true");
		second.open();
		second.message({ action: "sync", name: "test-room" });
		expect(connection.connected.value).toBe(true);
		expect(connection.issue.value).toBeNull();
	});

	it("also times out a socket that opens but never receives the authenticated room", () => {
		connection.connect("test-room");
		TestWebSocket.sockets[0].open();
		vi.advanceTimersByTime(15000);
		expect(connection.connected.value).toBe(false);
		expect(connection.issue.value).toBe("timeout");
	});

	it("ignores late open, sync, error and terminal close events from a replaced socket", () => {
		const first = join();
		connection.reconnect();
		const second = TestWebSocket.sockets[1];
		second.open();
		second.message({ action: "sync", name: "test-room" });
		first.open();
		first.message({ action: "sync", name: "wrong-room" });
		first.dispatchEvent(new Event("error"));
		first.finishClose(4000);
		expect(connection.active.value).toBe(true);
		expect(connection.connected.value).toBe(true);
		expect(connection.kickReason.value).toBeNull();
		// The auth message, then a latency probe which pings again on its interval.
		expect(second.send).toHaveBeenCalledTimes(2);
		expect(second.send.mock.calls[0][0]).toBe('{"action":"auth","token":"test-session"}');
		const probe = JSON.parse(second.send.mock.calls[1][0]);
		expect(probe.action).toBe("ping");
		expect(typeof probe.t0).toBe("number");
		expect(second.close).not.toHaveBeenCalled();
	});

	it("schedules only one retry when error is followed by close", () => {
		const socket = join();
		socket.dispatchEvent(new Event("error"));
		socket.finishClose();
		expect(connection.issue.value).toBe("network");
		vi.advanceTimersByTime(1000);
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it("disconnects safely while waiting to retry and removes window lifecycle listeners", () => {
		const socket = join();
		socket.finishClose();
		connection.disconnect();
		connection.disconnect();
		window.dispatchEvent(new Event("online"));
		window.dispatchEvent(new Event("offline"));
		document.dispatchEvent(new Event("visibilitychange"));
		vi.advanceTimersByTime(60000);
		expect(connection.active.value).toBe(false);
		expect(connection.connected.value).toBe(false);
		expect(connection.issue.value).toBeNull();
		expect(TestWebSocket.sockets).toHaveLength(1);
	});

	it("retries immediately when the tab comes back to the foreground", () => {
		join().finishClose();
		expect(connection.issue.value).toBe("network");
		// Background tabs throttle timers, so the scheduled retry may still be waiting out its
		// backoff when the viewer returns; they should not have to watch it.
		document.dispatchEvent(new Event("visibilitychange"));
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it.each([
		[true, (socket: TestWebSocket) => socket.message({ action: "pong", t0: Date.now() - 100 })],
		[false, () => undefined],
	] as const)(
		"checks a stale foreground socket twice unless it responds (%s)",
		(alive, respond) => {
			const socket = join();
			const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
			document.dispatchEvent(new Event("visibilitychange"));
			vi.advanceTimersByTime(16000);
			hidden.mockReturnValue(false);
			document.dispatchEvent(new Event("visibilitychange"));
			vi.advanceTimersByTime(5100);
			respond(socket);
			vi.advanceTimersByTime(4900);
			expect(connection.connected.value).toBe(alive);
		},
	);
	it("leaves a healthy connection alone when the tab becomes visible", () => {
		join();
		document.dispatchEvent(new Event("visibilitychange"));
		expect(TestWebSocket.sockets).toHaveLength(1);
	});

	it("does not restart a first connect that is still in flight when the tab becomes visible", () => {
		connection.connect("test-room");
		document.dispatchEvent(new Event("visibilitychange"));
		expect(TestWebSocket.sockets).toHaveLength(1);
		expect(TestWebSocket.sockets[0].url).not.toContain("reconnect=true");
	});

	it("manual retry replaces the pending timer instead of creating overlapping sockets", () => {
		join().finishClose();
		connection.reconnect();
		const second = TestWebSocket.sockets[1];
		second.open();
		second.message({ action: "sync", name: "test-room" });
		vi.advanceTimersByTime(5000);
		expect(TestWebSocket.sockets).toHaveLength(2);
		expect(connection.connected.value).toBe(true);
	});

	it("reconnects immediately when the network comes back", () => {
		join();
		window.dispatchEvent(new Event("offline"));
		expect(connection.connected.value).toBe(false);
		expect(connection.issue.value).toBe("network");
		window.dispatchEvent(new Event("online"));
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it("retries a generic close a limited number of times before showing the kick", () => {
		join().finishClose(4000);
		// A generic close may be transient: keep retrying before giving up.
		expect(connection.active.value).toBe(true);
		expect(connection.kickReason.value).toBeNull();
		vi.advanceTimersByTime(1000);
		expect(TestWebSocket.sockets).toHaveLength(2);
		TestWebSocket.sockets[1].finishClose(4000);
		vi.advanceTimersByTime(3000);
		expect(TestWebSocket.sockets).toHaveLength(3);
		TestWebSocket.sockets[2].finishClose(4000);
		expect(connection.active.value).toBe(false);
		expect(connection.kickReason.value).toBe(4000);
		window.dispatchEvent(new Event("online"));
		vi.advanceTimersByTime(60000);
		expect(TestWebSocket.sockets).toHaveLength(3);
	});

	it("recovers from a 4004 stale token by clearing it, refreshing a guest token, and reconnecting", async () => {
		const socket = join();
		let finishRefresh!: () => void;
		getNewToken.mockReturnValueOnce(
			new Promise(resolve => {
				finishRefresh = () => {
					localStorage.setItem("token", "fresh-guest");
					resolve();
				};
			}),
		);
		socket.finishClose(4004);
		expect(localStorage.getItem("token")).toBeNull();
		expect(connection.active.value).toBe(true);
		expect(connection.kickReason.value).toBeNull();
		expect(getNewToken).toHaveBeenCalledTimes(1);
		finishRefresh();
		await Promise.resolve();
		await Promise.resolve();
		expect(TestWebSocket.sockets).toHaveLength(2);
		const second = TestWebSocket.sockets[1];
		second.open();
		expect(second.send).toHaveBeenCalledWith('{"action":"auth","token":"fresh-guest"}');
		second.message({ action: "sync", name: "test-room" });
		expect(connection.connected.value).toBe(true);
		expect(connection.kickReason.value).toBeNull();
	});

	it("stops retrying after repeated 4004 stale token closes", async () => {
		getNewToken.mockImplementation(async () => {
			localStorage.setItem("token", "fresh-guest");
		});
		join().finishClose(4004);
		await Promise.resolve();
		await Promise.resolve();
		TestWebSocket.sockets[1].open();
		TestWebSocket.sockets[1].finishClose(4004);
		await Promise.resolve();
		await Promise.resolve();
		TestWebSocket.sockets[2].open();
		TestWebSocket.sockets[2].finishClose(4004);
		expect(connection.active.value).toBe(false);
		expect(connection.kickReason.value).toBe(4004);
		expect(TestWebSocket.sockets).toHaveLength(3);
	});

	it("honors an explicit kick and does not reconnect after it", () => {
		join().finishClose(4005);
		expect(connection.active.value).toBe(false);
		expect(connection.kickReason.value).toBe(4005);
		window.dispatchEvent(new Event("online"));
		vi.advanceTimersByTime(60000);
		expect(TestWebSocket.sockets).toHaveLength(1);
	});

	it("caps retry backoff at 30 seconds after many failures", () => {
		const socket = join();
		connection.reconnectAttempts.value = 100;
		socket.finishClose();
		vi.advanceTimersByTime(29999);
		expect(TestWebSocket.sockets).toHaveLength(1);
		vi.advanceTimersByTime(1);
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it("recovers from a WebSocket constructor failure", () => {
		vi.stubGlobal(
			"WebSocket",
			class {
				constructor() {
					throw new Error("blocked");
				}
			},
		);
		connection.connect("test-room");
		expect(connection.issue.value).toBe("network");
		vi.stubGlobal("WebSocket", TestWebSocket);
		vi.advanceTimersByTime(1000);
		expect(TestWebSocket.sockets).toHaveLength(1);
	});

	it("does not reconnect on online or visibilitychange while recovering a missing token", async () => {
		const socket = join();
		let finishRefresh!: () => void;
		getNewToken.mockReturnValueOnce(
			new Promise(resolve => {
				finishRefresh = () => {
					localStorage.setItem("token", "fresh-guest");
					resolve();
				};
			}),
		);
		socket.finishClose(4004);
		expect(TestWebSocket.sockets).toHaveLength(1);

		window.dispatchEvent(new Event("online"));
		document.dispatchEvent(new Event("visibilitychange"));
		expect(TestWebSocket.sockets).toHaveLength(1);

		finishRefresh();
		await Promise.resolve();
		await Promise.resolve();
		expect(TestWebSocket.sockets).toHaveLength(2);
	});

	it("bails out of an in-flight token recovery after disconnect", async () => {
		const socket = join();
		let finishRefresh!: () => void;
		getNewToken.mockReturnValueOnce(
			new Promise(resolve => {
				finishRefresh = () => {
					localStorage.setItem("token", "fresh-guest");
					resolve();
				};
			}),
		);
		socket.finishClose(4004);
		connection.disconnect();

		finishRefresh();
		await Promise.resolve();
		await Promise.resolve();
		expect(TestWebSocket.sockets).toHaveLength(1);
		expect(connection.active.value).toBe(false);
	});

	it("invokes all message and event handlers even when a handler removes itself", () => {
		const calls: string[] = [];
		const selfRemovingMsg = () => {
			calls.push("msg1");
			connection.removeMessageHandler("sync", selfRemovingMsg);
		};
		connection.addMessageHandler("sync", selfRemovingMsg);
		connection.addMessageHandler("sync", () => {
			calls.push("msg2");
		});

		const selfRemovingEvent = () => {
			calls.push("evt1");
			connection.removeEventHandler("connected", selfRemovingEvent);
		};
		connection.addEventHandler("connected", selfRemovingEvent);
		connection.addEventHandler("connected", () => {
			calls.push("evt2");
		});

		const socket = join();
		socket.message({ action: "sync", name: "test-room" });
		expect(calls).toContain("msg1");
		expect(calls).toContain("msg2");
		expect(calls).toContain("evt1");
		expect(calls).toContain("evt2");
	});
});
