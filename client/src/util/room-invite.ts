import { ROOM_NAME_REGEX } from "ott-common/constants";

export function inviteLink(href: string, name: string, shortHost?: string): string {
	if (shortHost && name) {
		return `https://${shortHost}/${encodeURIComponent(name)}`;
	}
	const url = new URL(href);
	return url.origin + url.pathname;
}

export type StartLink = { room: string } | { video: string } | null;
const ROOM_PATH = /^\/(?:room|rooms|r)\/([^/]+)\/?$/i;
const SHORT_PATH = /^\/([^/]+)\/?$/;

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
		const match = (url.origin === origin ? ROOM_PATH : SHORT_PATH).exec(url.pathname);
		const room = match && decodeURIComponent(match[1]);
		return room && room.length <= 64 && ROOM_NAME_REGEX.test(room) ? { room } : null;
	} catch {
		return null;
	}
}
