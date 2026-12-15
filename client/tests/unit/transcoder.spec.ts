import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	TRANSCODER_MODE_STORAGE_KEY,
	TRANSCODER_TOKEN_STORAGE_KEY,
	TRANSCODER_URL_STORAGE_KEY,
	TranscoderError,
	checkTranscoderHealth,
	createTranscoderSession,
	loadTranscoderConfig,
	normalizeTranscoderUrl,
	saveTranscoderConfig,
} from "@/util/transcoder";

function memoryStorage(): Storage {
	const values = new Map<string, string>();
	return {
		get length() {
			return values.size;
		},
		clear: () => values.clear(),
		getItem: (key: string) => values.get(key) ?? null,
		key: (index: number) => [...values.keys()][index] ?? null,
		removeItem: (key: string) => {
			values.delete(key);
		},
		setItem: (key: string, value: string) => {
			values.set(key, String(value));
		},
	};
}

describe("transcoder gateway client", () => {
	beforeEach(() => {
		vi.stubGlobal("localStorage", memoryStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("normalizes gateway URLs and rejects invalid ones", () => {
		expect(normalizeTranscoderUrl("transcode.example.com/")).toBe(
			"https://transcode.example.com",
		);
		expect(normalizeTranscoderUrl("https://transcode.example.com/gw///")).toBe(
			"https://transcode.example.com/gw",
		);
		expect(normalizeTranscoderUrl("")).toBe("");
		expect(() => normalizeTranscoderUrl("ftp://transcode.example.com")).toThrow(
			TranscoderError,
		);
		expect(() => normalizeTranscoderUrl("https://user:pass@transcode.example.com")).toThrow(
			TranscoderError,
		);
	});

	it("saves and loads user transcoder config from localStorage", () => {
		expect(loadTranscoderConfig()).toEqual({ url: "", token: "", mode: "auto" });
		saveTranscoderConfig({
			url: "https://gw.example.com",
			token: "secret-123",
			mode: "transcode",
		});
		expect(localStorage.getItem(TRANSCODER_URL_STORAGE_KEY)).toBe("https://gw.example.com");
		expect(localStorage.getItem(TRANSCODER_TOKEN_STORAGE_KEY)).toBe("secret-123");
		expect(localStorage.getItem(TRANSCODER_MODE_STORAGE_KEY)).toBe("transcode");
		expect(loadTranscoderConfig()).toEqual({
			url: "https://gw.example.com",
			token: "secret-123",
			mode: "transcode",
		});
	});

	it("checks gateway health with optional bearer token", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					ok: true,
					service: "ott-transcoder",
					authRequired: true,
					authorized: true,
					modes: ["auto", "remux", "transcode"],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		const health = await checkTranscoderHealth(
			"https://gw.example.com/",
			"my-token",
			fetchMock as unknown as typeof fetch,
		);
		expect(health).toEqual({
			ok: true,
			service: "ott-transcoder",
			authRequired: true,
			authorized: true,
			modes: ["auto", "remux", "transcode"],
		});
		expect(fetchMock).toHaveBeenCalledWith(
			"https://gw.example.com/api/health",
			expect.objectContaining({
				method: "GET",
				headers: expect.objectContaining({
					Authorization: "Bearer my-token",
				}),
			}),
		);
	});

	it("creates an HLS session and returns proxied hlsUrl and subtitleUrl", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(
				JSON.stringify({
					ok: true,
					sessionId: "abcdef0123456789abcdef01",
					hlsUrl: "https://gw.example.com/hls/abcdef0123456789abcdef01/index.m3u8",
					subtitleUrl: "https://gw.example.com/sub/abcdef0123456789abcdef01.ass",
					duration: 1372.5,
					mode: "remux",
					segmentType: "fmp4",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			),
		);
		const session = await createTranscoderSession(
			"https://gw.example.com",
			"tok",
			{
				sourceUrl: "https://emby.example.com/Videos/1/stream.mkv?Static=true",
				durationSeconds: 1372.5,
				audioStreamIndex: 3,
				mode: "auto",
				subtitleUrl: "https://emby.example.com/Videos/1/sub.ass",
			},
			fetchMock as unknown as typeof fetch,
		);
		const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
		expect(requestBody.audioStreamIndex).toBe(3);
		expect(session.hlsUrl).toBe(
			"https://gw.example.com/hls/abcdef0123456789abcdef01/index.m3u8",
		);
		expect(session.subtitleUrl).toBe("https://gw.example.com/sub/abcdef0123456789abcdef01.ass");
		expect(session.mode).toBe("remux");
		expect(session.duration).toBe(1372.5);
	});

	it("maps 401 responses to TranscoderError(unauthorized)", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ ok: false, error: "Invalid token" }), {
				status: 401,
				headers: { "Content-Type": "application/json" },
			}),
		);
		await expect(
			createTranscoderSession(
				"https://gw.example.com",
				"bad",
				{ sourceUrl: "https://emby.example.com/video.mkv" },
				fetchMock as unknown as typeof fetch,
			),
		).rejects.toMatchObject({ name: "TranscoderError", kind: "unauthorized", status: 401 });
	});
});
