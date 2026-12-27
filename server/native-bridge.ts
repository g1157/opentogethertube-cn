import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getLogger } from "./logger.js";

const log = getLogger("native");

export interface NativeProbedStream {
	index: number;
	codecType: string;
	codecName: string;
	pixFmt?: string;
	width?: number;
	height?: number;
	channels?: number;
	duration?: number;
	isDefault: boolean;
	attachedPic: boolean;
}

export interface NativeContainerMetadata {
	demuxer: string;
	formatName: string;
	mime?: string;
	duration?: number;
	title?: string;
	streams: NativeProbedStream[];
}

export interface NativeMediaAccessDiagnosis {
	referrerPolicy?: "no-referrer";
	requiresOriginReferer?: boolean;
	containerMismatch?: boolean;
}

export interface NativeDirectProbeOutcome {
	finalUrl: string;
	metadata?: NativeContainerMetadata;
	cors?: boolean;
	mediaAccess?: NativeMediaAccessDiagnosis;
	bytesDownloaded: number;
}

export interface NativeFetchResponse {
	finalUrl: string;
	status: number;
	headers: Record<string, string>;
	body: Buffer;
}

export interface NativeDanmakuPayload {
	count: number;
	buffer: Buffer;
}

export interface NativeSanitizedAvatar {
	contentType: string;
	data: Buffer;
	width: number;
	height: number;
}

export interface NativeMediaAccessProbeOutcome {
	mediaAccess?: NativeMediaAccessDiagnosis;
	cors?: boolean;
}

export interface OttNativeAddon {
	isPrivateAddress(address: string): boolean;
	assertPublicMediaUrl(uri: string, allowLoopback?: boolean): Promise<void>;
	resolvePublicMediaUrl(uri: string, allowLoopback?: boolean): Promise<string>;
	fetchPublicBounded(
		uri: string,
		maxBytes: number,
		timeoutMs: number,
		maxRedirects: number,
		headers?: Record<string, string>,
		allowLoopback?: boolean,
	): Promise<NativeFetchResponse>;
	probeDirectMediaJson(
		uri: string,
		appOrigin?: string,
		timeoutMs?: number,
		allowLoopback?: boolean,
	): Promise<string>;
	probeMediaAccessJson(
		uri: string,
		appOrigin: string,
		timeoutMs?: number,
		allowLoopback?: boolean,
	): Promise<string>;
	mediaFileStatusNative(
		uri: string,
		timeoutMs?: number,
		allowLoopback?: boolean,
	): Promise<number | null>;
	probeCorsNative(
		uri: string,
		requestOrigin?: string,
		timeoutMs?: number,
		allowLoopback?: boolean,
	): Promise<boolean | null>;
	hasCjkFont(): boolean;
	hasCjkFontAsync?(): Promise<boolean>;
	sanitizeAvatar?(
		input: Buffer,
		expectedContentType: string,
		maxDim?: number,
	): Promise<NativeSanitizedAvatar>;
	renderShareCardPng(svg: string): Promise<Buffer>;
	parseDanmakuXmlJson(xml: string): string;
	parseDanmakuXmlJsonBuffer(xml: string): Promise<NativeDanmakuPayload>;
	parseDanmakuXmlSoaBinary(xml: string): Promise<NativeDanmakuPayload>;
	parseHlsManifestJson(text: string): string;
	parseHlsManifestJsonAsync?(text: string): Promise<string>;
	parseDashMetadataJson(xml: string): Promise<string>;
	argon2Hash(
		input: Buffer,
		memoryCost?: number,
		timeCost?: number,
		parallelism?: number,
	): Promise<string>;
	argon2Verify(hash: string, input: Buffer): Promise<boolean>;
	argon2NeedsRehash(
		hash: string,
		memoryCost?: number,
		timeCost?: number,
		parallelism?: number,
	): boolean;
}

function addonCandidates(): string[] {
	const list: string[] = [];
	if (process.env.OTT_NATIVE_ADDON_PATH) {
		list.push(path.resolve(process.env.OTT_NATIVE_ADDON_PATH));
	}
	try {
		const dir = path.dirname(fileURLToPath(import.meta.url));
		// Running from server/ directly OR compiled server/ts-out/server/
		list.push(
			path.resolve(dir, "native", "ott-native.node"),
			path.resolve(dir, "..", "native", "ott-native.node"),
			path.resolve(dir, "..", "..", "native", "ott-native.node"),
		);
	} catch {
		// ignore
	}
	list.push(
		path.resolve(process.cwd(), "native", "ott-native.node"),
		path.resolve(process.cwd(), "server", "native", "ott-native.node"),
	);
	return [...new Set(list)];
}

let cachedAddon: OttNativeAddon | null | undefined;

export function getNativeAddon(): OttNativeAddon | null {
	if (cachedAddon !== undefined) {
		return cachedAddon;
	}
	if (process.env.OTT_DISABLE_NATIVE === "1") {
		cachedAddon = null;
		return null;
	}
	const require = createRequire(import.meta.url);
	for (const candidate of addonCandidates()) {
		if (!fs.existsSync(candidate)) {
			continue;
		}
		try {
			const loaded = require(candidate) as OttNativeAddon;
			cachedAddon = loaded;
			log.info(`Loaded Rust native addon from ${candidate}`);
			return loaded;
		} catch (error) {
			log.warn(
				`Failed to load native addon at ${candidate}: ${
					error instanceof Error ? error.message : String(error)
				}`,
			);
		}
	}
	cachedAddon = null;
	return null;
}

export async function probeDirectMediaNative(
	uri: string,
	appOrigin?: string,
	timeoutMs = 10_000,
): Promise<NativeDirectProbeOutcome | null> {
	const addon = getNativeAddon();
	if (!addon) {
		return null;
	}
	const allowLoopback = process.env.NODE_ENV === "test";
	const raw = await addon.probeDirectMediaJson(uri, appOrigin, timeoutMs, allowLoopback);
	return JSON.parse(raw) as NativeDirectProbeOutcome;
}
