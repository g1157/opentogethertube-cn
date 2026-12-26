import { describe, expect, it } from "vitest";
import type { Video } from "ott-common/models/video";
import { buildClientVideoMetadata, toQueueAddVideo } from "@/util/video-metadata";

const direct: Video = {
	service: "direct",
	id: "https://media.example/anime/ep01.mp4",
	title: "Episode 1",
	description: "Full Link: https://media.example/anime/ep01.mp4",
	length: 1420.2,
	mime: "video/mp4",
	thumbnail: "https://media.example/thumb.jpg",
	width: 1920,
	height: 1080,
	cors: true,
	mediaAccess: { referrerPolicy: "no-referrer" },
};

describe("video metadata for queue adds", () => {
	it("carries previewed direct-source metadata so the server need not probe again", () => {
		expect(toQueueAddVideo(direct)).toEqual({
			service: "direct",
			id: direct.id,
			metadata: {
				title: "Episode 1",
				description: "Full Link: https://media.example/anime/ep01.mp4",
				length: 1421,
				mime: "video/mp4",
				thumbnail: "https://media.example/thumb.jpg",
				width: 1920,
				height: 1080,
				cors: true,
				mediaAccess: { referrerPolicy: "no-referrer" },
			},
		});
	});

	it("keeps identity only for service adapters that own their metadata", () => {
		expect(toQueueAddVideo({ ...direct, service: "youtube", id: "dQw4w9WgXcQ" })).toEqual({
			service: "youtube",
			id: "dQw4w9WgXcQ",
		});
	});

	it("sanitizes and bounds optional fields instead of failing the whole add", () => {
		const metadata = buildClientVideoMetadata({
			...direct,
			title: `  Bad\u0000 title\n${"x".repeat(250)}  `,
			description: "line\u0007 one\r\nline two",
			thumbnail: "javascript:alert(1)",
			width: 0,
			height: 1.5,
			length: 7 * 24 * 60 * 60 + 1,
		});
		expect(metadata).toBeDefined();
		expect(metadata!.title.startsWith("Bad title")).toBe(true);
		expect(metadata!.title.length).toBeLessThanOrEqual(200);
		expect(metadata!.description).toBe("line one\r\nline two");
		expect(metadata!.thumbnail).toBeUndefined();
		expect(metadata!.width).toBeUndefined();
		expect(metadata!.height).toBeUndefined();
		expect(metadata!.length).toBeUndefined();
	});

	it("omits metadata when the preview lacks the required title or mime", () => {
		expect(toQueueAddVideo({ service: "direct", id: direct.id })).toEqual({
			service: "direct",
			id: direct.id,
		});
	});
});
