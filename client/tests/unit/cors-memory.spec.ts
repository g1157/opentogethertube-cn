import { beforeEach, describe, expect, it } from "vitest";
import {
	forgetCorsVerdicts,
	rememberCors,
	rememberedCors,
	resolveCorsAllowed,
} from "@/util/cors-memory";

describe("cross-origin verdict memory", () => {
	beforeEach(() => {
		forgetCorsVerdicts();
	});

	it("remembers a verdict per host, not per link", () => {
		rememberCors("https://cdn.example.com/anime/ep01.mp4", false);
		expect(rememberedCors("https://cdn.example.com/anime/ep02.mp4")).toBe(false);
		expect(rememberedCors("https://other.example.com/anime/ep01.mp4")).toBeUndefined();
	});

	it("keeps an allowing host allowed", () => {
		rememberCors("https://cdn.example.com/ep01.mp4", true);
		expect(rememberedCors("https://cdn.example.com/ep02.mp4")).toBe(true);
	});

	it("does not let a later denial override a confirmed allow", () => {
		rememberCors("https://cdn.example.com/ep01.mp4", true);
		rememberCors("https://cdn.example.com/ep02.mp4", false);
		expect(rememberedCors("https://cdn.example.com/ep01.mp4")).toBe(true);
	});

	it("does not let a session denial override an explicit server allow", () => {
		rememberCors("https://cdn.example.com/ep01.mp4", false);
		expect(resolveCorsAllowed("https://cdn.example.com/ep02.mp4", true)).toBe(true);
	});

	it("lets a confirmed load override a stale server denial", () => {
		rememberCors("https://cdn.example.com/ep01.mp4", true);
		expect(resolveCorsAllowed("https://cdn.example.com/ep02.mp4", false)).toBe(true);
	});

	it("uses the server verdict when no live verdict exists", () => {
		expect(resolveCorsAllowed("https://cdn.example.com/ep01.mp4", false)).toBe(false);
		expect(resolveCorsAllowed("https://cdn.example.com/ep01.mp4", true)).toBe(true);
		expect(resolveCorsAllowed("https://cdn.example.com/ep01.mp4")).toBe(true);
	});

	it("ignores values that are not URLs", () => {
		rememberCors("just some search text", false);
		expect(rememberedCors("just some search text")).toBeUndefined();
	});
});
