import { BadApiArgumentException } from "../../exceptions.js";
import { getNativeAddon } from "../../native-bridge.js";
import { MAX_MANIFEST_BYTES } from "./manifest-fetch.js";

export const MAX_DASH_XML_DEPTH = 64;
export const MAX_DASH_XML_ELEMENTS = 20_000;
export const DASH_PARSE_BUDGET_MS = 500;

export interface DashMetadata {
	duration?: string;
	dynamic: boolean;
	title?: string;
	width?: number;
	height?: number;
	topBandwidth: number;
	topResolution?: string;
}

/**
 * Read bounded DASH MPD preview metadata using the pure-Rust `quick-xml` parser in
 * `ott-native.node` (zero DOM allocation, zero `saxes` dependency).
 */
export async function parseDashMetadata(text: string): Promise<DashMetadata> {
	if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES) {
		throw new BadApiArgumentException("manifest", "DASH manifest exceeds the size limit");
	}
	const addon = getNativeAddon();
	if (!addon) {
		throw new BadApiArgumentException(
			"manifest",
			"Rust native addon is required for DASH manifest parsing; run `yarn build:native`.",
		);
	}
	try {
		return JSON.parse(await addon.parseDashMetadataJson(text)) as DashMetadata;
	} catch (error) {
		throw new BadApiArgumentException(
			"manifest",
			error instanceof Error ? error.message : "Invalid DASH XML",
		);
	}
}
