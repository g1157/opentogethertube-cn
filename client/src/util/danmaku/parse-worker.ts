import {
	DANMAKU_MAX_COMMENTS,
	DANMAKU_MAX_TEXT_LENGTH,
	parseDanmakuXmlText,
	type DanmakuComment,
	type DanmakuMode,
} from "ott-common/danmaku";
import { decodeDanmakuSoaBinary } from "ott-common/danmaku-soa";

type ParseWorkerRequest =
	| {
			id: number;
			kind: "xml" | "json";
			body: string;
	  }
	| {
			id: number;
			kind: "soa";
			buffer: ArrayBuffer;
	  };

interface ParseWorkerResponse {
	id: number;
	ok: boolean;
	items?: DanmakuComment[];
	error?: string;
}

const VALID_MODES = new Set<DanmakuMode>(["scroll", "top", "bottom"]);
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function parseDanmakuJsonInWorker(text: string): DanmakuComment[] | null {
	const parsed = JSON.parse(text) as { items?: unknown };
	if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
		return null;
	}
	if (parsed.items.length > DANMAKU_MAX_COMMENTS) {
		throw new Error("Danmaku JSON exceeds comment limit");
	}
	const items: DanmakuComment[] = [];
	for (const entry of parsed.items) {
		if (!entry || typeof entry !== "object") {
			continue;
		}
		const record = entry as Record<string, unknown>;
		const time = typeof record.time === "number" ? record.time : Number.NaN;
		const mode = record.mode as DanmakuMode;
		const color =
			typeof record.color === "string" && HEX_COLOR.test(record.color)
				? record.color
				: "#ffffff";
		const body = typeof record.text === "string" ? record.text : "";
		if (
			!Number.isFinite(time) ||
			!VALID_MODES.has(mode) ||
			body.length === 0 ||
			body.length > DANMAKU_MAX_TEXT_LENGTH
		) {
			continue;
		}
		items.push({ time, mode, color, text: body });
	}
	items.sort((a, b) => a.time - b.time);
	return items;
}

self.onmessage = (event: MessageEvent<ParseWorkerRequest>) => {
	const msg = event.data;
	try {
		const items =
			msg.kind === "soa"
				? decodeDanmakuSoaBinary(msg.buffer)
				: msg.kind === "json"
					? (parseDanmakuJsonInWorker(msg.body) ?? [])
					: parseDanmakuXmlText(msg.body.replaceAll("\r\n", "\n").replaceAll("\r", "\n"));
		const response: ParseWorkerResponse = { id: msg.id, ok: true, items };
		self.postMessage(response);
	} catch (error) {
		const response: ParseWorkerResponse = {
			id: msg.id,
			ok: false,
			error: error instanceof Error ? error.message : String(error),
		};
		self.postMessage(response);
	}
};
