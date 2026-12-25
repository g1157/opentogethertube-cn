import { ROOM_NAME_REGEX } from "ott-common/constants";

const ROOM_PATH = /^\/(?:room|rooms|r)\/([^/]+)\/?$/i;
const RESERVED_ROUTE = /^\/(?:room|rooms|r|api|auth|account|passwordreset)(?:\/|$)/i;
const MEDIA_FILE = /\.(?:mp4|m4v|webm|mkv|mov|ogv|mp3|oga|ogg|m3u8|mpd)$/i;
const SHORT_PATH = /^\/([^/]+)\/?$/;
const TRAILING_SLASHES = /\/+$/;

/** Configured canonical public origin injected by the server (includes any base path). */
export function configuredPublicOrigin(
	doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): string | undefined {
	const content = doc
		?.querySelector('meta[name="ott-public-origin"]')
		?.getAttribute("content")
		?.trim();
	if (!content) {
		return undefined;
	}
	try {
		const url = new URL(content);
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return undefined;
		}
		return content.replace(TRAILING_SLASHES, "");
	} catch {
		return undefined;
	}
}

export function inviteLink(
	href: string,
	name: string,
	shortHost?: string,
	publicOrigin?: string,
): string {
	if (shortHost && name) {
		return `https://${shortHost}/${encodeURIComponent(name)}`;
	}
	const url = new URL(href);
	// The first sync can correct the room name before the router updates the address bar.
	if (name && (ROOM_PATH.test(url.pathname) || publicOrigin)) {
		const base = publicOrigin ? publicOrigin.replace(TRAILING_SLASHES, "") : url.origin;
		return `${base}/room/${encodeURIComponent(name)}`;
	}
	return url.origin + url.pathname;
}

export function canShareInvite(url: string): boolean {
	if (!url || typeof navigator === "undefined" || typeof navigator.share !== "function") {
		return false;
	}
	try {
		return navigator.canShare?.({ url }) ?? true;
	} catch {
		return false;
	}
}

export interface InviteShareData {
	title: string;
	text: string;
	url: string;
}

export type ShareInviteOutcome = "shared" | "aborted" | "unsupported" | "failed";

function resolveSharePayload(data: InviteShareData): InviteShareData | { url: string } | null {
	if (!data.url || typeof navigator === "undefined" || typeof navigator.share !== "function") {
		return null;
	}
	if (typeof navigator.canShare === "function") {
		try {
			if (navigator.canShare(data)) {
				return data;
			}
			return navigator.canShare({ url: data.url }) ? { url: data.url } : null;
		} catch {
			return null;
		}
	}
	return data;
}

export function canShareInviteData(data: InviteShareData): boolean {
	return resolveSharePayload(data) !== null;
}

export async function shareInviteLink(data: InviteShareData): Promise<ShareInviteOutcome> {
	const payload = resolveSharePayload(data);
	if (!payload) {
		return "unsupported";
	}
	try {
		await navigator.share(payload);
		return "shared";
	} catch (error) {
		if (error && typeof error === "object" && "name" in error && error.name === "AbortError") {
			return "aborted";
		}
		return "failed";
	}
}

export type StartLink = { room: string } | { video: string } | null;

/** Only locally routable invites are room links. Never send their query parameters to the queue. */
export function parseStartLink(input: string, origin: string, shortHost?: string): StartLink {
	const value = input.trim();
	try {
		const url = new URL(value);
		if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
			return null;
		}
		if (url.origin !== origin && url.host !== shortHost?.toLowerCase()) {
			return { video: value };
		}
		if (
			url.origin === origin &&
			MEDIA_FILE.test(url.pathname) &&
			!RESERVED_ROUTE.test(url.pathname)
		) {
			return { video: value };
		}
		const match = (url.origin === origin ? ROOM_PATH : SHORT_PATH).exec(url.pathname);
		const room = match && decodeURIComponent(match[1]);
		return room && room.length <= 64 && ROOM_NAME_REGEX.test(room) ? { room } : null;
	} catch {
		return null;
	}
}
