export const AVATAR_ACCEPT = "image/jpeg,image/png,image/webp";
export const AVATAR_OUTPUT_SIZE = 256;

const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 60 * 1024;
const OUTPUT_QUALITIES = [0.86, 0.72, 0.58, 0.45, 0.35];

export type AvatarErrorCode = "unsupported" | "too-large" | "read-failed";

export class AvatarError extends Error {
	constructor(public readonly code: AvatarErrorCode) {
		super(code);
		this.name = "AvatarError";
	}
}

async function loadSource(
	file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
	if (typeof createImageBitmap === "function") {
		try {
			const bitmap = await createImageBitmap(file);
			return {
				source: bitmap,
				width: bitmap.width,
				height: bitmap.height,
				close: () => bitmap.close(),
			};
		} catch {
			// Fall through to the <img> loader for browsers with a partial implementation.
		}
	}
	const url = URL.createObjectURL(file);
	try {
		const image = await new Promise<HTMLImageElement>((resolve, reject) => {
			const element = new Image();
			element.onload = () => resolve(element);
			element.onerror = () => reject(new Error("read-failed"));
			element.src = url;
		});
		return {
			source: image,
			width: image.naturalWidth,
			height: image.naturalHeight,
			close: () => URL.revokeObjectURL(url),
		};
	} catch {
		URL.revokeObjectURL(url);
		throw new AvatarError("read-failed");
	}
}

function encodeImage(
	canvas: HTMLCanvasElement,
	type: string,
	quality: number,
): Promise<Blob | null> {
	return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

/** Center-crop, shrink and compress an uploaded image so avatars stay small in the DB. */
export async function prepareAvatar(file: File): Promise<Blob> {
	if (!ACCEPTED_TYPES.has(file.type)) {
		throw new AvatarError("unsupported");
	}
	if (file.size > MAX_INPUT_BYTES) {
		throw new AvatarError("too-large");
	}
	const loaded = await loadSource(file);
	try {
		if (!loaded.width || !loaded.height) {
			throw new AvatarError("read-failed");
		}
		const canvas = document.createElement("canvas");
		canvas.width = AVATAR_OUTPUT_SIZE;
		canvas.height = AVATAR_OUTPUT_SIZE;
		const context = canvas.getContext("2d");
		if (!context) {
			throw new AvatarError("read-failed");
		}
		const side = Math.min(loaded.width, loaded.height);
		const sx = (loaded.width - side) / 2;
		const sy = (loaded.height - side) / 2;
		context.drawImage(
			loaded.source,
			sx,
			sy,
			side,
			side,
			0,
			0,
			AVATAR_OUTPUT_SIZE,
			AVATAR_OUTPUT_SIZE,
		);
		for (const type of ["image/webp", "image/jpeg"]) {
			for (const quality of OUTPUT_QUALITIES) {
				const blob = await encodeImage(canvas, type, quality);
				if (!blob) {
					break;
				}
				if (blob.type !== type) {
					// Browsers without WebP encoding silently fall back to PNG.
					break;
				}
				if (blob.size <= MAX_OUTPUT_BYTES) {
					return blob;
				}
			}
		}
		throw new AvatarError("too-large");
	} finally {
		loaded.close();
	}
}

/** Stable hue used for fallback initials avatars and profile card accents. */
export function avatarHue(name: string): number {
	let hash = 0;
	for (const character of name) {
		hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
	}
	return hash % 360;
}
