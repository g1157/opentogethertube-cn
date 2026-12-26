import { describe, expect, it } from "vitest";
import { decodeDanmakuSoaBinary, encodeDanmakuSoaBinary } from "../../danmaku-soa.js";

describe("danmaku binary SoA codec", () => {
	it("round-trips comments with CJK text, modes, and hex colors accurately", () => {
		const items = [
			{ time: 1.25, mode: "scroll" as const, color: "#ff00aa", text: "前方高能！" },
			{ time: 12.5, mode: "top" as const, color: "#00ff00", text: "TOP comment" },
			{ time: 45, mode: "bottom" as const, color: "#ffffff", text: "底部字幕 <b>" },
		];
		const encoded = encodeDanmakuSoaBinary(items);
		const decoded = decodeDanmakuSoaBinary(encoded);
		expect(decoded).toEqual(items);
	});

	it("rejects truncated or length-mismatched payloads", () => {
		expect(() => decodeDanmakuSoaBinary(new Uint8Array(4))).toThrow("truncated");
		const encoded = encodeDanmakuSoaBinary([
			{ time: 1, mode: "scroll", color: "#ffffff", text: "ok" },
		]);
		expect(() => decodeDanmakuSoaBinary(encoded.subarray(0, encoded.byteLength - 1))).toThrow(
			"length mismatch",
		);
	});
});
