import { describe, it, expect } from "vitest";

const VTT_PREFIX = /^WEBVTT\n\n/;
import {
	getSubtitleFormatFromUrl,
	isPublicSubtitleUrl,
	isUploadedSubtitleUrl,
	MAX_SUBTITLE_URL_LENGTH,
	normalizeVtt,
	srtToVtt,
	SUBTITLE_CONTENT_TYPES,
} from "../../subtitles.js";

describe("getSubtitleFormatFromUrl", () => {
	it("recognizes .vtt", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.vtt")).toEqual("vtt");
	});

	it("recognizes .ass", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.ass")).toEqual("ass");
	});

	it("recognizes .ssa", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.ssa")).toEqual("ass");
	});

	it("is case-insensitive", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.ASS")).toEqual("ass");
	});

	it("ignores query strings", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.vtt?token=abc")).toEqual("vtt");
	});

	it("returns null for unsupported extensions", () => {
		expect(getSubtitleFormatFromUrl("https://example.com/subs.srt")).toBeNull();
	});

	it("returns null for invalid URLs", () => {
		expect(getSubtitleFormatFromUrl("not a url")).toBeNull();
	});

	it("recognizes uploaded subtitle paths", () => {
		const id = "a".repeat(32);
		expect(getSubtitleFormatFromUrl(`/api/subtitle/${id}.vtt`)).toEqual("vtt");
		expect(getSubtitleFormatFromUrl(`/ott/api/subtitle/${id}.ass`)).toEqual("ass");
	});
});

describe("isUploadedSubtitleUrl", () => {
	const id = "0123456789abcdef0123456789abcdef";

	it("accepts our uploaded subtitle paths", () => {
		expect(isUploadedSubtitleUrl(`/api/subtitle/${id}.vtt`)).toBe(true);
		expect(isUploadedSubtitleUrl(`/ott/api/subtitle/${id}.ass`)).toBe(true);
	});

	it.each([
		"https://example.com/subs.vtt",
		`//evil.example/api/subtitle/${id}.vtt`,
		`/api/subtitle/${id}.srt`,
		`/api/subtitle/short.vtt`,
		`/api/subtitle/${id}.vtt?token=1`,
		`/api/subtitle/${id}.vtt#frag`,
	])("rejects %s", value => {
		expect(isUploadedSubtitleUrl(value)).toBe(false);
	});
});

describe("subtitle normalization", () => {
	it("converts SubRip timestamps and adds a WebVTT header", () => {
		const srt = "1\r\n00:00:01,500 --> 00:00:03,000\r\nHello\r\n";
		const vtt = srtToVtt(srt);
		expect(vtt.startsWith("WEBVTT\n\n")).toBe(true);
		expect(vtt).toContain("00:00:01.500 --> 00:00:03.000");
		expect(vtt).toContain("Hello");
	});

	it("adds a missing header once and does not duplicate an existing one", () => {
		expect(normalizeVtt("00:00:01.000 --> 00:00:02.000\nHi")).toMatch(VTT_PREFIX);
		expect(normalizeVtt("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi")).toBe(
			"WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n",
		);
	});
});

describe("isPublicSubtitleUrl", () => {
	it("accepts public https and http links", () => {
		expect(isPublicSubtitleUrl("https://example.com/subs.vtt")).toBe(true);
		expect(isPublicSubtitleUrl("http://cdn.example.com/a/b/subs.ass")).toBe(true);
	});

	it.each([
		"ftp://example.com/subs.vtt",
		"https://127.0.0.1/subs.vtt",
		"https://192.168.1.10/subs.vtt",
		"https://[::1]/subs.vtt",
		"https://localhost/subs.vtt",
		"https://subs.local/subs.vtt",
		"https://user:pass@example.com/subs.vtt",
		"https://example/subs.vtt",
		"not a url",
	])("rejects %s", value => {
		expect(isPublicSubtitleUrl(value)).toBe(false);
	});

	it("rejects a URL longer than the shared limit", () => {
		const base = "https://example.com/";
		const long = base + "a".repeat(MAX_SUBTITLE_URL_LENGTH);
		expect(isPublicSubtitleUrl(long)).toBe(false);
	});
});

describe("SUBTITLE_CONTENT_TYPES", () => {
	it("maps text/vtt to vtt", () => {
		expect(SUBTITLE_CONTENT_TYPES["text/vtt"]).toEqual("vtt");
	});

	it("maps text/x-ssa to ass", () => {
		expect(SUBTITLE_CONTENT_TYPES["text/x-ssa"]).toEqual("ass");
	});
});
