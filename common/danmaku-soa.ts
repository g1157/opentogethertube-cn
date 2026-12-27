import {
	DANMAKU_MAX_COMMENTS,
	DANMAKU_MAX_TEXT_LENGTH,
	DANMAKU_MAX_XML_BYTES,
	type DanmakuComment,
	type DanmakuMode,
} from "./danmaku.js";

/** Binary Structure-of-Arrays MIME type produced by Rust `ott-native` / `ott-danmaku-wasm`. */
export const DANMAKU_SOA_MIME = "application/x-ott-danmaku-soa";

const MODE_BY_CODE: readonly DanmakuMode[] = ["scroll", "top", "bottom"];
const utf8Decoder = new TextDecoder("utf-8");
const utf8Encoder = new TextEncoder();

function colorHexToU32(hex: string): number {
	const cleaned = hex.startsWith("#") ? hex.slice(1) : hex;
	const parsed = Number.parseInt(cleaned, 16);
	return Number.isFinite(parsed) ? parsed & 0xffffff : 0xffffff;
}

function u32ToColorHex(rgb: number): string {
	return `#${(rgb & 0xffffff).toString(16).padStart(6, "0")}`;
}

/**
 * Decodes a compact little-endian binary SoA buffer emitted by `ott-media-core` / `ott-native`:
 * `[count: u32][blobLen: u32][times: f32*N][colors: u32*N][textOffsets: u32*(N+1)][modes: u8*N][textBlob: u8*M]`
 */
export function decodeDanmakuSoaBinary(input: ArrayBuffer | Uint8Array): DanmakuComment[] {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (bytes.byteLength < 12) {
		throw new Error("Danmaku SoA payload is truncated");
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = view.getUint32(0, true);
	const blobLen = view.getUint32(4, true);
	if (count > DANMAKU_MAX_COMMENTS) {
		throw new Error("Danmaku SoA exceeds comment limit");
	}
	if (blobLen > DANMAKU_MAX_XML_BYTES) {
		throw new Error("Danmaku SoA text blob exceeds byte limit");
	}
	const timesOffset = 8;
	const colorsOffset = timesOffset + count * 4;
	const offsetsOffset = colorsOffset + count * 4;
	const modesOffset = offsetsOffset + (count + 1) * 4;
	const blobOffset = modesOffset + count;
	const expectedLength = blobOffset + blobLen;
	if (bytes.byteLength !== expectedLength) {
		throw new Error("Danmaku SoA payload length mismatch");
	}

	const blob = bytes.subarray(blobOffset, expectedLength);
	const items: DanmakuComment[] = [];
	let prevTextOffset = view.getUint32(offsetsOffset, true);
	if (prevTextOffset !== 0) {
		throw new Error("Danmaku SoA text offsets must start at zero");
	}

	for (let i = 0; i < count; i++) {
		const nextTextOffset = view.getUint32(offsetsOffset + (i + 1) * 4, true);
		if (nextTextOffset < prevTextOffset || nextTextOffset > blobLen) {
			throw new Error("Danmaku SoA text offsets are out of bounds");
		}
		const time = view.getFloat32(timesOffset + i * 4, true);
		const color = u32ToColorHex(view.getUint32(colorsOffset + i * 4, true));
		const modeCode = bytes[modesOffset + i];
		const mode = MODE_BY_CODE[modeCode] ?? "scroll";
		const text = utf8Decoder.decode(blob.subarray(prevTextOffset, nextTextOffset));
		prevTextOffset = nextTextOffset;

		if (
			Number.isFinite(time) &&
			time >= 0 &&
			text.length > 0 &&
			text.length <= DANMAKU_MAX_TEXT_LENGTH
		) {
			items.push({ time, mode, color, text });
		}
	}
	return items;
}

/**
 * Encodes `DanmakuComment[]` into the exact same little-endian binary SoA layout produced by Rust,
 * used as a pure-TS fallback when the native addon is disabled or unavailable.
 */
export function encodeDanmakuSoaBinary(items: readonly DanmakuComment[]): Uint8Array {
	const count = Math.min(items.length, DANMAKU_MAX_COMMENTS);
	const encodedTexts = new Array<Uint8Array>(count);
	let blobLen = 0;
	for (let i = 0; i < count; i++) {
		const encoded = utf8Encoder.encode(items[i].text);
		encodedTexts[i] = encoded;
		blobLen += encoded.byteLength;
	}
	if (blobLen > DANMAKU_MAX_XML_BYTES) {
		throw new Error("Danmaku SoA text blob exceeds size limit");
	}

	const timesOffset = 8;
	const colorsOffset = timesOffset + count * 4;
	const offsetsOffset = colorsOffset + count * 4;
	const modesOffset = offsetsOffset + (count + 1) * 4;
	const blobOffset = modesOffset + count;
	const out = new Uint8Array(blobOffset + blobLen);
	const view = new DataView(out.buffer);

	view.setUint32(0, count, true);
	view.setUint32(4, blobLen, true);
	view.setUint32(offsetsOffset, 0, true);

	let cursor = 0;
	for (let i = 0; i < count; i++) {
		const item = items[i];
		const textBytes = encodedTexts[i];
		view.setFloat32(timesOffset + i * 4, item.time, true);
		view.setUint32(colorsOffset + i * 4, colorHexToU32(item.color), true);
		out[modesOffset + i] = item.mode === "top" ? 1 : item.mode === "bottom" ? 2 : 0;
		out.set(textBytes, blobOffset + cursor);
		cursor += textBytes.byteLength;
		view.setUint32(offsetsOffset + (i + 1) * 4, cursor, true);
	}
	return out;
}
