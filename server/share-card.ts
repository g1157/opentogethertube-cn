import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ROOM_NAME_REGEX } from "ott-common/constants.js";
import { Visibility } from "ott-common/models/types.js";
import type { Video } from "ott-common/models/video.js";
import { getLogger } from "./logger.js";
import { conf } from "./ott-config.js";
import { sanitizePublicVideoSource } from "./public-video-source.js";
import type { Room } from "./room.js";
import { getLoadedRoom } from "./roommanager.js";
import storage from "./storage.js";
import type { RoomShareCardRecord } from "./storage/room.js";

const log = getLogger("share-card");
const execFileAsync = promisify(execFile);

export const SHARE_METADATA_CACHE_TTL_MS = 30_000;
export const SHARE_IMAGE_CACHE_TTL_MS = 60_000;
export const SHARE_IMAGE_WIDTH = 1200;
export const SHARE_IMAGE_HEIGHT = 630;

const MAX_ROOM_NAME_LENGTH = 64;
const MAX_META_TITLE_LENGTH = 80;
const MAX_META_DESCRIPTION_LENGTH = 180;
const MAX_SVG_BYTES = 64 * 1024;
const MAX_PNG_BYTES = 1_500_000;
const MAX_CACHE_ENTRIES = 256;
const DEFAULT_TITLE = "一起看 · OpenTogetherTube 中文版";
const DEFAULT_DESCRIPTION =
	"免注册创建观影房间，分享链接即可与好友实时同步播放视频、聊天、排片与管理权限。";
const DEFAULT_SVG_TITLE = "和朋友一起同步看视频";
const DEFAULT_SVG_TEXT = "开个房间，分享链接即可实时同步播放、聊天与排片";
const DEFAULT_SVG_META = "免注册开房 · 浏览器即可使用";

const SERVICE_LABELS: Record<string, string> = {
	youtube: "YouTube",
	vimeo: "Vimeo",
	direct: "直链视频",
	hls: "HLS 流",
	dash: "DASH 流",
	tubi: "Tubi",
	reddit: "Reddit",
	googledrive: "Google Drive",
	peertube: "PeerTube",
	pluto: "Pluto TV",
	invidious: "Invidious",
	odysee: "Odysee",
	bilibili: "哔哩哔哩",
};

const CJK_FONT_PATHS = [
	"/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
	"/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
	"/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
	"/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
	"/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
	"/System/Library/Fonts/PingFang.ttc",
	"/System/Library/Fonts/STHeiti Medium.ttc",
	"/Library/Fonts/Arial Unicode.ttf",
	"C:\\Windows\\Fonts\\msyh.ttc",
];

const SVG_FONT_FAMILY =
	"'Noto Sans CJK SC', 'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', 'WenQuanYi Micro Hei', 'Hiragino Sans GB', sans-serif";

const CONTROL_CHARS_RE = /\p{Cc}+/gu;
const TRAILING_SLASHES_RE = /\/+$/;
const ROOM_ROUTE_RE = /^\/(?:room|rooms|r)\/([^/]+)\/?$/i;
const TITLE_TAG_RE = /<title>[\s\S]*?<\/title>/i;
const HEAD_END_RE = /<\/head>/i;
const META_TAG_RE = /<meta\b[^>]*>/gi;
const META_CONTENT_ATTR_RE = /\bcontent\s*=\s*"/i;
const META_CONTENT_RE = /\bcontent\s*=\s*"[^"]*"/i;
const SELF_CLOSING_END_RE = /\/>\s*$/;
const TAG_END_RE = />\s*$/;
const WIDE_CHAR_RE =
	/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;
const CJK_LANG_RE = /(^|\|)zh(-[a-z]+)?(\||$)/i;

export interface RoomShareInfo {
	name: string;
	title: string;
	description: string;
	users: number;
	videoTitle: string | null;
	service: string | null;
}

interface MetadataCacheEntry {
	expiresAt: number;
	info: RoomShareInfo | null;
}

interface CardCacheEntry {
	expiresAt: number;
	svg: string;
	png?: Buffer;
	pngPending?: Promise<Buffer>;
}

const metadataCache = new Map<string, MetadataCacheEntry>();
const metadataPending = new Map<string, Promise<RoomShareInfo | null>>();
const cardCache = new Map<string, CardCacheEntry>();

type SharpFactory = typeof import("sharp").default;
let sharpLoader: Promise<SharpFactory | null> | null = null;
let defaultPngPromise: Promise<Buffer> | null = null;
let cjkFontPromise: Promise<boolean> | null = null;
let cjkFontProbe: () => Promise<boolean> = detectCjkFont;

function normalizeText(value: string | null | undefined): string {
	return (value ?? "").replace(CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim();
}

function truncateText(value: string, maxLength: number): string {
	const chars = Array.from(value);
	if (chars.length <= maxLength) {
		return value;
	}
	return chars.slice(0, Math.max(1, maxLength - 1)).join("") + "…";
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, char => {
		switch (char) {
			case "&":
				return "&amp;";
			case "<":
				return "&lt;";
			case ">":
				return "&gt;";
			case '"':
				return "&quot;";
			default:
				return "&#39;";
		}
	});
}

function escapeXml(value: string): string {
	return escapeHtml(value).replace(/\r/g, "&#13;").replace(/\n/g, "&#10;");
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isValidRoomShareName(name: string): boolean {
	return (
		name.length >= 1 &&
		name.length <= MAX_ROOM_NAME_LENGTH &&
		ROOM_NAME_REGEX.test(name) &&
		!name.includes("..")
	);
}

/** Extract a room name from a SPA request path, rejecting malformed or traversal attempts. */
export function roomNameFromPath(requestPath: string, baseUrl = ""): string | null {
	let request = requestPath;
	const base = baseUrl === "/" ? "" : baseUrl.replace(TRAILING_SLASHES_RE, "");
	if (base) {
		if (!request.startsWith(`${base}/`)) {
			return null;
		}
		request = request.slice(base.length);
	}
	const match = ROOM_ROUTE_RE.exec(request);
	if (!match) {
		return null;
	}
	let name: string;
	try {
		name = decodeURIComponent(match[1]);
	} catch {
		return null;
	}
	return isValidRoomShareName(name) ? name : null;
}

/** Canonical absolute origin (including base_url) used by link previews. */
export function publicSiteOrigin(): string {
	const hostname = conf.get("hostname") || "localhost";
	const isLocal =
		hostname.startsWith("localhost") ||
		hostname.startsWith("127.") ||
		hostname.startsWith("[::1]");
	const rawBase = conf.get("base_url") || "";
	const base = rawBase === "/" ? "" : rawBase.replace(TRAILING_SLASHES_RE, "");
	const prefixed = base && !base.startsWith("/") ? `/${base}` : base;
	return `${isLocal ? "http" : "https"}://${hostname}${prefixed}`;
}

function publicVideoTitle(video: Video | null | undefined): string | null {
	const title = normalizeText(video?.title);
	return title ? truncateText(title, MAX_META_TITLE_LENGTH) : null;
}

function infoFromLoadedRoom(room: Room): RoomShareInfo | null {
	if (room.visibility !== Visibility.Public || room.hasPassword) {
		return null;
	}
	const source = sanitizePublicVideoSource(room.currentSource);
	return {
		name: room.name,
		title: normalizeText(room.title),
		description: normalizeText(room.description),
		users: room.realusers.length,
		videoTitle: publicVideoTitle(source),
		service: source?.service ?? null,
	};
}

function infoFromStoredRoom(row: RoomShareCardRecord): RoomShareInfo | null {
	if (row.visibility !== Visibility.Public || row.hasPassword) {
		return null;
	}
	const source = sanitizePublicVideoSource(row.currentSource);
	return {
		name: row.name,
		title: normalizeText(row.title),
		description: normalizeText(row.description),
		users: 0,
		videoTitle: publicVideoTitle(source),
		service: source?.service ?? null,
	};
}

function rememberMetadata(key: string, info: RoomShareInfo | null): void {
	if (metadataCache.size >= MAX_CACHE_ENTRIES && !metadataCache.has(key)) {
		const oldest = metadataCache.keys().next().value;
		if (oldest !== undefined) {
			metadataCache.delete(oldest);
		}
	}
	metadataCache.set(key, { expiresAt: Date.now() + SHARE_METADATA_CACHE_TTL_MS, info });
}

/** Resolve public room preview data; private, unlisted, locked and missing rooms return null. */
export async function resolveRoomShareInfo(roomName: string): Promise<RoomShareInfo | null> {
	if (!isValidRoomShareName(roomName)) {
		return null;
	}
	const loaded = getLoadedRoom(roomName);
	if (loaded) {
		return infoFromLoadedRoom(loaded);
	}
	const key = roomName.toLowerCase();
	const cached = metadataCache.get(key);
	if (cached && cached.expiresAt > Date.now()) {
		return cached.info;
	}
	const pending = metadataPending.get(key);
	if (pending) {
		return pending;
	}
	const lookup = (async () => {
		try {
			const row = await storage.getRoomShareCardByName(roomName);
			const info = row ? infoFromStoredRoom(row) : null;
			rememberMetadata(key, info);
			return info;
		} catch (error) {
			// Fail closed: a storage error must not turn a private room into a public preview.
			log.error(
				`Failed to load share card metadata for room ${roomName}: ${
					error instanceof Error ? error.message : String(error)
				}`,
			);
			return null;
		} finally {
			metadataPending.delete(key);
		}
	})();
	metadataPending.set(key, lookup);
	return lookup;
}

function serviceLabel(service: string | null): string {
	if (!service) {
		return "";
	}
	return SERVICE_LABELS[service] ?? truncateText(service, 20);
}

function shareDescription(info: RoomShareInfo): string {
	const parts: string[] = [];
	if (info.description) {
		parts.push(info.description);
	}
	if (info.videoTitle) {
		parts.push(`正在看：${info.videoTitle}`);
	}
	if (info.users > 0) {
		parts.push(`${info.users} 人在线`);
	}
	if (parts.length === 0) {
		parts.push("和朋友一起实时同步看视频、聊天与排片。");
	}
	return truncateText(normalizeText(parts.join(" · ")), MAX_META_DESCRIPTION_LENGTH);
}

function setTitle(html: string, title: string): string {
	const replacement = `<title>${escapeHtml(title)}</title>`;
	if (TITLE_TAG_RE.test(html)) {
		return html.replace(TITLE_TAG_RE, () => replacement);
	}
	return insertBeforeHeadEnd(html, replacement);
}

function insertBeforeHeadEnd(html: string, tag: string): string {
	if (HEAD_END_RE.test(html)) {
		return html.replace(HEAD_END_RE, () => `${tag}\n</head>`);
	}
	return `${html}\n${tag}`;
}

function replaceMetaContent(tag: string, content: string): string {
	const escaped = escapeHtml(content);
	if (META_CONTENT_ATTR_RE.test(tag)) {
		return tag.replace(META_CONTENT_RE, () => `content="${escaped}"`);
	}
	if (SELF_CLOSING_END_RE.test(tag)) {
		return tag.replace(SELF_CLOSING_END_RE, () => ` content="${escaped}" />`);
	}
	return tag.replace(TAG_END_RE, () => ` content="${escaped}">`);
}

function setMeta(html: string, kind: "name" | "property", key: string, content: string): string {
	let found = false;
	const matcher = new RegExp(`\\b${kind}\\s*=\\s*"${escapeRegExp(key)}"`, "i");
	const updated = html.replace(META_TAG_RE, tag => {
		if (!matcher.test(tag)) {
			return tag;
		}
		found = true;
		return replaceMetaContent(tag, content);
	});
	if (found) {
		return updated;
	}
	return insertBeforeHeadEnd(updated, `<meta ${kind}="${key}" content="${escapeHtml(content)}">`);
}

export interface RoomShareHtmlOptions {
	roomName: string;
	info: RoomShareInfo | null;
	siteOrigin: string;
}

/** Render index.html with escaped Open Graph and Twitter card metadata for a room link. */
export function renderRoomShareHtml(html: string, options: RoomShareHtmlOptions): string {
	const { roomName, info, siteOrigin } = options;
	const encodedName = encodeURIComponent(roomName);
	const pageUrl = `${siteOrigin}/room/${encodedName}`;
	let title: string;
	let description: string;
	let imageUrl: string;
	if (info) {
		const roomTitle =
			truncateText(normalizeText(info.title), MAX_META_TITLE_LENGTH) || "一起看房间";
		title = `${roomTitle} · 一起看`;
		description = shareDescription(info);
		imageUrl = `${siteOrigin}/api/room/${encodedName}/og-image.png`;
	} else {
		title = DEFAULT_TITLE;
		description = DEFAULT_DESCRIPTION;
		imageUrl = `${siteOrigin}/og-default.png`;
	}
	let result = setTitle(html, title);
	result = setMeta(result, "name", "description", description);
	result = setMeta(result, "property", "og:title", title);
	result = setMeta(result, "property", "og:description", description);
	result = setMeta(result, "property", "og:url", pageUrl);
	result = setMeta(result, "property", "og:image", imageUrl);
	result = setMeta(result, "property", "og:image:width", String(SHARE_IMAGE_WIDTH));
	result = setMeta(result, "property", "og:image:height", String(SHARE_IMAGE_HEIGHT));
	result = setMeta(result, "name", "twitter:card", "summary_large_image");
	result = setMeta(result, "name", "twitter:title", title);
	result = setMeta(result, "name", "twitter:description", description);
	result = setMeta(result, "name", "twitter:image", imageUrl);
	if (!info) {
		result = setMeta(result, "name", "robots", "noindex");
	}
	return result;
}

/** Build the final SPA response for a request path; non-room routes are untouched. */
export async function renderSpaHtml(
	html: string,
	requestPath: string,
	options: { baseUrl?: string; siteOrigin?: string } = {},
): Promise<string> {
	const baseUrl = options.baseUrl ?? conf.get("base_url");
	const roomName = roomNameFromPath(requestPath, baseUrl);
	if (!roomName) {
		return html;
	}
	const info = await resolveRoomShareInfo(roomName);
	return renderRoomShareHtml(html, {
		roomName,
		info,
		siteOrigin: options.siteOrigin ?? publicSiteOrigin(),
	});
}

function visualUnits(char: string): number {
	return WIDE_CHAR_RE.test(char) ? 2 : 1;
}

function wrapVisualText(text: string, maxUnits: number, maxLines: number): string[] {
	const chars = Array.from(text);
	const lines: string[] = [];
	let line = "";
	let width = 0;
	let truncated = false;
	for (const char of chars) {
		const charWidth = visualUnits(char);
		if (width + charWidth > maxUnits && line) {
			if (lines.length === maxLines - 1) {
				truncated = true;
				break;
			}
			lines.push(line);
			line = "";
			width = 0;
		}
		if (width + charWidth > maxUnits) {
			truncated = true;
			break;
		}
		line += char;
		width += charWidth;
	}
	if (line) {
		lines.push(line);
	}
	if (lines.length === 0) {
		return [""];
	}
	if (truncated) {
		const last = Array.from(lines[lines.length - 1]);
		let lastWidth = last.reduce((total, char) => total + visualUnits(char), 0);
		while (last.length > 0 && lastWidth + 1 > maxUnits) {
			const removed = last.pop();
			if (removed) {
				lastWidth -= visualUnits(removed);
			}
		}
		lines[lines.length - 1] = last.join("") + "…";
	}
	return lines;
}

function statusLines(info: RoomShareInfo | null): { title: string; meta: string[] } {
	if (!info) {
		return {
			title: DEFAULT_SVG_TEXT,
			meta: [DEFAULT_SVG_META],
		};
	}
	const meta: string[] = [];
	meta.push(info.users > 0 ? `${info.users} 人在线` : "还没有人加入");
	const service = serviceLabel(info.service);
	if (service) {
		meta.push(`片源：${service}`);
	}
	const video = info.videoTitle
		? `正在播放：${truncateText(info.videoTitle, 60)}`
		: "等待添加视频";
	return { title: video, meta };
}

/** Render the 1200x630 SVG share image. All dynamic text is XML-escaped and truncated. */
export function renderRoomShareSvg(info: RoomShareInfo | null): string {
	const title = info
		? truncateText(normalizeText(info.title), MAX_META_TITLE_LENGTH) || "一起看房间"
		: DEFAULT_SVG_TITLE;
	const titleLines = wrapVisualText(title, 32, 2);
	const status = statusLines(info);
	const statusTitle = wrapVisualText(status.title, 48, 1)[0];
	const metaLine = wrapVisualText(status.meta.join(" · "), 62, 1)[0];
	const titleStartY = titleLines.length === 1 ? 300 : 258;
	const titleLineHeight = 82;
	const titleMarkup = titleLines
		.map(
			(line, index) =>
				`<text x="72" y="${titleStartY + index * titleLineHeight}" font-family="${SVG_FONT_FAMILY}" font-size="64" font-weight="700" fill="#f5f7ff">${escapeXml(line)}</text>`,
		)
		.join("\n  ");
	const label = info ? "一起看房间分享卡片" : "一起看分享卡片";
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" viewBox="0 0 ${SHARE_IMAGE_WIDTH} ${SHARE_IMAGE_HEIGHT}" role="img" aria-label="${escapeXml(label)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0c0d10"/>
      <stop offset="1" stop-color="#161b31"/>
    </linearGradient>
  </defs>
  <rect width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" fill="url(#bg)"/>
  <rect x="0" y="0" width="${SHARE_IMAGE_WIDTH}" height="10" fill="#5b8cff"/>
  <circle cx="1080" cy="120" r="220" fill="#5b8cff" opacity="0.12"/>
  <circle cx="1160" cy="560" r="160" fill="#ff6b9a" opacity="0.10"/>
  <text x="72" y="112" font-family="${SVG_FONT_FAMILY}" font-size="34" font-weight="700" fill="#8fb0ff">一起看 · OpenTogetherTube</text>
  ${titleMarkup}
  <text x="72" y="438" font-family="${SVG_FONT_FAMILY}" font-size="30" fill="#cbd5e1">${escapeXml(statusTitle)}</text>
  <text x="72" y="508" font-family="${SVG_FONT_FAMILY}" font-size="26" fill="#93a4c8">${escapeXml(metaLine)}</text>
  <text x="72" y="578" font-family="${SVG_FONT_FAMILY}" font-size="22" fill="#6f7fa6">同步观看 · 聊天 · 排片</text>
</svg>
`;
}

function clientFileCandidates(filename: string): string[] {
	const candidates: string[] = [];
	for (const relative of [
		path.join("..", "client", "dist", filename),
		path.join("..", "client", "public", filename),
		path.join("client", "dist", filename),
		path.join("client", "public", filename),
	]) {
		candidates.push(path.resolve(process.cwd(), relative));
	}
	try {
		const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
		candidates.push(
			path.resolve(moduleDirectory, "..", "client", "public", filename),
			path.resolve(moduleDirectory, "..", "..", "client", "public", filename),
			path.resolve(moduleDirectory, "..", "..", "client", "dist", filename),
		);
	} catch {
		// import.meta.url is unavailable in some bundled runtimes.
	}
	return [...new Set(candidates)];
}

async function loadSharp(): Promise<SharpFactory | null> {
	if (!sharpLoader) {
		sharpLoader = (async () => {
			try {
				const module = await import("sharp");
				return module.default ?? (module as unknown as SharpFactory);
			} catch (error) {
				log.warn(
					`Share card rasterizer unavailable, using the static image: ${
						error instanceof Error ? error.message : String(error)
					}`,
				);
				return null;
			}
		})();
	}
	return sharpLoader;
}

async function rasterizeSvg(svg: string): Promise<Buffer | null> {
	try {
		const sharp = await loadSharp();
		if (!sharp) {
			return null;
		}
		const png = await sharp(Buffer.from(svg, "utf8"), { density: 72 })
			.png({ compressionLevel: 9 })
			.toBuffer();
		if (png.length === 0 || png.length > MAX_PNG_BYTES) {
			return null;
		}
		return png;
	} catch (error) {
		log.warn(
			`Failed to rasterize share card: ${
				error instanceof Error ? error.message : String(error)
			}`,
		);
		return null;
	}
}

async function fileExists(filename: string): Promise<boolean> {
	try {
		await fs.promises.access(filename);
		return true;
	} catch {
		return false;
	}
}

async function detectCjkFont(): Promise<boolean> {
	for (const filename of CJK_FONT_PATHS) {
		if (await fileExists(filename)) {
			return true;
		}
	}
	try {
		const { stdout } = await execFileAsync(
			"fc-match",
			["-f", "%{lang}", "sans-serif:lang=zh"],
			{ timeout: 1500 },
		);
		return CJK_LANG_RE.test(stdout);
	} catch {
		return false;
	}
}

async function hasCjkFont(): Promise<boolean> {
	if (!cjkFontPromise) {
		cjkFontPromise = (async () => {
			try {
				return await cjkFontProbe();
			} catch {
				return false;
			}
		})();
	}
	return cjkFontPromise;
}

/** Static default image used for private rooms, missing rooms and rasterizer fallbacks. */
export async function getDefaultSharePng(): Promise<Buffer> {
	if (!defaultPngPromise) {
		defaultPngPromise = (async () => {
			for (const filename of clientFileCandidates("og-default.png")) {
				try {
					return await fs.promises.readFile(filename);
				} catch {
					// Try the next candidate path.
				}
			}
			const generated = await rasterizeSvg(renderRoomShareSvg(null));
			if (generated) {
				return generated;
			}
			throw new Error("Default share card image is unavailable");
		})();
	}
	try {
		return await defaultPngPromise;
	} catch (error) {
		defaultPngPromise = null;
		throw error;
	}
}

function rememberCard(key: string, entry: CardCacheEntry): void {
	if (cardCache.size >= MAX_CACHE_ENTRIES && !cardCache.has(key)) {
		const oldest = cardCache.keys().next().value;
		if (oldest !== undefined) {
			cardCache.delete(oldest);
		}
	}
	cardCache.delete(key);
	cardCache.set(key, entry);
}

function cachedCard(key: string): CardCacheEntry | undefined {
	const entry = cardCache.get(key);
	if (!entry) {
		return undefined;
	}
	if (entry.expiresAt <= Date.now()) {
		cardCache.delete(key);
		return undefined;
	}
	cardCache.delete(key);
	cardCache.set(key, entry);
	return entry;
}

/** Render or read the cached SVG for a room; non-public rooms receive the default card. */
export async function getRoomShareCardSvg(roomName: string): Promise<string> {
	const info = await resolveRoomShareInfo(roomName);
	if (!info) {
		return renderRoomShareSvg(null);
	}
	const key = roomName.toLowerCase();
	const cached = cachedCard(key);
	if (cached) {
		return cached.svg;
	}
	const svg = renderRoomShareSvg(info);
	if (Buffer.byteLength(svg, "utf8") <= MAX_SVG_BYTES) {
		rememberCard(key, { expiresAt: Date.now() + SHARE_IMAGE_CACHE_TTL_MS, svg });
	}
	return svg;
}

async function pngForEntry(entry: CardCacheEntry): Promise<Buffer> {
	if (entry.png) {
		return entry.png;
	}
	if (entry.pngPending) {
		return entry.pngPending;
	}
	const pending = (async () => {
		let png: Buffer | null = null;
		if (await hasCjkFont()) {
			png = await rasterizeSvg(entry.svg);
		}
		const result = png ?? (await getDefaultSharePng());
		entry.png = result;
		delete entry.pngPending;
		return result;
	})();
	entry.pngPending = pending;
	try {
		return await pending;
	} finally {
		if (entry.pngPending === pending) {
			delete entry.pngPending;
		}
	}
}

/** Render or read the cached PNG for a room; falls back to the static default image. */
export async function getRoomShareCardPng(roomName: string): Promise<Buffer> {
	const info = await resolveRoomShareInfo(roomName);
	if (!info) {
		return getDefaultSharePng();
	}
	const key = roomName.toLowerCase();
	let entry = cachedCard(key);
	if (!entry) {
		const svg = renderRoomShareSvg(info);
		if (Buffer.byteLength(svg, "utf8") > MAX_SVG_BYTES) {
			return getDefaultSharePng();
		}
		entry = { expiresAt: Date.now() + SHARE_IMAGE_CACHE_TTL_MS, svg };
		rememberCard(key, entry);
	}
	return pngForEntry(entry);
}

export function clearShareCardCachesForTests(): void {
	metadataCache.clear();
	metadataPending.clear();
	cardCache.clear();
	defaultPngPromise = null;
	cjkFontPromise = null;
	cjkFontProbe = detectCjkFont;
	sharpLoader = null;
}

export function setShareCardFontProbeForTests(probe: (() => Promise<boolean>) | null): void {
	cjkFontProbe = probe ?? detectCjkFont;
	cjkFontPromise = null;
}
