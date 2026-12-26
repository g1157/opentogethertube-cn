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
	validateB2M,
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
import { type ClientMessage, RoomRequestType } from "ott-common/models/messages.js";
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

interface SentRoomMessage {
	clientId: string | undefined;
	payload: Record<string, unknown>;
}

function sentRoomMessages(conn: BalancerConnectionMock): SentRoomMessage[] {
	return conn.sendMock.mock.calls.flatMap(([msg]) => {
		if (msg.type !== "room_msg") {
			return [];
		}
		const payload = msg.payload.payload as Record<string, unknown> | null;
		if (!payload || typeof payload !== "object") {
			return [];
		}
		return [{ clientId: msg.payload.client_id, payload }];
	});
}

async function joinBalancerClient(
	conn: BalancerConnectionMock,
	room: string,
	clientId: string,
	token: AuthToken,
	username: string,
): Promise<BalancerClient> {
	await tokens.setSessionInfo(token, { isLoggedIn: false, username });
	conn.emit("message", {
		type: "join",
		payload: { room, client: clientId, token },
	});
	await vi.waitFor(() => {
		expect(clientmanager.getClient(clientId)).toBeInstanceOf(BalancerClient);
		expect(clientmanager.getClientsInRoom(room).some(client => client.id === clientId)).toBe(
			true,
		);
	});
	return clientmanager.getClient(clientId) as BalancerClient;
}

function sendClientMessage(client: BalancerClient, msg: ClientMessage) {
	client.receiveMessage(msg);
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

	it("should honor reconnect from balancer join messages", async () => {
		const mockBalancerCon = new BalancerConnectionMock();
		balancerManager.addBalancerConnection(mockBalancerCon);
		await mockBalancerCon.emitInit();
		const token = "bal-join-reconnect-token" as AuthToken;
		await tokens.setSessionInfo(token, { isLoggedIn: false, username: "ReconnectUser" });
		const ids = ["reconnect-client", "plain-client", "default-client"];
		const findClient = (id: string) =>
			clientmanager.getClientsInRoom("foo").find(client => client.id === id);
		try {
			mockBalancerCon.emit("message", {
				type: "join",
				payload: { room: "foo", client: ids[0], token, reconnect: true },
			});
			await vi.waitFor(() => {
				const client = findClient(ids[0]);
				expect(client).toBeDefined();
				expect(client?.isReconnect).toBe(true);
			});

			mockBalancerCon.emit("message", {
				type: "join",
				payload: { room: "foo", client: ids[1], token, reconnect: false },
			});
			await vi.waitFor(() => {
				const client = findClient(ids[1]);
				expect(client).toBeDefined();
				expect(client?.isReconnect).toBe(false);
			});

			mockBalancerCon.emit("message", {
				type: "join",
				payload: { room: "foo", client: ids[2], token },
			});
			await vi.waitFor(() => {
				const client = findClient(ids[2]);
				expect(client).toBeDefined();
				expect(client?.isReconnect).toBe(false);
			});
		} finally {
			for (const id of ids) {
				clientmanager.getClient(id)?.kick(OttWebsocketError.AWAY);
			}
			await new Promise(resolve => setTimeout(resolve, 0));
			const index = balancerManager.balancerConnections.indexOf(mockBalancerCon);
			if (index !== -1) {
				balancerManager.balancerConnections.splice(index, 1);
			}
		}
	});

	it("routes notes, chat, diagnostics, reactions and reauth through balancer clients", async () => {
		const mockBalancerCon = new BalancerConnectionMock();
		balancerManager.addBalancerConnection(mockBalancerCon);
		await mockBalancerCon.emitInit();
		const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const id1 = `bal-route-1-${suffix}`;
		const id2 = `bal-route-2-${suffix}`;
		const token1 = `bal-token-1-${suffix}`;
		const token2 = `bal-token-2-${suffix}`;
		const newToken = `bal-token-1-new-${suffix}`;
		let client1: BalancerClient | undefined;
		try {
			client1 = await joinBalancerClient(
				mockBalancerCon,
				"foo",
				id1,
				token1,
				`BalancerUser1-${suffix}`,
			);
			await vi.waitFor(() => {
				const notes = sentRoomMessages(mockBalancerCon).find(
					entry => entry.clientId === id1 && entry.payload.action === "notes",
				);
				expect(notes).toBeDefined();
				expect(Array.isArray(notes?.payload.notes)).toBe(true);
			});

			sendClientMessage(client1, {
				action: "req",
				request: { type: RoomRequestType.ChatRequest, text: "balancer chat line" },
			});
			await vi.waitFor(() => {
				expect(
					sentRoomMessages(mockBalancerCon).some(
						entry =>
							entry.payload.action === "chat" &&
							entry.payload.text === "balancer chat line",
					),
				).toBe(true);
			});

			await joinBalancerClient(
				mockBalancerCon,
				"foo",
				id2,
				token2,
				`BalancerUser2-${suffix}`,
			);
			await vi.waitFor(() => {
				const history = sentRoomMessages(mockBalancerCon).find(
					entry => entry.clientId === id2 && entry.payload.action === "chat-history",
				);
				const messages = history?.payload.messages as Array<{ text?: string }> | undefined;
				expect(messages?.some(message => message.text === "balancer chat line")).toBe(true);
			});

			sendClientMessage(client1, {
				action: "diagnostics",
				diagnostics: { sampledAt: 123456789 },
			});
			const room = (await roommanager.getRoom("foo")).unwrap();
			await vi.waitFor(() => {
				expect(room.getUser(id1)?.diagnostics?.sampledAt).toBe(123456789);
			});

			sendClientMessage(client1, { action: "reaction", reaction: "heart" });
			await vi.waitFor(() => {
				expect(
					sentRoomMessages(mockBalancerCon).some(
						entry =>
							entry.payload.action === "reaction" &&
							entry.payload.reaction === "heart" &&
							(entry.payload.from as { id?: string } | undefined)?.id === id1,
					),
				).toBe(true);
			});

			const renamed = `BalancerUser1Renamed-${suffix}`;
			await tokens.setSessionInfo(newToken, { isLoggedIn: false, username: renamed });
			const syncsBefore = sentRoomMessages(mockBalancerCon).filter(
				entry => entry.clientId === id1 && entry.payload.action === "sync",
			).length;
			sendClientMessage(client1, { action: "reauthenticate", token: newToken });
			await vi.waitFor(() => {
				expect(client1?.token).toBe(newToken);
				expect(client1?.session?.isLoggedIn).toBe(false);
				if (client1?.session && !client1.session.isLoggedIn) {
					expect(client1.session.username).toBe(renamed);
				}
				expect(room.getUser(id1)?.username).toBe(renamed);
				const syncs = sentRoomMessages(mockBalancerCon).filter(
					entry => entry.clientId === id1 && entry.payload.action === "sync",
				).length;
				expect(syncs).toBeGreaterThan(syncsBefore);
			});
		} finally {
			for (const id of [id1, id2]) {
				clientmanager.getClient(id)?.kick(OttWebsocketError.AWAY);
			}
			await new Promise(resolve => setTimeout(resolve, 0));
			const index = balancerManager.balancerConnections.indexOf(mockBalancerCon);
			if (index !== -1) {
				balancerManager.balancerConnections.splice(index, 1);
			}
		}
	});

	it("routes voice presence and signals through balancer clients", async () => {
		const previousVoice = conf.get("voice.enabled");
		conf.set("voice.enabled", true);
		const mockBalancerCon = new BalancerConnectionMock();
		balancerManager.addBalancerConnection(mockBalancerCon);
		await mockBalancerCon.emitInit();
		const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const idA = `bal-voice-a-${suffix}`;
		const idB = `bal-voice-b-${suffix}`;
		const tokenA = `bal-voice-token-a-${suffix}`;
		const tokenB = `bal-voice-token-b-${suffix}`;
		try {
			const clientA = await joinBalancerClient(
				mockBalancerCon,
				"foo",
				idA,
				tokenA,
				`VoiceUserA-${suffix}`,
			);
			const clientB = await joinBalancerClient(
				mockBalancerCon,
				"foo",
				idB,
				tokenB,
				`VoiceUserB-${suffix}`,
			);

			sendClientMessage(clientA, { action: "voice", joined: true });
			await vi.waitFor(() => {
				expect(
					sentRoomMessages(mockBalancerCon).some(entry => {
						if (entry.payload.action !== "voice") {
							return false;
						}
						const participants = entry.payload.participants as string[] | undefined;
						return participants?.includes(idA) ?? false;
					}),
				).toBe(true);
			});

			sendClientMessage(clientB, { action: "voice", joined: true });
			await vi.waitFor(() => {
				expect(
					sentRoomMessages(mockBalancerCon).some(entry => {
						if (entry.payload.action !== "voice") {
							return false;
						}
						const participants = entry.payload.participants as string[] | undefined;
						return participants?.includes(idA) === true && participants.includes(idB);
					}),
				).toBe(true);
			});

			sendClientMessage(clientA, {
				action: "signal",
				to: idB,
				signal: { kind: "offer", sdp: "v=0" },
			});
			await vi.waitFor(() => {
				const signal = sentRoomMessages(mockBalancerCon).find(
					entry =>
						entry.clientId === idB &&
						entry.payload.action === "signal" &&
						entry.payload.from === idA,
				);
				expect(signal).toBeDefined();
				expect(signal?.payload.signal).toEqual({ kind: "offer", sdp: "v=0" });
			});
		} finally {
			for (const id of [idA, idB]) {
				clientmanager.getClient(id)?.kick(OttWebsocketError.AWAY);
			}
			conf.set("voice.enabled", previousVoice);
			await new Promise(resolve => setTimeout(resolve, 0));
			const index = balancerManager.balancerConnections.indexOf(mockBalancerCon);
			if (index !== -1) {
				balancerManager.balancerConnections.splice(index, 1);
			}
		}
	});
});

describe("balancer join protocol", () => {
	it.each([true, false, undefined])("accepts reconnect=%s", reconnect => {
		expect(
			validateB2M({
				type: "join",
				payload: {
					room: "foo",
					client: "client-id",
					token: "token",
					...(reconnect === undefined ? {} : { reconnect }),
				},
			}),
		).toBe(true);
	});

	it("rejects join payloads with invalid reconnect or missing token", () => {
		expect(
			validateB2M({
				type: "join",
				payload: { room: "foo", client: "client-id", token: "token", reconnect: "true" },
			}),
		).toBe(false);
		expect(
			validateB2M({
				type: "join",
				payload: { room: "foo", client: "client-id", token: "token", reconnect: 1 },
			}),
		).toBe(false);
		expect(
			validateB2M({
				type: "join",
				payload: { room: "foo", client: "client-id" },
			}),
		).toBe(false);
	});

	it("forwards 4006 kick close code and leaves the client", () => {
		const con = new BalancerConnectionMock();
		const client = new BalancerClient("foo", "kick-client", con);
		const disconnect = vi.fn();
		client.on("disconnect", disconnect);

		client.kick(OttWebsocketError.ROOM_PASSWORD_REQUIRED);

		expect(con.sendMock).toHaveBeenCalledWith({
			type: "kick",
			payload: { client_id: "kick-client", reason: 4006 },
		});
		expect(disconnect).toHaveBeenCalledOnce();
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
