import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { ROOM_NAME_REGEX } from "ott-common/constants.js";
import { Visibility } from "ott-common/models/types.js";
import type { Video } from "ott-common/models/video.js";
import { getLogger } from "./logger.js";
import { getNativeAddon } from "./native-bridge.js";
import { conf } from "./ott-config.js";
import { sanitizePublicVideoSource } from "./public-video-source.js";
import type { Room } from "./room.js";
import { getLoadedRoom } from "./roommanager.js";
import storage from "./storage.js";
import type { RoomShareCardRecord } from "./storage/room.js";

const log = getLogger("share-card");
const execFileAsync = promisify(execFile);

export type ShareCardLocale = "zh-CN" | "en";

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

interface ShareCopy {
	defaultTitle: string;
	defaultDescription: string;
	defaultSvgTitle: string;
	defaultSvgText: string;
	defaultSvgMetaPills: string[];
	roomFallbackTitle: string;
	brandSuffix: string;
	brandTag: string;
	nowWatchingPrefix: string;
	nowPlayingPrefix: string;
	sourcePrefix: string;
	onlineCount: (count: number) => string;
	emptyRoom: string;
	waitingForVideo: string;
	fallbackDescription: string;
	stageLive: string;
	stageInvite: string;
	stageDefault: string;
	stageSubtitleDefault: string;
	stageRightWaiting: string;
	stageRightDefault: string;
	featureSync: string;
	featureChat: string;
	featureQueue: string;
	footerRoom: string;
	footerDefault: string;
	ariaRoom: string;
	ariaDefault: string;
	directLabel: string;
	hlsLabel: string;
	dashLabel: string;
	bilibiliLabel: string;
}

const SHARE_COPY: Record<ShareCardLocale, ShareCopy> = {
	"zh-CN": {
		defaultTitle: "一起看 · OpenTogetherTube 中文版",
		defaultDescription:
			"免注册创建观影房间，分享链接即可与好友实时同步播放视频、聊天、排片与管理权限。",
		defaultSvgTitle: "和朋友一起同步看视频",
		defaultSvgText: "开个房间，分享链接即可实时同步播放、聊天与排片",
		defaultSvgMetaPills: ["免注册开房", "浏览器即可使用"],
		roomFallbackTitle: "一起看房间",
		brandSuffix: "一起看",
		brandTag: "一起看",
		nowWatchingPrefix: "正在看：",
		nowPlayingPrefix: "正在播放：",
		sourcePrefix: "片源：",
		onlineCount: count => `${count} 人在线`,
		emptyRoom: "还没有人加入",
		waitingForVideo: "等待添加视频",
		fallbackDescription: "和朋友一起实时同步看视频、聊天与排片。",
		stageLive: "同步放映中",
		stageInvite: "邀请加入放映室",
		stageDefault: "实时同步观影",
		stageSubtitleDefault: "同步进度 · 弹幕聊天 · 共同排片",
		stageRightWaiting: "等待加入",
		stageRightDefault: "免注册开房",
		featureSync: "毫秒同步",
		featureChat: "弹幕聊天",
		featureQueue: "共同排片",
		footerRoom: "打开链接即可加入房间，与好友实时同步观影",
		footerDefault: "免注册开房，分享链接即可与好友一起同步观影",
		ariaRoom: "一起看房间分享卡片",
		ariaDefault: "一起看分享卡片",
		directLabel: "直链视频",
		hlsLabel: "HLS 流",
		dashLabel: "DASH 流",
		bilibiliLabel: "哔哩哔哩",
	},
	en: {
		defaultTitle: "OpenTogetherTube · Watch Videos Together",
		defaultDescription:
			"Create a room without signing up and watch videos in sync with friends, complete with chat, shared queues and room controls.",
		defaultSvgTitle: "Watch Videos in Sync Together",
		defaultSvgText: "Create a room and share the link to sync playback, chat and queue",
		defaultSvgMetaPills: ["No Sign-Up", "Runs in Browser"],
		roomFallbackTitle: "Watch Room",
		brandSuffix: "OpenTogetherTube",
		brandTag: "Watch Together",
		nowWatchingPrefix: "Now watching: ",
		nowPlayingPrefix: "Now playing: ",
		sourcePrefix: "Source: ",
		onlineCount: count => `${count} ${count === 1 ? "viewer" : "viewers"} online`,
		emptyRoom: "No viewers yet",
		waitingForVideo: "Waiting for a video",
		fallbackDescription: "Watch videos in real-time sync with friends, chat and shared queues.",
		stageLive: "Live Watch Party",
		stageInvite: "Join Screening Room",
		stageDefault: "Real-Time Sync",
		stageSubtitleDefault: "Synced Playback · Live Chat · Shared Queue",
		stageRightWaiting: "Waiting",
		stageRightDefault: "No Sign-Up",
		featureSync: "Frame Sync",
		featureChat: "Live Chat",
		featureQueue: "Shared Queue",
		footerRoom: "Open the link to join the room and watch in sync",
		footerDefault: "Create a room in seconds and watch together in your browser",
		ariaRoom: "OpenTogetherTube room share card",
		ariaDefault: "OpenTogetherTube share card",
		directLabel: "Direct Video",
		hlsLabel: "HLS Stream",
		dashLabel: "DASH Stream",
		bilibiliLabel: "Bilibili",
	},
};

/** Resolve share-card language from explicit query param or Accept-Language header (defaults to zh-CN). */
export function resolveShareCardLocale(
	acceptLanguage?: string | null,
	explicitLang?: string | null,
): ShareCardLocale {
	const explicit = (explicitLang ?? "").trim().toLowerCase();
	if (explicit) {
		if (explicit.startsWith("zh")) {
			return "zh-CN";
		}
		if (explicit.startsWith("en")) {
			return "en";
		}
	}
	const header = (acceptLanguage ?? "").trim().toLowerCase();
	if (!header) {
		return "zh-CN";
	}
	const firstPrimary = header.split(",")[0]?.split(";")[0]?.trim() ?? "";
	if (firstPrimary.startsWith("zh")) {
		return "zh-CN";
	}
	if (firstPrimary.startsWith("en")) {
		return "en";
	}
	return "zh-CN";
}

const SERVICE_LABELS: Record<string, string> = {
	youtube: "YouTube",
	vimeo: "Vimeo",
	tubi: "Tubi",
	reddit: "Reddit",
	googledrive: "Google Drive",
	peertube: "PeerTube",
	pluto: "Pluto TV",
	invidious: "Invidious",
	odysee: "Odysee",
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

function serviceLabel(service: string | null, locale: ShareCardLocale): string {
	if (!service) {
		return "";
	}
	const copy = SHARE_COPY[locale];
	switch (service) {
		case "direct":
			return copy.directLabel;
		case "hls":
			return copy.hlsLabel;
		case "dash":
			return copy.dashLabel;
		case "bilibili":
			return copy.bilibiliLabel;
		default:
			return SERVICE_LABELS[service] ?? truncateText(service, 20);
	}
}

function shareDescription(info: RoomShareInfo, locale: ShareCardLocale): string {
	const copy = SHARE_COPY[locale];
	const parts: string[] = [];
	if (info.description) {
		parts.push(info.description);
	}
	if (info.videoTitle) {
		parts.push(`${copy.nowWatchingPrefix}${info.videoTitle}`);
	}
	if (info.users > 0) {
		parts.push(copy.onlineCount(info.users));
	}
	if (parts.length === 0) {
		parts.push(copy.fallbackDescription);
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
	locale?: ShareCardLocale;
}

/** Render index.html with escaped Open Graph and Twitter card metadata for a room link. */
export function renderRoomShareHtml(html: string, options: RoomShareHtmlOptions): string {
	const { roomName, info, siteOrigin, locale = "zh-CN" } = options;
	const copy = SHARE_COPY[locale];
	const encodedName = encodeURIComponent(roomName);
	const pageUrl = `${siteOrigin}/room/${encodedName}`;
	const langSuffix = locale === "en" ? "?lang=en" : "";
	let title: string;
	let description: string;
	let imageUrl: string;
	if (info) {
		const roomTitle =
			truncateText(normalizeText(info.title), MAX_META_TITLE_LENGTH) ||
			copy.roomFallbackTitle;
		title = `${roomTitle} · ${copy.brandSuffix}`;
		description = shareDescription(info, locale);
		imageUrl = `${siteOrigin}/api/room/${encodedName}/og-image.png${langSuffix}`;
	} else {
		title = copy.defaultTitle;
		description = copy.defaultDescription;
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

/** Build the final SPA response for a request path; non-room routes only get the canonical origin. */
export async function renderSpaHtml(
	html: string,
	requestPath: string,
	options: {
		baseUrl?: string;
		siteOrigin?: string;
		acceptLanguage?: string;
		locale?: ShareCardLocale;
	} = {},
): Promise<string> {
	const baseUrl = options.baseUrl ?? conf.get("base_url");
	const siteOrigin = options.siteOrigin ?? publicSiteOrigin();
	// The SPA can be opened through a raw IP / alternate host; invite links must still use the
	// configured public origin or chat apps refuse to generate link previews for them.
	let result = setMeta(html, "name", "ott-public-origin", siteOrigin);
	const roomName = roomNameFromPath(requestPath, baseUrl);
	if (!roomName) {
		return result;
	}
	const info = await resolveRoomShareInfo(roomName);
	const locale = options.locale ?? resolveShareCardLocale(options.acceptLanguage);
	result = renderRoomShareHtml(result, {
		roomName,
		info,
		siteOrigin,
		locale,
	});
	return result;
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

function statusLines(
	info: RoomShareInfo | null,
	locale: ShareCardLocale,
): { title: string; meta: string[] } {
	const copy = SHARE_COPY[locale];
	if (!info) {
		return {
			title: copy.defaultSvgText,
			meta: copy.defaultSvgMetaPills,
		};
	}
	const meta: string[] = [];
	meta.push(info.users > 0 ? copy.onlineCount(info.users) : copy.emptyRoom);
	const service = serviceLabel(info.service, locale);
	if (service) {
		meta.push(`${copy.sourcePrefix}${service}`);
	}
	const video = info.videoTitle
		? `${copy.nowPlayingPrefix}${truncateText(info.videoTitle, 60)}`
		: copy.waitingForVideo;
	return { title: video, meta };
}

function badgeWidth(text: string, fontSize: number, padX: number): number {
	const units = Array.from(text).reduce((sum, ch) => sum + visualUnits(ch), 0);
	return Math.round(units * fontSize * 0.51 + padX * 2);
}

/** Render the 1200x630 SVG share image. All dynamic text is XML-escaped and truncated. */
export function renderRoomShareSvg(
	info: RoomShareInfo | null,
	locale: ShareCardLocale = "zh-CN",
): string {
	const copy = SHARE_COPY[locale];
	const title = info
		? truncateText(normalizeText(info.title), MAX_META_TITLE_LENGTH) || copy.roomFallbackTitle
		: copy.defaultSvgTitle;
	const titleLines = wrapVisualText(title, 28, 2);
	const status = statusLines(info, locale);
	const statusTitle = wrapVisualText(status.title, 46, 1)[0];
	const metaBadges = status.meta.map(item => wrapVisualText(item, 28, 1)[0]);
	const titleStartY = titleLines.length === 1 ? 276 : 244;
	const titleLineHeight = 76;
	const titleMarkup = titleLines
		.map(
			(line, index) =>
				`<text x="80" y="${titleStartY + index * titleLineHeight}" font-family="${SVG_FONT_FAMILY}" font-size="64" font-weight="700" letter-spacing="-1.2" fill="#f5f6fa">${escapeXml(line)}</text>`,
		)
		.join("\n  ");

	const statusPillY = titleLines.length === 1 ? 332 : 362;
	const metaPillY = statusPillY + 64;
	let badgeCursorX = 80;
	const metaMarkup = metaBadges
		.map((text, idx) => {
			const hasDot = idx === 0 && info !== null && info.users > 0;
			const w = badgeWidth(text, 20, 18) + (hasDot ? 14 : 0);
			const x = badgeCursorX;
			badgeCursorX += w + 12;
			const dotMarkup = hasDot
				? `<circle cx="${x + 18}" cy="${metaPillY + 19}" r="4.5" fill="#52c985"/>`
				: "";
			const textX = hasDot ? x + 30 : x + 18;
			return `<g>
    <rect x="${x}" y="${metaPillY}" width="${w}" height="38" rx="19" fill="#181b24" stroke="#ffffff" stroke-opacity="0.11" stroke-width="1"/>
    ${dotMarkup}
    <text x="${textX}" y="${metaPillY + 25}" font-family="${SVG_FONT_FAMILY}" font-size="20" font-weight="500" fill="#c6cfde">${escapeXml(text)}</text>
  </g>`;
		})
		.join("\n  ");

	const stageBadgeText = info
		? info.users > 0
			? copy.stageLive
			: copy.stageInvite
		: copy.stageDefault;
	const stageBadgeW = badgeWidth(stageBadgeText, 18, 18) + 14;
	const stageBadgeX = 1120 - stageBadgeW;
	const stageSubtitle = info?.videoTitle
		? wrapVisualText(info.videoTitle, 40, 1)[0]
		: copy.stageSubtitleDefault;
	const stageRightLabel = info
		? info.users > 0
			? copy.onlineCount(info.users)
			: copy.stageRightWaiting
		: copy.stageRightDefault;
	const footerCopy = info ? copy.footerRoom : copy.footerDefault;
	const label = info ? copy.ariaRoom : copy.ariaDefault;

	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" viewBox="0 0 ${SHARE_IMAGE_WIDTH} ${SHARE_IMAGE_HEIGHT}" role="img" aria-label="${escapeXml(label)}">
  <defs>
    <linearGradient id="canvas-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0a0b0f"/>
      <stop offset="0.55" stop-color="#0f1118"/>
      <stop offset="1" stop-color="#131722"/>
    </linearGradient>
    <radialGradient id="ambient-teal" cx="0.78" cy="0.22" r="0.55">
      <stop offset="0" stop-color="#82c4c4" stop-opacity="0.16"/>
      <stop offset="0.6" stop-color="#42a5f5" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#0a0b0f" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="ambient-gold" cx="0.18" cy="0.88" r="0.52">
      <stop offset="0" stop-color="#ffb300" stop-opacity="0.11"/>
      <stop offset="1" stop-color="#0a0b0f" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="screen-grad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1a1f2e"/>
      <stop offset="0.55" stop-color="#121621"/>
      <stop offset="1" stop-color="#0d1018"/>
    </linearGradient>
    <linearGradient id="progress-grad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ffb300"/>
      <stop offset="1" stop-color="#82c4c4"/>
    </linearGradient>
    <pattern id="cinema-grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#ffffff" stroke-opacity="0.03" stroke-width="1"/>
    </pattern>
  </defs>

  <!-- Quiet Cinema Obsidian Backdrop -->
  <rect width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" fill="url(#canvas-bg)"/>
  <rect width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" fill="url(#cinema-grid)"/>
  <rect width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" fill="url(#ambient-teal)"/>
  <rect width="${SHARE_IMAGE_WIDTH}" height="${SHARE_IMAGE_HEIGHT}" fill="url(#ambient-gold)"/>

  <!-- Delicate outer frame -->
  <rect x="28" y="28" width="1144" height="574" rx="24" fill="none" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>

  <!-- Top Brand Row (y=76) -->
  <g transform="translate(80, 74) scale(0.32)">
    <rect x="49.23" y="45.29" width="78.77" height="70.89" rx="4" fill="#626262"/>
    <rect x="96.49" y="45.29" width="31.50" height="70.89" rx="4" fill="#7d4aef"/>
    <circle cx="112.25" cy="27.56" r="15.75" fill="#7d4aef"/>
    <rect x="49.23" y="45.29" width="31.51" height="70.89" rx="4" fill="#42a5f5"/>
    <circle cx="64.99" cy="27.56" r="15.75" fill="#42a5f5"/>
    <path d="m45.42 83.96c-14.641 12.159-27.819 20.389-40.356 30.885-3.2427 2.741-5.0614 0.89044-5.0614-2.0901l0.098499-64.296c-0.004827-3.3706 1.101-4.2348 4.3683-1.6944 14.406 11.201 26.348 19.689 40.754 30.89 2.6849 1.987 2.6903 4.32 0.197 6.3054z" fill="#ffb300"/>
  </g>
  <text x="134" y="106" font-family="${SVG_FONT_FAMILY}" font-size="26" font-weight="700" fill="#eef1f7">OpenTogetherTube</text>
  <text x="384" y="106" font-family="${SVG_FONT_FAMILY}" font-size="22" font-weight="500" fill="#82c4c4">${escapeXml(copy.brandTag)}</text>

  <!-- Top-right Live Status Pill -->
  <rect x="${stageBadgeX}" y="76" width="${stageBadgeW}" height="38" rx="19" fill="#151923" stroke="#82c4c4" stroke-opacity="0.35" stroke-width="1"/>
  <circle cx="${stageBadgeX + 20}" cy="95" r="4.5" fill="#82c4c4"/>
  <text x="${stageBadgeX + 34}" y="101" font-family="${SVG_FONT_FAMILY}" font-size="18" font-weight="600" fill="#d7efef">${escapeXml(stageBadgeText)}</text>

  <!-- Left Narrative Column -->
  ${titleMarkup}
  <text x="80" y="${statusPillY + 26}" font-family="${SVG_FONT_FAMILY}" font-size="26" font-weight="500" fill="#b7c0d2">${escapeXml(statusTitle)}</text>
  ${metaMarkup}

  <!-- Right Mini Cinema Stage Visual Anchor -->
  <g transform="translate(768, 168)">
    <!-- Outer Theater Window -->
    <rect x="0" y="0" width="352" height="296" rx="18" fill="#131620" stroke="#ffffff" stroke-opacity="0.11" stroke-width="1"/>
    <!-- Window Chrome -->
    <circle cx="22" cy="20" r="4.5" fill="#ffffff" fill-opacity="0.2"/>
    <circle cx="38" cy="20" r="4.5" fill="#ffffff" fill-opacity="0.2"/>
    <circle cx="54" cy="20" r="4.5" fill="#ffffff" fill-opacity="0.2"/>
    <text x="330" y="24" text-anchor="end" font-family="${SVG_FONT_FAMILY}" font-size="13" font-weight="500" fill="#8892a8">${escapeXml(stageRightLabel)}</text>

    <!-- 16:9 Projection Screen -->
    <rect x="16" y="38" width="320" height="176" rx="12" fill="url(#screen-grad)" stroke="#ffffff" stroke-opacity="0.08" stroke-width="1"/>
    <circle cx="176" cy="116" r="32" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.18" stroke-width="1.2"/>
    <path d="M 168 103 L 190 116 L 168 129 Z" fill="#f5f6fa"/>

    <!-- Synchronized Timeline Bar inside Screen -->
    <rect x="32" y="176" width="288" height="5" rx="2.5" fill="#ffffff" fill-opacity="0.14"/>
    <rect x="32" y="176" width="164" height="5" rx="2.5" fill="url(#progress-grad)"/>
    <circle cx="196" cy="178.5" r="5.5" fill="#f5f6fa"/>
    <text x="32" y="201" font-family="${SVG_FONT_FAMILY}" font-size="12" fill="#9aa4b8">${escapeXml(stageSubtitle)}</text>

    <!-- Bottom Feature Chips inside Stage Card -->
    <rect x="16" y="228" width="100" height="48" rx="10" fill="#191d29" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>
    <circle cx="34" cy="252" r="4" fill="#82c4c4"/>
    <text x="46" y="257" font-family="${SVG_FONT_FAMILY}" font-size="14" font-weight="500" fill="#d8dfec">${escapeXml(copy.featureSync)}</text>

    <rect x="126" y="228" width="100" height="48" rx="10" fill="#191d29" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>
    <circle cx="144" cy="252" r="4" fill="#ffb300"/>
    <text x="156" y="257" font-family="${SVG_FONT_FAMILY}" font-size="14" font-weight="500" fill="#d8dfec">${escapeXml(copy.featureChat)}</text>

    <rect x="236" y="228" width="100" height="48" rx="10" fill="#191d29" stroke="#ffffff" stroke-opacity="0.07" stroke-width="1"/>
    <circle cx="254" cy="252" r="4" fill="#7d4aef"/>
    <text x="266" y="257" font-family="${SVG_FONT_FAMILY}" font-size="14" font-weight="500" fill="#d8dfec">${escapeXml(copy.featureQueue)}</text>
  </g>

  <!-- Footer Divider & Bar -->
  <line x1="80" y1="518" x2="1120" y2="518" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1"/>
  <text x="80" y="556" font-family="${SVG_FONT_FAMILY}" font-size="20" font-weight="500" fill="#8892a8">${escapeXml(footerCopy)}</text>
  <text x="1120" y="556" text-anchor="end" font-family="${SVG_FONT_FAMILY}" font-size="20" font-weight="600" fill="#82c4c4">opentogethertube</text>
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

async function rasterizeSvg(svg: string): Promise<Buffer | null> {
	try {
		const native = getNativeAddon();
		if (!native) {
			log.warn("Rust share-card rasterizer unavailable, using the static image");
			return null;
		}
		const png = await native.renderShareCardPng(svg);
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
	const native = getNativeAddon();
	if (native) {
		return native.hasCjkFontAsync ? await native.hasCjkFontAsync() : native.hasCjkFont();
	}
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
export async function getRoomShareCardSvg(
	roomName: string,
	locale: ShareCardLocale = "zh-CN",
): Promise<string> {
	const info = await resolveRoomShareInfo(roomName);
	if (!info) {
		return renderRoomShareSvg(null, locale);
	}
	const key = `${roomName.toLowerCase()}:${locale}`;
	const cached = cachedCard(key);
	if (cached) {
		return cached.svg;
	}
	const svg = renderRoomShareSvg(info, locale);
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
export async function getRoomShareCardPng(
	roomName: string,
	locale: ShareCardLocale = "zh-CN",
): Promise<Buffer> {
	const info = await resolveRoomShareInfo(roomName);
	if (!info) {
		return getDefaultSharePng();
	}
	const key = `${roomName.toLowerCase()}:${locale}`;
	let entry = cachedCard(key);
	if (!entry) {
		const svg = renderRoomShareSvg(info, locale);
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
}

export function setShareCardFontProbeForTests(probe: (() => Promise<boolean>) | null): void {
	cjkFontProbe = probe ?? detectCjkFont;
	cjkFontPromise = null;
}
