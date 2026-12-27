import { getNativeAddon } from "../../native-bridge.js";

export interface HlsVariant {
	uri: string;
	bandwidth: number;
	width?: number;
	height?: number;
}

export interface HlsSegment {
	uri: string;
	duration: number;
	title?: string;
}

export interface HlsManifestSummary {
	variants: HlsVariant[];
	segments: HlsSegment[];
	totalDuration: number;
	isLive: boolean;
	mapUri?: string;
}

const LINE_SPLIT_RE = /\r?\n/;
const BANDWIDTH_RE = /\bBANDWIDTH=(\d+)/i;
const RESOLUTION_RE = /\bRESOLUTION=(\d+)x(\d+)/i;
const MAP_URI_RE = /\bURI="([^"]+)"/i;

function parseHlsFallback(text: string): HlsManifestSummary {
	const variants: HlsVariant[] = [];
	const segments: HlsSegment[] = [];
	let totalDuration = 0;
	let hasEndlist = false;
	let mapUri: string | undefined;
	let pendingVariant: { bandwidth: number; width?: number; height?: number } | null = null;
	let pendingSegment: { duration: number; title?: string } | null = null;

	for (const rawLine of text.split(LINE_SPLIT_RE)) {
		const line = rawLine.trim();
		if (!line) {
			continue;
		}
		if (line.startsWith("#")) {
			if (line === "#EXT-X-ENDLIST" || line.startsWith("#EXT-X-ENDLIST:")) {
				hasEndlist = true;
			} else if (line.startsWith("#EXT-X-STREAM-INF:")) {
				const attrs = line.slice("#EXT-X-STREAM-INF:".length);
				const bwMatch = BANDWIDTH_RE.exec(attrs);
				const resMatch = RESOLUTION_RE.exec(attrs);
				pendingVariant = {
					bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
					width: resMatch ? Number(resMatch[1]) : undefined,
					height: resMatch ? Number(resMatch[2]) : undefined,
				};
				pendingSegment = null;
			} else if (line.startsWith("#EXTINF:")) {
				const rest = line.slice("#EXTINF:".length);
				const comma = rest.indexOf(",");
				const durStr = comma >= 0 ? rest.slice(0, comma).trim() : rest.trim();
				const titleStr = comma >= 0 ? rest.slice(comma + 1).trim() : "";
				const dur = Number(durStr);
				if (Number.isFinite(dur) && dur >= 0) {
					pendingSegment = { duration: dur, title: titleStr || undefined };
					pendingVariant = null;
				}
			} else if (line.startsWith("#EXT-X-MAP:") && !mapUri) {
				const uriMatch = MAP_URI_RE.exec(line);
				if (uriMatch) {
					mapUri = uriMatch[1];
				}
			}
			continue;
		}
		if (pendingVariant) {
			variants.push({ uri: line, ...pendingVariant });
			pendingVariant = null;
		} else if (pendingSegment) {
			totalDuration += pendingSegment.duration;
			segments.push({ uri: line, ...pendingSegment });
			pendingSegment = null;
		}
	}
	return { variants, segments, totalDuration, isLive: !hasEndlist, mapUri };
}

/** Parse an HLS `.m3u8` master or media playlist using the pure-Rust native parser. */
export function parseHlsManifest(text: string): HlsManifestSummary {
	const addon = getNativeAddon();
	if (addon) {
		return JSON.parse(addon.parseHlsManifestJson(text)) as HlsManifestSummary;
	}
	return parseHlsFallback(text);
}

/** Non-blocking HLS `.m3u8` parser that offloads large manifests to a Rust worker thread. */
export async function parseHlsManifestAsync(text: string): Promise<HlsManifestSummary> {
	const addon = getNativeAddon();
	if (addon?.parseHlsManifestJsonAsync) {
		return JSON.parse(await addon.parseHlsManifestJsonAsync(text)) as HlsManifestSummary;
	}
	return parseHlsManifest(text);
}
