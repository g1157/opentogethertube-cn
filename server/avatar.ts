import { conf } from "./ott-config.js";

export const AVATAR_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AvatarContentType = (typeof AVATAR_CONTENT_TYPES)[number];
export const AVATAR_MAX_BYTES = 256 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TRAILING_SLASHES = /\/+$/;

export function isAvatarContentType(value: string): value is AvatarContentType {
	return (AVATAR_CONTENT_TYPES as readonly string[]).includes(value);
}

/** Trust the bytes, not the request header, before storing and re-serving an image. */
export function detectAvatarContentType(data: Buffer): AvatarContentType | null {
	if (data.length >= PNG_SIGNATURE.length && data.subarray(0, 8).equals(PNG_SIGNATURE)) {
		return "image/png";
	}
	if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
		return "image/jpeg";
	}
	if (
		data.length >= 12 &&
		data.toString("ascii", 0, 4) === "RIFF" &&
		data.toString("ascii", 8, 12) === "WEBP"
	) {
		return "image/webp";
	}
	return null;
}

export function avatarUrlForUser(user: {
	id: number;
	avatarVersion?: string | null;
}): string | null {
	if (!user.avatarVersion) {
		return null;
	}
	const base = conf.get("base_url").replace(TRAILING_SLASHES, "");
	return `${base}/api/user/avatar/${user.id}?v=${encodeURIComponent(user.avatarVersion)}`;
}
