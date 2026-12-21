import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import clientmanager from "../../clientmanager.js";
import { Client } from "../../client.js";
import { clientMessageSchema } from "../../ws-schemas.js";
import { QUIET_REACTIONS } from "ott-common/models/messages.js";
import { OttWebsocketError } from "ott-common/models/types.js";
import { buildClients } from "../../redisclient.js";
import roommanager from "../../roommanager.js";
import { loadModels } from "../../models/index.js";
import { loadConfigFile } from "../../ott-config.js";
import { UnloadReason } from "../../generated.js";
import tokens, { type SessionInfo } from "../../auth/tokens.js";

class TestClient extends Client {
	sendRawMock = vi.fn<(msg: string) => void>();
	kickMock = vi.fn<(code: OttWebsocketError) => void>();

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

function sentMessages(client: TestClient): Record<string, unknown>[] {
	return client.sendRawMock.mock.calls.map(
		call => JSON.parse(call[0]) as Record<string, unknown>,
	);
}

describe("quiet reaction schema", () => {
	it.each(QUIET_REACTIONS)("accepts valid reaction %s", reaction => {
		const parsed = clientMessageSchema.safeParse({
			action: "reaction",
			reaction,
		});
		expect(parsed).toEqual({
			success: true,
			data: { action: "reaction", reaction },
		});
	});

	it.each([
		["unknown reaction", { action: "reaction", reaction: "angry" }],
		["missing reaction", { action: "reaction" }],
		["non-string reaction", { action: "reaction", reaction: 123 }],
		["null reaction", { action: "reaction", reaction: null }],
		["empty string reaction", { action: "reaction", reaction: "" }],
	])("rejects %s", (_label, payload) => {
		const parsed = clientMessageSchema.safeParse(payload);
		expect(parsed.success).toBe(false);
	});
});

describe("ClientManager quiet reactions", () => {
	const roomName = "quiet-reaction-room";

	beforeAll(async () => {
		loadConfigFile();
		loadModels();
		await buildClients();
		await clientmanager.setup();
	});

	beforeEach(async () => {
		await roommanager.createRoom({
			name: roomName,
			isTemporary: true,
		});
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		await roommanager.unloadRoom(roomName, UnloadReason.Admin);
	});

	it("broadcasts reaction to room peers without persisting chat or calling processRequest", async () => {
		const sender = new TestClient(roomName);
		const peer = new TestClient(roomName);
		clientmanager.addClient(sender);
		clientmanager.addClient(peer);
		try {
			await authenticate(sender, "reaction-sender-token", {
				isLoggedIn: false,
				username: "Alice",
			});
			await authenticate(peer, "reaction-peer-token", {
				isLoggedIn: false,
				username: "Bob",
			});
			await vi.waitFor(() =>
				expect(clientmanager.getClientsInRoom(roomName)).toHaveLength(2),
			);

			const room = (
				await roommanager.getRoom(roomName, { mustAlreadyBeLoaded: true })
			).unwrap();
			const processRequestSpy = vi.spyOn(room, "processRequest");
			const processUnauthorizedSpy = vi.spyOn(room, "processUnauthorizedRequest");
			const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);

			sender.sendRawMock.mockClear();
			peer.sendRawMock.mockClear();

			sender.emit("message", sender, { action: "reaction", reaction: "heart" });
			await new Promise(resolve => setTimeout(resolve, 30));

			const expectedPayload = {
				action: "reaction",
				from: { id: sender.id, name: "Alice" },
				reaction: "heart",
				timestamp: 1_700_000_000_000,
			};
			expect(sentMessages(peer)).toContainEqual(expectedPayload);
			expect(sentMessages(sender)).toContainEqual(expectedPayload);
			expect(sentMessages(peer).some(msg => msg.action === "chat")).toBe(false);
			expect(sentMessages(sender).some(msg => msg.action === "error")).toBe(false);
			expect(sender.kickMock).not.toHaveBeenCalled();
			expect(processRequestSpy).not.toHaveBeenCalled();
			expect(processUnauthorizedSpy).not.toHaveBeenCalled();
			nowSpy.mockRestore();
		} finally {
			sender.kick(OttWebsocketError.AWAY);
			peer.kick(OttWebsocketError.AWAY);
		}
	});

	it("throttles bursts within 800ms silently and allows reactions again after cooldown", async () => {
		const sender = new TestClient(roomName);
		const peer = new TestClient(roomName);
		clientmanager.addClient(sender);
		clientmanager.addClient(peer);
		try {
			await authenticate(sender, "throttle-sender-token", {
				isLoggedIn: false,
				username: "Alice",
			});
			await authenticate(peer, "throttle-peer-token", {
				isLoggedIn: false,
				username: "Bob",
			});
			await vi.waitFor(() =>
				expect(clientmanager.getClientsInRoom(roomName)).toHaveLength(2),
			);

			let currentTime = 1_700_000_010_000;
			vi.spyOn(Date, "now").mockImplementation(() => currentTime);
			sender.sendRawMock.mockClear();
			peer.sendRawMock.mockClear();

			sender.emit("message", sender, { action: "reaction", reaction: "clap" });
			await new Promise(resolve => setTimeout(resolve, 30));
			expect(sentMessages(peer).filter(msg => msg.action === "reaction")).toHaveLength(1);

			// Burst inside the 800ms cooldown window must be dropped silently.
			currentTime += 400;
			sender.emit("message", sender, { action: "reaction", reaction: "wow" });
			currentTime += 399;
			sender.emit("message", sender, { action: "reaction", reaction: "laugh" });
			await new Promise(resolve => setTimeout(resolve, 30));

			expect(sentMessages(peer).filter(msg => msg.action === "reaction")).toHaveLength(1);
			expect(sentMessages(sender).some(msg => msg.action === "error")).toBe(false);
			expect(sender.kickMock).not.toHaveBeenCalled();

			// At >= 800ms elapsed, the next reaction is broadcast again.
			currentTime += 1;
			sender.emit("message", sender, { action: "reaction", reaction: "popcorn" });
			await new Promise(resolve => setTimeout(resolve, 30));
			expect(sentMessages(peer).filter(msg => msg.action === "reaction")).toHaveLength(2);

			const reactions = sentMessages(peer).filter(msg => msg.action === "reaction");
			expect(reactions[0]).toMatchObject({ reaction: "clap" });
			expect(reactions[1]).toMatchObject({ reaction: "popcorn" });
		} finally {
			sender.kick(OttWebsocketError.AWAY);
			peer.kick(OttWebsocketError.AWAY);
		}
	});
});
