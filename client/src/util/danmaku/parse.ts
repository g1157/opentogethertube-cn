import {
	parseDanmakuXmlText,
	assertDanmakuTrack,
	DANMAKU_MAX_COMMENTS,
	DANMAKU_MAX_TEXT_LENGTH,
} from "ott-common/danmaku";
import { isDanmakuSoaView, type DanmakuSoaView } from "ott-common/danmaku-soa";

/** A comment from a Bilibili-format danmaku XML file. */
export interface DanmakuItem {
	/** Media time in seconds at which the comment appears. */
	time: number;
	mode: DanmakuMode;
	/** CSS color; white unless the comment carries a custom one. */
	color: string;
	text: string;
}

export type DanmakuMode = "scroll" | "top" | "bottom";

/** Either an eagerly parsed comment array or a zero-copy binary SoA view. */
export type DanmakuTrack = DanmakuItem[] | DanmakuSoaView;

const DEFAULT_COLOR = "#ffffff";
const COLOR_MASK = 0xffffff;

// Real tracks carry stray control characters in comment text (girigiri's Bilibili dumps
// hold raw U+0008 backspaces). XML 1.0 forbids them, and parsers abandon the document at
// the first one: Firefox returns a bare parsererror (no comments at all) while Chromium
// keeps only what came before it. Stripping them first keeps every engine on the full file.
/* eslint-disable no-control-regex -- these characters are the subject, not a mistake */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these characters are the subject, not a mistake
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
/* eslint-enable no-control-regex */

/**
 * Bilibili's `p` attribute is `time,mode,fontSize,color,sendTimestamp,pool,userId,row`.
 * Advanced (7) and code (8) comments have no equivalent here and are dropped.
 */
function parseMode(value: number): DanmakuMode | null {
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

export function parseDanmakuXml(xml: string): DanmakuItem[] {
	// Mixed CDATA and inline XML comments require DOM textContent semantics.
	if (!xml.includes("<!")) {
		return parseDanmakuXmlText(xml.replaceAll("\r\n", "\n").replaceAll("\r", "\n"));
	}
	assertDanmakuTrack(xml);
	const sanitizedXml = xml.replace(INVALID_XML_CHARS, "");
	if (sanitizedXml.length !== xml.length) {
		// Removing invalid controls may turn text into markup; recheck before DOM allocation.
		assertDanmakuTrack(sanitizedXml);
	}
	const doc = new DOMParser().parseFromString(sanitizedXml, "text/xml");
	const nodes = doc.getElementsByTagName("d");
	if (nodes.length > DANMAKU_MAX_COMMENTS) {
		throw new Error("Danmaku XML exceeds comment limit");
	}
	const items: DanmakuItem[] = [];
	for (let index = 0; index < nodes.length; index++) {
		const node = nodes[index];
		// Nested elements are not comment text and must not amplify textContent work.
		if (node.children.length > 0) {
			continue;
		}
		const attribute = node.getAttribute("p");
		if (!attribute) {
			continue;
		}
		const fields = attribute.split(",");
		const time = Number.parseFloat(fields[0] ?? "");
		const mode = parseMode(Number.parseInt(fields[1] ?? "", 10));
		if (!Number.isFinite(time) || mode === null) {
			continue;
		}
		const text = node.textContent ?? "";
		if (text.length === 0 || text.length > DANMAKU_MAX_TEXT_LENGTH) {
			continue;
		}
		const rawColor = Number.parseInt(fields[3] ?? "", 10);
		const color = Number.isFinite(rawColor)
			? `#${(rawColor & COLOR_MASK).toString(16).padStart(6, "0")}`
			: DEFAULT_COLOR;
		items.push({ time, mode, color, text });
	}
	// Scheduling and seeking both binary-search this list.
	items.sort((a, b) => a.time - b.time);
	return items;
}

/**
 * Moves every comment along the timeline; positive shows comments later. Another site's
 * copy of the same episode may start a little earlier or later than the track's source,
 * and this is the correction the settings offer for it.
 */
export function shiftDanmakuTime(items: DanmakuItem[], offsetSeconds: number): DanmakuItem[];
export function shiftDanmakuTime(items: DanmakuSoaView, offsetSeconds: number): DanmakuSoaView;
export function shiftDanmakuTime(items: DanmakuTrack, offsetSeconds: number): DanmakuTrack;
export function shiftDanmakuTime(items: DanmakuTrack, offsetSeconds: number): DanmakuTrack {
	if (isDanmakuSoaView(items)) {
		return items.withTimeOffset(offsetSeconds);
	}
	if (!Number.isFinite(offsetSeconds) || offsetSeconds === 0) {
		return items;
	}
	return items.map(item => ({ ...item, time: item.time + offsetSeconds }));
}
