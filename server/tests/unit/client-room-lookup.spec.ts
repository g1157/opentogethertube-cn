import { describe, expect, it } from "vitest";
import { DirectClient } from "../../client.js";
import clientmanager, { addClient } from "../../clientmanager.js";
import { ClientNotFoundInRoomException } from "../../exceptions.js";
import type { AuthToken } from "ott-common/models/types.js";

/** Only the surface `DirectClient` touches; no real socket is opened. */
function fakeSocket() {
	return {
		on: () => undefined,
		close: () => undefined,
		ping: () => undefined,
		pong: () => undefined,
		send: () => undefined,
		terminate: () => undefined,
		readyState: 0,
		bufferedAmount: 0,
	};
}

describe("client lookup by token", () => {
	it("finds a member through a differently-cased room name", () => {
		const client = new DirectClient("MyRoom", fakeSocket() as never);
		client.token = "case-token" as AuthToken;
		addClient(client);

		expect(clientmanager.getClientByToken("case-token" as AuthToken, "myroom")).toBe(client);
		expect(() => clientmanager.getClientByToken("case-token" as AuthToken, "other")).toThrow(
			ClientNotFoundInRoomException,
		);
	});
});
