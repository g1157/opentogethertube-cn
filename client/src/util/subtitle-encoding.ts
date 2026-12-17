const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];

function startsWithBytes(bytes: Uint8Array, prefix: number[]): boolean {
	if (bytes.length < prefix.length) {
		return false;
	}
	return prefix.every((value, index) => bytes[index] === value);
}

/**
 * Decode an uploaded subtitle file. UTF-8/UTF-16 BOMs win; otherwise try strict UTF-8 first and
 * fall back to GB18030 for common Chinese subtitles that are not valid UTF-8.
 */
export function decodeSubtitleBytes(input: ArrayBuffer | Uint8Array): string {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (startsWithBytes(bytes, UTF8_BOM)) {
		return new TextDecoder("utf-8").decode(bytes.subarray(UTF8_BOM.length));
	}
	if (startsWithBytes(bytes, UTF16LE_BOM)) {
		return new TextDecoder("utf-16le").decode(bytes.subarray(UTF16LE_BOM.length));
	}
	if (startsWithBytes(bytes, UTF16BE_BOM)) {
		return new TextDecoder("utf-16be").decode(bytes.subarray(UTF16BE_BOM.length));
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		// Let the caller fall back to file.text() when this runtime has no GB18030 decoder.
		return new TextDecoder("gb18030").decode(bytes);
	}
}

/**
 * Read an uploaded subtitle file, falling back to the browser's own UTF-8 text decoding when
 * the runtime cannot provide a GB18030 decoder.
 */
export async function decodeSubtitleFile(
	file: Pick<Blob, "arrayBuffer" | "text">,
): Promise<string> {
	try {
		return decodeSubtitleBytes(await file.arrayBuffer());
	} catch {
		return await file.text();
	}
}
