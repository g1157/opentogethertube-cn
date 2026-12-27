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

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([0x00ff]).buffer)[0] === 0xff;

/**
 * Zero-copy Structure-of-Arrays view over an `application/x-ott-danmaku-soa` buffer.
 * Supports O(log N) binary-search seeks over raw `Float32Array` timestamps, O(1) time-offset
 * shifting without cloning, and lazy UTF-8 text decoding strictly for comments entering view.
 */
export interface DanmakuSoaView {
	readonly kind: "soa";
	readonly length: number;
	readonly byteLength: number;
	readonly timeOffset: number;
	readonly times: Float32Array;
	readonly colors: Uint32Array;
	readonly textOffsets: Uint32Array;
	readonly modes: Uint8Array;
	readonly textBlob: Uint8Array;
	timeAt(index: number): number;
	modeCodeAt(index: number): number;
	colorU32At(index: number): number;
	materializeAt(index: number): DanmakuComment | null;
	withTimeOffset(offsetSeconds: number): DanmakuSoaView;
}

export function isDanmakuSoaView(value: unknown): value is DanmakuSoaView {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as Partial<DanmakuSoaView>).kind === "soa"
	);
}

class DanmakuSoaViewImpl implements DanmakuSoaView {
	readonly kind = "soa" as const;
	readonly length: number;
	readonly byteLength: number;
	readonly timeOffset: number;
	readonly times: Float32Array;
	readonly colors: Uint32Array;
	readonly textOffsets: Uint32Array;
	readonly modes: Uint8Array;
	readonly textBlob: Uint8Array;

	constructor(
		length: number,
		byteLength: number,
		timeOffset: number,
		times: Float32Array,
		colors: Uint32Array,
		textOffsets: Uint32Array,
		modes: Uint8Array,
		textBlob: Uint8Array,
	) {
		this.length = length;
		this.byteLength = byteLength;
		this.timeOffset = timeOffset;
		this.times = times;
		this.colors = colors;
		this.textOffsets = textOffsets;
		this.modes = modes;
		this.textBlob = textBlob;
	}

	timeAt(index: number): number {
		return this.times[index] + this.timeOffset;
	}

	modeCodeAt(index: number): number {
		return this.modes[index];
	}

	colorU32At(index: number): number {
		return this.colors[index] & 0xffffff;
	}

	materializeAt(index: number): DanmakuComment | null {
		if (index < 0 || index >= this.length) {
			return null;
		}
		const rawTime = this.times[index];
		if (!Number.isFinite(rawTime) || rawTime < 0) {
			return null;
		}
		const start = this.textOffsets[index];
		const end = this.textOffsets[index + 1];
		if (end < start || end > this.textBlob.byteLength) {
			return null;
		}
		const text = utf8Decoder.decode(this.textBlob.subarray(start, end));
		if (text.length === 0 || text.length > DANMAKU_MAX_TEXT_LENGTH) {
			return null;
		}
		const mode = MODE_BY_CODE[this.modes[index]] ?? "scroll";
		const color = u32ToColorHex(this.colors[index]);
		return { time: rawTime + this.timeOffset, mode, color, text };
	}

	withTimeOffset(offsetSeconds: number): DanmakuSoaView {
		const normalized = Number.isFinite(offsetSeconds) ? offsetSeconds : 0;
		if (normalized === this.timeOffset) {
			return this;
		}
		return new DanmakuSoaViewImpl(
			this.length,
			this.byteLength,
			normalized,
			this.times,
			this.colors,
			this.textOffsets,
			this.modes,
			this.textBlob,
		);
	}
}

/**
 * Validates and wraps a compact little-endian binary SoA buffer in zero-copy TypedArray views.
 * Performs O(1) header validation and allocates zero per-comment JS objects.
 */
export function parseDanmakuSoaView(input: ArrayBuffer | Uint8Array): DanmakuSoaView {
	let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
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
	if (view.getUint32(offsetsOffset, true) !== 0) {
		throw new Error("Danmaku SoA text offsets must start at zero");
	}
	if (view.getUint32(offsetsOffset + count * 4, true) > blobLen) {
		throw new Error("Danmaku SoA text offsets are out of bounds");
	}

	if (IS_LITTLE_ENDIAN) {
		// Copy once only when the caller passed a non-4-byte-aligned subarray.
		if (bytes.byteOffset % 4 !== 0) {
			const aligned = new Uint8Array(expectedLength);
			aligned.set(bytes);
			bytes = aligned;
		}
		const times = new Float32Array(bytes.buffer, bytes.byteOffset + timesOffset, count);
		const colors = new Uint32Array(bytes.buffer, bytes.byteOffset + colorsOffset, count);
		const textOffsets = new Uint32Array(
			bytes.buffer,
			bytes.byteOffset + offsetsOffset,
			count + 1,
		);
		const modes = bytes.subarray(modesOffset, blobOffset);
		const textBlob = bytes.subarray(blobOffset, expectedLength);
		return new DanmakuSoaViewImpl(
			count,
			expectedLength,
			0,
			times,
			colors,
			textOffsets,
			modes,
			textBlob,
		);
	}

	// Big-endian host fallback: decode little-endian scalars once into host-order TypedArrays.
	const times = new Float32Array(count);
	const colors = new Uint32Array(count);
	const textOffsets = new Uint32Array(count + 1);
	for (let i = 0; i < count; i++) {
		times[i] = view.getFloat32(timesOffset + i * 4, true);
		colors[i] = view.getUint32(colorsOffset + i * 4, true);
		textOffsets[i] = view.getUint32(offsetsOffset + i * 4, true);
	}
	textOffsets[count] = view.getUint32(offsetsOffset + count * 4, true);
	const modes = bytes.subarray(modesOffset, blobOffset);
	const textBlob = bytes.subarray(blobOffset, expectedLength);
	return new DanmakuSoaViewImpl(
		count,
		expectedLength,
		0,
		times,
		colors,
		textOffsets,
		modes,
		textBlob,
	);
}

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
