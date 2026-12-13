/** Decoded upstream XML budget, independent of compressed Content-Length. */
export const DANMAKU_MAX_XML_BYTES = 8 * 1024 * 1024;
export const DANMAKU_MAX_COMMENTS = 100_000;
export const DANMAKU_MAX_TEXT_LENGTH = 2000;
export const DANMAKU_CACHE_MAX_BYTES = 32 * 1024 * 1024;
export const DANMAKU_MAX_CONCURRENT_DOWNLOADS = 4;

export type DanmakuMode = "scroll" | "top" | "bottom";

export interface DanmakuComment {
	/** Media time in seconds at which the comment appears. */
	time: number;
	mode: DanmakuMode;
	/** CSS hex color; white unless the comment carries a custom one. */
	color: string;
	text: string;
}

const DEFAULT_COLOR = "#ffffff";
const COLOR_MASK = 0xffffff;
/* eslint-disable no-control-regex -- stripping XML 1.0 illegal control characters is intentional */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping XML 1.0 illegal control characters is intentional
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
/* eslint-enable no-control-regex */
const XML_ENTITY = /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(lt|gt|amp|quot|apos));/g;
const NAMED_XML_ENTITIES: Record<string, string> = {
	lt: "<",
	gt: ">",
	amp: "&",
	quot: '"',
	apos: "'",
};

const XML_TEXT_SECTIONS = [
	["<!--", "-->"],
	["<![CDATA[", "]]>"],
	["<?", "?>"],
] as const;
const XML_WHITESPACE = " \t\r\n";

function parseDanmakuMode(value: number): DanmakuMode | null {
	switch (value) {
		case 1:
		case 2:
		case 3:
		case 6:
			return "scroll";
		case 4:
			return "bottom";
		case 5:
			return "top";
		default:
			return null;
	}
}

function decodeXmlEntities(text: string): string {
	if (!text.includes("&")) {
		return text;
	}
	return text.replace(XML_ENTITY, (match, hex?: string, dec?: string, named?: string) => {
		if (named) {
			return NAMED_XML_ENTITIES[named] ?? match;
		}
		const codePoint = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec ?? "", 10);
		if (
			!Number.isFinite(codePoint) ||
			codePoint <= 0 ||
			codePoint > 0x10ffff ||
			(codePoint >= 0xd800 && codePoint <= 0xdfff)
		) {
			return "";
		}
		try {
			return String.fromCodePoint(codePoint);
		} catch {
			return "";
		}
	});
}

function extractPAttribute(tagSource: string): string | null {
	let pos = 0;
	while (pos < tagSource.length) {
		while (pos < tagSource.length && XML_WHITESPACE.includes(tagSource[pos])) {
			pos++;
		}
		const nameStart = pos;
		while (
			pos < tagSource.length &&
			!XML_WHITESPACE.includes(tagSource[pos]) &&
			tagSource[pos] !== "=" &&
			tagSource[pos] !== "/"
		) {
			pos++;
		}
		const name = tagSource.slice(nameStart, pos);
		while (pos < tagSource.length && XML_WHITESPACE.includes(tagSource[pos])) {
			pos++;
		}
		if (tagSource[pos] !== "=") {
			pos++;
			continue;
		}
		pos++;
		while (pos < tagSource.length && XML_WHITESPACE.includes(tagSource[pos])) {
			pos++;
		}
		const quote = tagSource[pos];
		if (quote !== '"' && quote !== "'") {
			while (pos < tagSource.length && !XML_WHITESPACE.includes(tagSource[pos])) {
				pos++;
			}
			continue;
		}
		pos++;
		const valueStart = pos;
		const valueEnd = tagSource.indexOf(quote, valueStart);
		if (valueEnd < 0) {
			return null;
		}
		const value = tagSource.slice(valueStart, valueEnd);
		pos = valueEnd + 1;
		if (name === "p") {
			return value;
		}
	}
	return null;
}

/**
 * Pure-JS linear parser for Bilibili-format `<d p="...">text</d>` danmaku XML.
 * Runs identically in Node and browser without constructing a DOM, so proxied tracks
 * can be converted to JSON server-side and never served back as same-origin XML.
 */
export function parseDanmakuXmlText(xml: string): DanmakuComment[] {
	assertDanmakuTrack(xml);
	const sanitized = xml.replace(INVALID_XML_CHARS, "");
	if (sanitized.length !== xml.length) {
		assertDanmakuTrack(sanitized);
	}
	const items: DanmakuComment[] = [];
	let position = 0;
	while (position < sanitized.length) {
		const opening = sanitized.indexOf("<", position);
		if (opening < 0) {
			break;
		}
		let skipped = false;
		for (const [start, end] of XML_TEXT_SECTIONS) {
			if (sanitized.startsWith(start, opening)) {
				const closing = sanitized.indexOf(end, opening + start.length);
				position = closing < 0 ? sanitized.length : closing + end.length;
				skipped = true;
				break;
			}
		}
		if (skipped) {
			continue;
		}
		let tagEnd = opening + 1;
		let quote: string | undefined;
		while (tagEnd < sanitized.length) {
			const char = sanitized[tagEnd++];
			if (quote) {
				if (char === quote) {
					quote = undefined;
				}
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === ">") {
				break;
			}
		}
		if (sanitized[tagEnd - 1] !== ">") {
			break;
		}
		const boundary = sanitized[opening + 2];
		const isDTag =
			sanitized[opening + 1] === "d" &&
			boundary !== undefined &&
			(XML_WHITESPACE + "/>").includes(boundary);
		if (!isDTag) {
			position = tagEnd;
			continue;
		}
		// Self-closing <d .../> carries no text content.
		if (sanitized[tagEnd - 2] === "/") {
			position = tagEnd;
			continue;
		}
		const closeTag = sanitized.indexOf("</d>", tagEnd);
		if (closeTag < 0) {
			position = tagEnd;
			continue;
		}
		const rawBody = sanitized.slice(tagEnd, closeTag);
		position = closeTag + 4;

		// Skip nested elements (same guard as the DOM parser) unless it's pure CDATA.
		let decodedBody: string;
		if (rawBody.includes("<")) {
			if (
				rawBody.startsWith("<![CDATA[") &&
				rawBody.endsWith("]]>") &&
				!rawBody.slice(9, -3).includes("]]>")
			) {
				decodedBody = rawBody.slice(9, -3);
			} else {
				continue;
			}
		} else {
			decodedBody = decodeXmlEntities(rawBody);
		}
		if (decodedBody.length === 0 || decodedBody.length > DANMAKU_MAX_TEXT_LENGTH) {
			continue;
		}
		const attrs = sanitized.slice(opening + 2, tagEnd - 1);
		const pAttr = extractPAttribute(attrs);
		if (!pAttr) {
			continue;
		}
		const fields = pAttr.split(",");
		const time = Number.parseFloat(fields[0] ?? "");
		const mode = parseDanmakuMode(Number.parseInt(fields[1] ?? "", 10));
		if (!Number.isFinite(time) || mode === null) {
			continue;
		}
		const rawColor = Number.parseInt(fields[3] ?? "", 10);
		const color = Number.isFinite(rawColor)
			? `#${(rawColor & COLOR_MASK).toString(16).padStart(6, "0")}`
			: DEFAULT_COLOR;
		items.push({ time, mode, color, text: decodedBody });
		if (items.length > DANMAKU_MAX_COMMENTS) {
			throw new Error("Danmaku XML exceeds comment limit");
		}
	}
	items.sort((a, b) => a.time - b.time);
	return items;
}

/** Reject pathological tracks with a linear scan before constructing an XML document. */
export function assertDanmakuTrack(xml: string): void {
	if (
		xml.length > DANMAKU_MAX_XML_BYTES ||
		new TextEncoder().encode(xml).byteLength > DANMAKU_MAX_XML_BYTES
	) {
		throw new Error("Danmaku XML exceeds byte limit");
	}
	let position = 0;
	let comments = 0;
	while (position < xml.length) {
		const opening = xml.indexOf("<", position);
		if (opening < 0) {
			break;
		}
		let skippedText = false;
		for (const [start, end] of XML_TEXT_SECTIONS) {
			if (xml.startsWith(start, opening)) {
				const closing = xml.indexOf(end, opening + start.length);
				position = closing < 0 ? xml.length : closing + end.length;
				skippedText = true;
				break;
			}
		}
		if (skippedText) {
			continue;
		}
		if (xml[opening + 1] === "!") {
			let name = opening + 2;
			while (name < xml.length && XML_WHITESPACE.includes(xml[name])) {
				name++;
			}
			if (
				xml.slice(name, name + 7).toUpperCase() === "DOCTYPE" ||
				xml.slice(name, name + 6).toUpperCase() === "ENTITY"
			) {
				throw new Error(
					"Danmaku XML must not contain document type or entity declarations",
				);
			}
		}
		const boundary = xml[opening + 2];
		if (
			xml[opening + 1] === "d" &&
			boundary !== undefined &&
			(XML_WHITESPACE + "/>").includes(boundary)
		) {
			if (++comments > DANMAKU_MAX_COMMENTS) {
				throw new Error("Danmaku XML exceeds comment limit");
			}
		}
		// Attribute text is not markup. Scan each tag once, respecting quoted values.
		position = opening + 1;
		let quote: string | undefined;
		while (position < xml.length) {
			const char = xml[position++];
			if (quote) {
				if (char === quote) {
					quote = undefined;
				}
			} else if (char === '"' || char === "'") {
				quote = char;
			} else if (char === ">") {
				break;
			}
		}
	}
}
