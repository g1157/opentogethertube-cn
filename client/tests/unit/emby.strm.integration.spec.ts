/**
 * End-to-end check for `.strm` items, over a real socket.
 *
 * Every other Emby spec stubs `fetch`, which would happily agree with any assumption this
 * module makes about a strm pointer. Here a stand-in Emby server is actually started on
 * 127.0.0.1: it answers the real login / library / PlaybackInfo calls, and its
 * `/Videos/{id}/stream.strm` endpoint answers `302` the way Emby redirects to the URL inside
 * the pointer file. The test then fetches the URL the module picked and requires the bytes of
 * the real file at the end of the redirect chain.
 *
 * The regression it pins: a strm item used to be classified from the literal string "strm",
 * found in no MIME table, and reported as "the browser cannot play this" without a single
 * request — even though the pointer resolved to an MP4.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	authenticateEmby,
	embyItemToVideoAdd,
	getEmbyPlaybackInfo,
	listEmbyItems,
	pickPlayableEmbySource,
	summarizeEmbyItemMedia,
	summarizeEmbyPlaybackMedia,
	UNVERIFIED_DIRECT_MIME,
} from "@/util/emby";

/**
 * jsdom installs its own `AbortController`, while `fetch` under Vitest is Node's (undici),
 * which rejects a `signal` from a foreign realm: "Expected signal to be an instance of
 * AbortSignal". Dropping the signal keeps the request on a real socket; the timeout path
 * itself is covered by the fetch-stubbed specs, which never hit this mismatch.
 */
const socketFetch: typeof fetch = (input, init) => {
	const { signal: _signal, ...rest } = init ?? {};
	return fetch(input, rest);
};

const TOKEN = "strm-token";
const USER_ID = "user-1";
const ITEM_ID = "strm-item-1";

/** ISO base-media `ftyp` box: enough for a byte comparison, no decoding involved. */
const MP4_BYTES = Buffer.from([
	0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
	0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x00, 0x00, 0x00, 0x08, 0x66, 0x72, 0x65, 0x65,
]);

const requests: string[] = [];
let server: http.Server;
let baseUrl: string;

function json(response: http.ServerResponse, body: unknown, status = 200) {
	const payload = JSON.stringify(body);
	response.writeHead(status, {
		"Content-Type": "application/json",
		"Content-Length": Buffer.byteLength(payload),
		"Access-Control-Allow-Origin": "*",
	});
	response.end(payload);
}

describe("a shared Emby whose library is built from .strm pointers", () => {
	beforeAll(async () => {
		server = http.createServer((request, response) => {
			const url = new URL(request.url ?? "/", "http://127.0.0.1");
			requests.push(`${request.method} ${url.pathname}`);

			if (url.pathname === "/Users/AuthenticateByName") {
				json(response, { AccessToken: TOKEN, User: { Id: USER_ID, Name: "alice" } });
				return;
			}
			if (url.pathname === "/System/Info/Public") {
				json(response, { ServerName: "Shared" });
				return;
			}
			if (url.pathname === `/Users/${USER_ID}/Views`) {
				json(response, { Items: [{ Id: "view-1", Name: "Movies" }] });
				return;
			}
			if (url.pathname === `/Users/${USER_ID}/Items`) {
				json(response, {
					Items: [
						{ Id: ITEM_ID, Name: "Pointer Movie", Type: "Movie", Container: "strm" },
					],
					TotalRecordCount: 1,
				});
				return;
			}
			if (url.pathname === `/Items/${ITEM_ID}/PlaybackInfo`) {
				// Exactly what a shared Emby hands out with transcoding disabled: the pointer file
				// and nothing else. No TranscodingUrl, no MediaStreams, no real container.
				json(response, {
					MediaSources: [
						{
							Id: "ms-1",
							Container: "strm",
							SupportsDirectPlay: true,
							DirectStreamUrl: `/Videos/${ITEM_ID}/stream.strm?Static=true&api_key=${TOKEN}`,
							RunTimeTicks: 72_000_000_000,
						},
					],
				});
				return;
			}
			if (url.pathname === `/Videos/${ITEM_ID}/stream.strm`) {
				// Emby answers the pointer with a redirect to whatever the .strm file contains.
				response.writeHead(302, {
					Location: "/media/pointer-target.mp4",
					"Access-Control-Allow-Origin": "*",
				});
				response.end();
				return;
			}
			if (url.pathname === "/media/pointer-target.mp4") {
				response.writeHead(200, {
					"Content-Type": "video/mp4",
					"Content-Length": MP4_BYTES.length,
					"Access-Control-Allow-Origin": "*",
				});
				response.end(MP4_BYTES);
				return;
			}
			json(response, { Message: `unexpected ${url.pathname}` }, 404);
		});
		await new Promise<void>(resolve => {
			server.listen(0, "127.0.0.1", resolve);
		});
		const address = server.address() as AddressInfo;
		baseUrl = `http://127.0.0.1:${address.port}`;
	});

	afterAll(async () => {
		await new Promise<void>(resolve => {
			server.close(() => resolve());
		});
	});

	it("classifies a strm pointer as a direct attempt and the redirect chain yields the real file", async () => {
		const auth = await authenticateEmby(baseUrl, "alice", "secret", "ott-test-device", {
			fetchImpl: socketFetch,
		});
		expect(auth.token).toBe(TOKEN);

		const library = await listEmbyItems(
			baseUrl,
			auth.token,
			auth.userId,
			{ parentId: "view-1" },
			{ fetchImpl: socketFetch },
		);
		expect(library.items).toHaveLength(1);
		const item = library.items[0];
		expect(item.Container).toBe("strm");
		// A tile can only guess before PlaybackInfo: the container says nothing about the bytes.
		expect(summarizeEmbyItemMedia(item)?.status).toBe("unknown");

		const playback = await getEmbyPlaybackInfo(baseUrl, auth.token, auth.userId, item.Id, {
			fetchImpl: socketFetch,
		});
		const result = pickPlayableEmbySource(baseUrl, playback, item);

		expect(result.source).toMatchObject({
			service: "direct",
			mime: UNVERIFIED_DIRECT_MIME,
			unverified: true,
			url: `${baseUrl}/Videos/${ITEM_ID}/stream.strm?Static=true&api_key=${TOKEN}`,
		});
		const summary = summarizeEmbyPlaybackMedia(item, playback, result);
		expect(summary.status).toBe("direct-unverified");
		expect(summary.estimated).toBe(false);

		// The point of the change: the player can ask for this URL and get media back.
		const media = await socketFetch(result.source!.url);
		expect(media.status).toBe(200);
		expect(media.url).toBe(`${baseUrl}/media/pointer-target.mp4`);
		const body = Buffer.from(await media.arrayBuffer());
		expect(body.equals(MP4_BYTES)).toBe(true);
		expect(requests).toContain(`GET /Videos/${ITEM_ID}/stream.strm`);

		// What the room receives is the same URL and a MIME the server's `video/*` guard accepts.
		const video = embyItemToVideoAdd({
			server: baseUrl,
			serverName: "Shared",
			token: auth.token,
			item,
			source: result.source!,
		});
		expect(video).toMatchObject({
			service: "direct",
			id: result.source!.url,
			metadata: { title: "Pointer Movie", mime: UNVERIFIED_DIRECT_MIME, length: 7200 },
		});
	});
});
