import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import clientmanager, {
	addClient,
	disconnectBlockedUser,
	parseWebsocketConnectionUrl,
	setupBalancerManager,
	sweepDeadClients,
} from "../../clientmanager.js";
import {
	BalancerConnection,
	type BalancerConnectionEventHandlers,
	type BalancerConnectionEvents,
	type MsgM2B,
	balancerManager,
} from "../../balancer.js";
import { BalancerClient, Client, DirectClient } from "../../client.js";
import WebSocket from "ws";
import { OttWebsocketError, type AuthToken } from "ott-common/models/types.js";
import { buildClients } from "../../redisclient.js";
import { type Result, ok } from "ott-common/result.js";
import roommanager from "../../roommanager.js";
import { loadModels } from "../../models/index.js";
import type { Request } from "express";
import { loadConfigFile, conf } from "../../ott-config.js";
import { type M2BInit, UnloadReason, type MsgB2M } from "../../generated.js";
import { RoomRequestType } from "ott-common/models/messages.js";
import tokens, { type SessionInfo } from "../../auth/tokens.js";
import usermanager from "../../usermanager.js";
import type { User } from "../../models/user.js";

class TestClient extends Client {
	sendRawMock = vi.fn();
	kickMock = vi.fn();

	get clientType() {
		return "test";
	}

	sendRaw(msg: string): void {
		this.sendRawMock(msg);
	}

	kick(code: OttWebsocketError): void {
		this.kickMock(code);
		this.emit("disconnect", this);
	}
}

async function authenticate(client: Client, token: string, session: SessionInfo) {
	await tokens.setSessionInfo(token, session);
	await client.auth(token);
}

class BalancerConnectionMock extends BalancerConnection {
	sendMock = vi.fn<(msg: MsgM2B) => void>();
	disconnectMock = vi.fn<() => void>();

	constructor() {
		super();
	}

	send(msg: MsgM2B): Result<void, Error> {
		this.sendMock(msg);
		return ok(undefined);
	}

	disconnect(): Result<void, Error> {
		this.disconnectMock();
		return ok(undefined);
	}

	async emitInit() {
		const init: MsgB2M = {
			type: "init",
			payload: {
				id: this.id,
			},
		};
		this.emit("message", init);
	}

	public emit<E extends BalancerConnectionEvents>(
		event: E,
		...args: Parameters<BalancerConnectionEventHandlers<E>>
	) {
		super.emit(event, ...args);
	}
}

describe("ClientManager", () => {
	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
		await clientmanager.setup();
	});

	beforeEach(async () => {
		await roommanager.createRoom({
			name: "foo",
			isTemporary: true,
		});
	});

	afterEach(async () => {
		await roommanager.unloadRoom("foo", UnloadReason.Admin);
	});

	it.each([
		["/api/room/foo", "foo"],
		["/api/room/foo/", "foo"],
		["/api/room/foo/bar", "foo"],
		["/api/room/foo?reconnect=true", "foo"],
		["/api/room/%E5%91%A8%E6%9C%AB%E8%A7%82%E5%BD%B1", "周末观影"],
	])(`should parse room name from %s`, (path, roomName) => {
		const got = parseWebsocketConnectionUrl({ url: path, headers: {} } as Request);
		expect(got).toEqual(roomName);
	});

	it.each([
		["/base", "/api/room/foo", "foo"],
		["/base", "/api/room/foo/", "foo"],
		["/base", "/api/room/foo/bar", "foo"],
		["/base", "/api/room/foo?reconnect=true", "foo"],
		["/base/base2", "/api/room/foo", "foo"],
		["/base/base2", "/api/room/foo/", "foo"],
		["/base/base2", "/api/room/foo/bar", "foo"],
		["/base/base2", "/api/room/foo?reconnect=true", "foo"],
	])(`should parse room name when base url is %s from %s`, (baseurl, path, roomName) => {
		conf.set("base_url", baseurl);
		const got = parseWebsocketConnectionUrl({ url: baseurl + path, headers: {} } as Request);
		expect(got).toEqual(roomName);
		conf.set("base_url", "/");
	});

	it("should add clients", () => {
		const client = new TestClient("foo");
		clientmanager.addClient(client);
		expect(clientmanager.getClient(client.id)).toBe(client);
	});

	it("should find a client when room name casing differs", () => {
		const client = new TestClient("Foo");
		client.token = "case-token" as AuthToken;
		clientmanager.addClient(client);

		expect(clientmanager.getClientByToken("case-token" as AuthToken, "foo")).toBe(client);
		client.emit("disconnect", client);
	});

	it("should add clients to roomJoins when they auth", async () => {
		const client = new TestClient("foo");
		clientmanager.addClient(client);
		await authenticate(client, "token", { isLoggedIn: false, username: "foo" });
		await new Promise(resolve => setTimeout(resolve, 100));
		const joins = clientmanager.getClientsInRoom("foo");
		expect(joins).toHaveLength(1);
	});

	it("should remove clients when they disconnect", () => {
		const client = new TestClient("foo");
		clientmanager.addClient(client);
		client.emit("disconnect", client);
		expect(clientmanager.getClient(client.id)).toBeUndefined();
	});

	it("should remove clients from roomJoins when they disconnect", async () => {
		const client = new TestClient("foo");
		clientmanager.addClient(client);
		await authenticate(client, "token", { isLoggedIn: false, username: "foo" });
		await new Promise(resolve => setTimeout(resolve, 100));
		const joins = clientmanager.getClientsInRoom("foo");
		expect(joins).toHaveLength(1);

		client.emit("disconnect", client);
		const joins2 = clientmanager.getClientsInRoom("foo");
		expect(joins2).toHaveLength(0);
	});

	it("should name an over-long chat message so the client can explain it", async () => {
		const client = new TestClient("foo");
		clientmanager.addClient(client);
		await authenticate(client, "token", { isLoggedIn: false, username: "foo" });
		await new Promise(resolve => setTimeout(resolve, 100));

		client.emit("message", client, {
			action: "req",
			request: { type: RoomRequestType.ChatRequest, text: "长".repeat(301) },
		});
		await new Promise(resolve => setTimeout(resolve, 0));

		const sent = client.sendRawMock.mock.calls.map(call => JSON.parse(call[0] as string));
		const error = sent.find(msg => msg.action === "error");
		// A bare Error would give the client only its generic fallback message.
		expect(error?.name).toBe("LengthOutOfRangeException");
	});

	it("kicks a blocked user only from rooms owned by the blocker", async () => {
		const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const owner = await usermanager.registerUser({
			email: null,
			username: `block-owner-${suffix}`,
			password: "test1234",
		});
		const blockedUser = await usermanager.registerUser({
			email: null,
			username: `blocked-user-${suffix}`,
			password: "test1234",
		});
		const bystanderUser = await usermanager.registerUser({
			email: null,
			username: `bystander-user-${suffix}`,
			password: "test1234",
		});
		const room = (await roommanager.getRoom("foo")).unwrap();
		room.owner = owner;
		const blocked = new TestClient("foo");
		const bystander = new TestClient("foo");
		clientmanager.addClient(blocked);
		clientmanager.addClient(bystander);
		try {
			await authenticate(blocked, "blocked-token", {
				isLoggedIn: true,
				user_id: blockedUser.id,
			});
			await authenticate(bystander, "bystander-token", {
				isLoggedIn: true,
				user_id: bystanderUser.id,
			});
			await vi.waitFor(() => expect(clientmanager.getClientsInRoom("foo")).toHaveLength(2));

			disconnectBlockedUser(owner.id, blockedUser.id);

			expect(blocked.kickMock).toHaveBeenCalledWith(OttWebsocketError.ROOM_NOT_FOUND);
			expect(bystander.kickMock).not.toHaveBeenCalled();
			expect(clientmanager.getClientsInRoom("foo").map(client => client.id)).toEqual([
				bystander.id,
			]);
		} finally {
			blocked.kick(OttWebsocketError.AWAY);
			bystander.kick(OttWebsocketError.AWAY);
			await owner.destroy();
			await blockedUser.destroy();
			await bystanderUser.destroy();
		}
	});

	it("should disconnect all clients when a balancer disconnects", async () => {
		const mockBalancerCon = new BalancerConnectionMock();
		balancerManager.addBalancerConnection(mockBalancerCon);
		await mockBalancerCon.emitInit();
		const client = new BalancerClient("foo", "foo", mockBalancerCon);
		clientmanager.addClient(client);
		await authenticate(client, "token", { isLoggedIn: false, username: "foo" });
		await new Promise(resolve => setTimeout(resolve, 100));
		const joins = clientmanager.getClientsInRoom("foo");
		expect(joins).toHaveLength(1);

		mockBalancerCon.emit("disconnect", 1000, "reason");

		expect(clientmanager.getClient(client.id)).toBeUndefined();
		const joins2 = clientmanager.getClientsInRoom("foo");
		expect(joins2).toHaveLength(0);
	});

	it("should disconnect only clients that were from the balancer when a balancer disconnects", async () => {
		const mockBalancerCon = new BalancerConnectionMock();
		const mockBalancerCon2 = new BalancerConnectionMock();
		balancerManager.addBalancerConnection(mockBalancerCon);
		await mockBalancerCon.emitInit();
		balancerManager.addBalancerConnection(mockBalancerCon2);
		await mockBalancerCon2.emitInit();
		const client1 = new BalancerClient("foo", "foo1", mockBalancerCon);
		const client2 = new BalancerClient("foo", "foo2", mockBalancerCon);
		const client3 = new TestClient("foo");
		const client4 = new BalancerClient("foo", "bar", mockBalancerCon2);
		const client5 = new BalancerClient("foo", "foo2", mockBalancerCon);
		const clients = [client1, client2, client3, client4, client5];
		for (const [i, client] of clients.entries()) {
			clientmanager.addClient(client);
			await authenticate(client, `token${i}`, { isLoggedIn: false, username: `foo${i}` });
		}
		await new Promise(resolve => setTimeout(resolve, 100));
		const joins = clientmanager.getClientsInRoom("foo");
		expect(joins).toHaveLength(5);

		mockBalancerCon.emit("disconnect", 1000, "reason");

		expect(clientmanager.getClient(client1.id)).toBeUndefined();
		expect(clientmanager.getClient(client2.id)).toBeUndefined();
		expect(clientmanager.getClient(client3.id)).toBeDefined();
		expect(clientmanager.getClient(client4.id)).toBeDefined();
		expect(clientmanager.getClient(client5.id)).toBeUndefined();

		const joins2 = clientmanager.getClientsInRoom("foo");
		expect(joins2).toHaveLength(2);
	});
});

describe("BalancerManager", () => {
	beforeEach(() => {
		balancerManager.balancerConnections.splice(0, balancerManager.balancerConnections.length);
		setupBalancerManager();
	});

	afterEach(() => {
		balancerManager.clearListeners();
	});

	it("should remove the correct balancer from the list when it disconnects", async () => {
		const con1 = new BalancerConnectionMock();
		const con2 = new BalancerConnectionMock();
		const con3 = new BalancerConnectionMock();

		balancerManager.addBalancerConnection(con1);
		await con1.emitInit();
		balancerManager.addBalancerConnection(con2);
		await con2.emitInit();
		balancerManager.addBalancerConnection(con3);
		await con3.emitInit();

		expect(balancerManager.balancerConnections).toHaveLength(3);

		con2.emit("disconnect", 1000, "reason");

		expect(balancerManager.balancerConnections).toHaveLength(2);
		expect(balancerManager.balancerConnections).not.toContain(con2);
	});

	it("should not add balancers before they send the init message", async () => {
		const con1 = new BalancerConnectionMock();

		balancerManager.addBalancerConnection(con1);
		expect(balancerManager.balancerConnections).toHaveLength(0);
		await con1.emitInit();
		expect(balancerManager.balancerConnections).toHaveLength(1);
	});

	it("should send the same ID to each connection", () => {
		const mock1 = new BalancerConnectionMock();
		const mock2 = new BalancerConnectionMock();

		balancerManager.addBalancerConnection(mock1);
		balancerManager.addBalancerConnection(mock2);

		const id1 = (mock1.sendMock.mock.calls[0][0].payload as M2BInit).id;
		const id2 = (mock2.sendMock.mock.calls[0][0].payload as M2BInit).id;

		expect(id1).toBeDefined();
		expect(id2).toBeDefined();
		expect(id1).toEqual(id2);
	});

	it("should unload rooms when a balancer tells it to", async () => {
		const mock = new BalancerConnectionMock();
		await Promise.all([balancerManager.addBalancerConnection(mock), mock.emitInit()]);

		await roommanager.createRoom({
			name: "foo",
			isTemporary: true,
		});
		expect((await roommanager.getRoom("foo", { mustAlreadyBeLoaded: true })).ok).toEqual(true);
		mock.emit("message", {
			type: "unload",
			payload: {
				room: "foo",
			},
		});
		await new Promise(resolve => setTimeout(resolve, 100));
		expect((await roommanager.getRoom("foo", { mustAlreadyBeLoaded: true })).ok).toEqual(false);
	});
});

describe("dead connection sweep", () => {
	it("terminates a direct socket that stops answering pings", async () => {
		const handlers = new Map<string, (...args: unknown[]) => void>();
		const socket = {
			readyState: WebSocket.OPEN,
			on: (event: string, handler: (...args: unknown[]) => void) => {
				handlers.set(event, handler);
			},
			ping: vi.fn(),
			terminate: vi.fn(),
			close: vi.fn(),
			send: vi.fn(),
		} as unknown as WebSocket;
		const client = new DirectClient("sweep-room", socket);
		addClient(client);

		try {
			// The first sweep arms the check and pings; a socket that stays silent is reaped by
			// the next one, so an abandoned connection cannot keep its user in the room.
			sweepDeadClients();
			expect(socket.ping).toHaveBeenCalledOnce();
			expect(socket.terminate).not.toHaveBeenCalled();

			sweepDeadClients();
			expect(socket.terminate).toHaveBeenCalledOnce();

			// A pong revives the socket: a reply still in flight is not a dead peer.
			handlers.get("pong")?.();
			expect(client.isAlive).toBe(true);
		} finally {
			handlers.get("close")?.();
			await new Promise(resolve => setTimeout(resolve, 0));
		}
	});
});
