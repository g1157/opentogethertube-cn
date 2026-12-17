import { describe, expect, it, vi } from "vitest";
import { decodeSubtitleBytes, decodeSubtitleFile } from "@/util/subtitle-encoding";

function bytes(values: number[]): Uint8Array {
	return new Uint8Array(values);
}

describe("subtitle encoding detection", () => {
	it("decodes UTF-8 with a BOM and strips it", () => {
		const utf8 = new TextEncoder().encode("你好世界");
		const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
		expect(decodeSubtitleBytes(withBom)).toBe("你好世界");
	});

	it("decodes UTF-16LE and UTF-16BE BOM files", () => {
		expect(decodeSubtitleBytes(bytes([0xff, 0xfe, 0x60, 0x4f, 0x7d, 0x59]))).toBe("你好");
		expect(decodeSubtitleBytes(bytes([0xfe, 0xff, 0x4f, 0x60, 0x59, 0x7d]))).toBe("你好");
	});

	it("falls back to GB18030 for non-UTF-8 Chinese subtitles", () => {
		// "你好" encoded in GBK/GB18030, invalid as UTF-8.
		expect(decodeSubtitleBytes(bytes([0xc4, 0xe3, 0xba, 0xc3]))).toBe("你好");
	});

	it("decodes plain UTF-8 without a BOM", () => {
		const plain = new TextEncoder().encode("WEBVTT 字幕");
		expect(decodeSubtitleBytes(plain)).toBe("WEBVTT 字幕");
	});

	it("falls back to file.text when the runtime has no GB18030 decoder", async () => {
		class UnsupportedTextDecoder {
			constructor(label?: string) {
				if (label === "gb18030") {
					throw new RangeError("Unsupported encoding");
				}
			}
			decode(): string {
				throw new TypeError("Invalid UTF-8");
			}
		}
		vi.stubGlobal("TextDecoder", UnsupportedTextDecoder);
		try {
			const file = {
				arrayBuffer: async () => bytes([0xc4, 0xe3]).buffer as ArrayBuffer,
				text: async () => "fallback text",
			};
			await expect(decodeSubtitleFile(file)).resolves.toBe("fallback text");
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
