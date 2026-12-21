import { describe, expect, it } from "vitest";
import { sanitizePublicVideoSource } from "../../public-video-source.js";
import type { Video } from "../../models/video.js";

describe("sanitizePublicVideoSource", () => {
	it("returns null and undefined unchanged", () => {
		expect(sanitizePublicVideoSource(null)).toBeNull();
		expect(sanitizePublicVideoSource(undefined)).toBeUndefined();
	});

	it("strips sensitive query parameters, credentials, and hashes from URL fields", () => {
		const source: Video & { hls_url: string; dash_url: string; src_url: string } = {
			service: "direct",
			id: "https://user:pass@media.example.com/video.mp4?api_key=secret&X-Emby-Token=emby&token=tok&sig=s1&signature=s2&keep=1#frag",
			title: "Sample Movie",
			description: "Safe description",
			thumbnail:
				"https://media.example.com/thumb.jpg?X-MediaBrowser-Token=mb&access_token=at&width=320",
			subtitleUrl:
				"https://media.example.com/sub.vtt?auth=a1&key=k1&my_credential=c1&lang=zh",
			hls_url: "https://media.example.com/master.m3u8?apikey=ak&custom_signature=cs&v=2",
			dash_url: "https://media.example.com/manifest.mpd?x-signed-sig=xs&p=1",
			src_url: "https://media.example.com/raw.mp4?foo-token=ft&bar=ok#section",
		};

		const sanitized = sanitizePublicVideoSource(source);

		expect(sanitized.id).toBe("https://media.example.com/video.mp4?keep=1");
		expect(sanitized.thumbnail).toBe("https://media.example.com/thumb.jpg?width=320");
		expect(sanitized.subtitleUrl).toBe("https://media.example.com/sub.vtt?lang=zh");
		expect(sanitized.hls_url).toBe("https://media.example.com/master.m3u8?v=2");
		expect(sanitized.dash_url).toBe("https://media.example.com/manifest.mpd?p=1");
		expect(sanitized.src_url).toBe("https://media.example.com/raw.mp4?bar=ok");
		expect(sanitized.title).toBe("Sample Movie");
		expect(sanitized.description).toBe("Safe description");
	});

	it("drops unsafe title and description values that contain URLs or credentials", () => {
		const source: Video = {
			service: "direct",
			id: "https://media.example.com/video.mp4",
			title: "https://media.example.com/video.mp4?api_key=secret",
			description: "Authorization token=supersecretvalue",
		};

		const sanitized = sanitizePublicVideoSource(source);

		expect(sanitized.title).toBeUndefined();
		expect(sanitized.description).toBeUndefined();
	});

	it("strips suffixes from non-URL or non-http IDs", () => {
		expect(
			sanitizePublicVideoSource({
				service: "direct",
				id: "legacy-id?token=secret",
			}).id,
		).toBe("legacy-id");
		expect(
			sanitizePublicVideoSource({
				service: "direct",
				id: "javascript:alert(1)?key=secret",
			}).id,
		).toBe("javascript:alert(1)");
		expect(
			sanitizePublicVideoSource({
				service: "direct",
				id: "user@host/path?token=secret",
			}).id,
		).toBe("");
	});
});
