import crypto from "node:crypto";
import zlib from "node:zlib";
import type {
	VodKazumiApiConfig,
	VodKazumiRequestConfig,
	VodRepoEntry,
	VodSkippedSource,
	VodSourceDescriptor,
} from "./types.js";

const MAX_UNZIP_BYTES = 10 * 1024 * 1024;
const MAX_REPOS = 32;
const MARKDOWN_FENCE_RE = /^```(?:jsonc?|javascript|js|txt)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i;
const BASE64_CHARS_RE = /^[A-Za-z0-9+/=_-]+$/;
const JACKET_PREFIX_RE = /^[A-Za-z0-9]{8}$/;
const HEX_RE = /^[0-9a-f]+$/i;
const BOM_RE = /^\uFEFF/;
const SAFE_HEADER_KEY_RE = /^(?:user-agent|referer|accept|accept-language)$/i;
const DIGITS_ONLY_RE = /^\d+$/;
const CSP_PREFIX_RE = /^csp_/i;
const HTTP_URL_RE = /^https?:\/\//i;
const JS_EXT_RE = /\.js(?:[?#]|$)/i;
const DRPY_RE = /drpy/i;
const TRAILING_SLASHES_RE = /\/+$/;
const JSON_START_RE = /[{[]/;
const TRAILING_EQ_RE = /=+$/;
const PK_MASK_RE = /(;pk;).*$/i;
const CMS_PATH_HINT_RE = /provide\/vod|api\.php\/.*vod|ac=videolist/i;

/** Strip `//` and `/* *\/` comments outside double-quoted JSON string literals. */
export function stripJsonc(text: string): string {
	const parts: string[] = [];
	let start = 0;
	let index = 0;
	let inString = false;
	while (index < text.length) {
		const char = text[index];
		if (inString) {
			if (char === "\\" && index + 1 < text.length) {
				index += 2;
				continue;
			}
			if (char === '"') {
				inString = false;
			}
			index += 1;
			continue;
		}
		if (char === '"') {
			inString = true;
			index += 1;
			continue;
		}
		if (char === "/" && text[index + 1] === "/") {
			if (index > start) {
				parts.push(text.slice(start, index));
			}
			while (index < text.length && text[index] !== "\n") {
				index += 1;
			}
			start = index;
			continue;
		}
		if (char === "/" && text[index + 1] === "*") {
			if (index > start) {
				parts.push(text.slice(start, index));
			}
			index += 2;
			while (index + 1 < text.length && !(text[index] === "*" && text[index + 1] === "/")) {
				index += 1;
			}
			index += 2;
			start = index;
			continue;
		}
		index += 1;
	}
	if (start === 0) {
		return text;
	}
	if (start < text.length) {
		parts.push(text.slice(start));
	}
	return parts.join("");
}

function escapeControlChars(text: string): string {
	let out = "";
	let inString = false;
	for (let i = 0; i < text.length; i += 1) {
		const char = text[i];
		if (inString) {
			if (char === "\\" && i + 1 < text.length) {
				out += char + text[i + 1];
				i += 1;
				continue;
			}
			if (char === '"') {
				inString = false;
				out += char;
				continue;
			}
			const code = char.charCodeAt(0);
			if (code < 0x20) {
				out +=
					code === 10
						? "\\n"
						: code === 13
							? "\\r"
							: code === 9
								? "\\t"
								: `\\u${code.toString(16).padStart(4, "0")}`;
			} else {
				out += char;
			}
			continue;
		}
		if (char === '"') {
			inString = true;
			out += char;
			continue;
		}
		out += char;
	}
	return out;
}

function unwrapMarkdownFences(text: string): string {
	const trimmed = text.trim();
	const match = MARKDOWN_FENCE_RE.exec(trimmed);
	return match ? match[1].trim() : trimmed;
}

/** Extract the balanced top-level JSON object/array when trailing markup was appended. */
function sliceBalancedJson(text: string): string {
	const start = text.search(JSON_START_RE);
	if (start < 0) {
		return text;
	}
	const open = text[start];
	const close = open === "{" ? "}" : "]";
	let depth = 0;
	let inString = false;
	for (let i = start; i < text.length; i += 1) {
		const ch = text[i];
		if (inString) {
			if (ch === "\\" && i + 1 < text.length) {
				i += 1;
				continue;
			}
			if (ch === '"') {
				inString = false;
			}
			continue;
		}
		if (ch === '"') {
			inString = true;
			continue;
		}
		if (ch === open) {
			depth += 1;
		} else if (ch === close) {
			depth -= 1;
			if (depth === 0) {
				return text.slice(start, i + 1);
			}
		}
	}
	return text.slice(start);
}

export function parseJsonc(text: string): unknown {
	const unwrapped = unwrapMarkdownFences(text);
	const stripped = stripJsonc(unwrapped).trim();
	try {
		return JSON.parse(stripped);
	} catch {
		// Fall through to targeted repairs for dirty real-world TVBox configs.
	}
	const sliced = sliceBalancedJson(stripped);
	let repaired = escapeControlChars(sliced);
	repaired = repaired.replace(/(:\s*[0-9]+)(["'])(\s*})/g, "$1$3");
	repaired = repaired.replace(/,\s*([}\]])/g, "$1");
	return JSON.parse(repaired);
}

function looksLikeJsonConfig(text: string): boolean {
	if (!text) {
		return false;
	}
	const clean = stripJsonc(unwrapMarkdownFences(text)).trim();
	return clean.startsWith("{") || clean.startsWith("[");
}

function tryBase64(value: string): Buffer | null {
	const clean = value.trim().replace(/\s+/g, "");
	if (!clean || clean.length % 4 === 1 || !BASE64_CHARS_RE.test(clean)) {
		return null;
	}
	try {
		const normalized = clean.replace(/-/g, "+").replace(/_/g, "/");
		const buffer = Buffer.from(normalized, "base64");
		if (buffer.length === 0) {
			return null;
		}
		if (
			buffer.toString("base64").replace(TRAILING_EQ_RE, "") !==
			normalized.replace(TRAILING_EQ_RE, "")
		) {
			return null;
		}
		return buffer;
	} catch {
		return null;
	}
}

function stripJacket(buffer: Buffer): string {
	let bytes = buffer;
	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) {
		const end = bytes.indexOf(Buffer.from([0xff, 0xd9]));
		if (end >= 0) {
			bytes = bytes.subarray(end + 2);
		}
	} else if (
		bytes.length >= 8 &&
		bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
	) {
		const end = bytes.indexOf(Buffer.from("IEND"));
		if (end >= 0) {
			bytes = bytes.subarray(end + 8);
		}
	}
	const text = bytes.toString("utf8");
	if (looksLikeJsonConfig(text)) {
		return text.trim();
	}
	const marker = text.indexOf("**");
	if (marker >= 0) {
		const prefix = text.slice(Math.max(0, marker - 8), marker);
		if (JACKET_PREFIX_RE.test(prefix)) {
			const decoded = tryBase64(text.slice(marker + 2));
			if (decoded && decoded.length > 0) {
				return decoded.toString("utf8").trim();
			}
		}
		return text.slice(marker + 2).trim();
	}
	return text.trim();
}

function hexDecode(value: string): Buffer {
	const clean = value.trim();
	if (!HEX_RE.test(clean) || clean.length % 2 !== 0) {
		throw new Error("invalid hex payload");
	}
	return Buffer.from(clean, "hex");
}

function pad16(value: string, fill = "1"): string {
	const text = value.trim();
	return text.length >= 16 ? text.slice(0, 16) : text + fill.repeat(16 - text.length);
}

function aesCbcDecrypt(cipher: Buffer, key: string, iv: string): Buffer {
	const decipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv));
	return Buffer.concat([decipher.update(cipher), decipher.final()]);
}

function aesEcbDecrypt(cipher: Buffer, key: string): Buffer {
	const decipher = crypto.createDecipheriv("aes-128-ecb", Buffer.from(pad16(key)), null);
	return Buffer.concat([decipher.update(cipher), decipher.final()]);
}

/** TVBoxOSC `2423...2324` AES-128-CBC envelope decoder with 0/1 padding fallback. */
export function decodeAesPayload(text: string): string | null {
	if (!text.startsWith("2423")) {
		return null;
	}
	try {
		const marker = text.indexOf("2324");
		if (marker < 0 || text.length <= 26) {
			return null;
		}
		const cipherHex = text.slice(marker + 4, text.length - 26);
		const decodedRaw = hexDecode(text).toString("utf8");
		const candidates = [decodedRaw, decodedRaw.toLowerCase()];
		const cipher = hexDecode(cipherHex);
		for (const decoded of candidates) {
			const keyStart = decoded.indexOf("$#");
			const keyEnd = decoded.indexOf("#$", keyStart + 2);
			if (keyStart < 0 || keyEnd < 0) {
				continue;
			}
			const keyRaw = decoded.slice(keyStart + 2, keyEnd);
			const ivRaw = decoded.slice(-13);
			for (const [keyFill, ivFill] of [
				["1", "1"],
				["0", "0"],
				["1", "0"],
				["0", "1"],
			]) {
				try {
					const plain = aesCbcDecrypt(
						cipher,
						pad16(keyRaw, keyFill),
						pad16(ivRaw, ivFill),
					).toString("utf8");
					if (looksLikeJsonConfig(plain)) {
						return plain;
					}
				} catch {
					// try next padding variant
				}
			}
		}
		return null;
	} catch {
		return null;
	}
}

function resolveRelativePaths(text: string, baseUrl: string): string {
	try {
		const base = new URL(baseUrl);
		const dir = base.href.slice(0, base.href.lastIndexOf("/") + 1);
		return text.replace(/"\.\//g, `"${dir}`);
	} catch {
		return text;
	}
}

export function decodeVodConfigBuffer(
	buffer: Buffer,
	options: { baseUrl?: string; password?: string } = {},
): unknown {
	let bytes = buffer;
	if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
		try {
			bytes = zlib.gunzipSync(bytes, { maxOutputLength: MAX_UNZIP_BYTES });
		} catch {
			// keep raw bytes
		}
	}
	const text = stripJacket(bytes).replace(BOM_RE, "").trim();
	return decodeVodConfigText(text, options);
}

export function decodeVodConfigText(
	rawText: string,
	options: { baseUrl?: string; password?: string } = {},
): unknown {
	const text = rawText.replace(BOM_RE, "").trim();
	if (!text) {
		throw new Error("配置内容为空");
	}
	const finalize = (candidate: string) =>
		parseJsonc(options.baseUrl ? resolveRelativePaths(candidate, options.baseUrl) : candidate);

	if (looksLikeJsonConfig(text)) {
		return finalize(text);
	}
	const aesDecoded = decodeAesPayload(text);
	if (aesDecoded) {
		return finalize(aesDecoded);
	}
	if (options.password) {
		const plain = aesEcbDecrypt(hexDecode(text), options.password).toString("utf8");
		return finalize(plain);
	}
	const b64 = tryBase64(text);
	if (b64) {
		const decoded = b64.toString("utf8").trim();
		if (looksLikeJsonConfig(decoded)) {
			return finalize(decoded);
		}
	}
	throw new Error("无法识别的订阅格式，请提供有效的 MacCMS 接口、TVBox 或 MoonTV/LibreTV 配置");
}

function maskPasswordInUrl(url: string): string {
	return url.replace(PK_MASK_RE, "$1***");
}

function normalizeSafeHeaders(raw: unknown): Record<string, string> | undefined {
	let obj = raw;
	if (typeof raw === "string") {
		try {
			obj = JSON.parse(raw);
		} catch {
			return undefined;
		}
	}
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
		return undefined;
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
		const key = k.trim();
		if (!key || v === undefined || v === null) {
			continue;
		}
		if (SAFE_HEADER_KEY_RE.test(key)) {
			out[key] = String(v).slice(0, 512);
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeKey(raw: string, fallbackIndex: number): string {
	const clean = raw
		.trim()
		.replace(/[^a-zA-Z0-9._-]+/g, "_")
		.slice(0, 64);
	return clean || `vod_${fallbackIndex + 1}`;
}

function extractCmsFromPlainExt(ext: unknown): { api: string; type: number } | null {
	if (!ext) {
		return null;
	}
	if (typeof ext === "string") {
		const trimmed = ext.trim();
		if (HTTP_URL_RE.test(trimmed) && CMS_PATH_HINT_RE.test(trimmed)) {
			try {
				const u = new URL(trimmed);
				return { api: `${u.origin}${u.pathname}`, type: 1 };
			} catch {
				return null;
			}
		}
		if (!trimmed.startsWith("{")) {
			return null;
		}
		try {
			return extractCmsFromPlainExt(JSON.parse(trimmed));
		} catch {
			return null;
		}
	}
	if (typeof ext === "object" && !Array.isArray(ext)) {
		const data = ext as Record<string, unknown>;
		const rawApi = String(data.siteUrl ?? data.api ?? data.url ?? data.baseUrl ?? "").trim();
		if (!HTTP_URL_RE.test(rawApi)) {
			return null;
		}
		const t = Number(data.type);
		const validType = t === 0 || t === 1 || t === 4;
		if (!CMS_PATH_HINT_RE.test(rawApi) && !validType) {
			return null;
		}
		try {
			const u = new URL(rawApi);
			return { api: `${u.origin}${u.pathname}`, type: validType ? t : 1 };
		} catch {
			return null;
		}
	}
	return null;
}

function classifyTvboxSite(
	site: Record<string, unknown>,
	index: number,
): { source?: VodSourceDescriptor; skipped?: VodSkippedSource } {
	const key = sanitizeKey(String(site.key ?? site.id ?? ""), index);
	const name = String(site.name ?? site.title ?? key).trim() || key;
	const api = String(site.api ?? "").trim();
	const rawType = site.type;
	const type =
		typeof rawType === "number" && Number.isFinite(rawType)
			? rawType
			: typeof rawType === "string" && DIGITS_ONLY_RE.test(rawType.trim())
				? Number(rawType.trim())
				: 1;
	const searchable = site.searchable !== 0 && site.searchable !== false;

	if (!api) {
		return {
			skipped: { key, name, kind: "unknown", reason: "缺少接口地址" },
		};
	}

	if (CSP_PREFIX_RE.test(api)) {
		const rescued = extractCmsFromPlainExt(site.ext);
		if (rescued) {
			return {
				source: {
					key,
					name,
					api: rescued.api,
					type: rescued.type,
					searchable,
					header: normalizeSafeHeaders(site.header),
				},
			};
		}
		return {
			skipped: {
				key,
				name,
				kind: "jar",
				reason: "Android JAR 爬虫源（仅支持 TVBox 原生客户端，Web 端跳过）",
			},
		};
	}

	if (HTTP_URL_RE.test(api)) {
		if (JS_EXT_RE.test(api) || DRPY_RE.test(api)) {
			return {
				skipped: {
					key,
					name,
					kind: DRPY_RE.test(api) ? "drpy" : "js",
					reason: "JS / drpy 规则爬虫源（Web 端暂不支持执行第三方脚本）",
				},
			};
		}
		if (type === 0 || type === 1 || type === 4) {
			try {
				const normalizedApi = new URL(api).toString();
				return {
					source: {
						key,
						name,
						api: normalizedApi,
						type,
						searchable,
						header: normalizeSafeHeaders(site.header),
					},
				};
			} catch {
				return {
					skipped: { key, name, kind: "unknown", reason: "接口 URL 格式无效" },
				};
			}
		}
		return {
			skipped: {
				key,
				name,
				kind: type === 3 ? "js" : "unknown",
				reason: `不支持的站源类型 type=${type}`,
			},
		};
	}

	return {
		skipped: {
			key,
			name,
			kind: "unknown",
			reason: "非 HTTP(S) CMS 接口",
		},
	};
}

export interface ExtractedVodConfig {
	kind: "sites" | "repos";
	sites: VodSourceDescriptor[];
	skipped: VodSkippedSource[];
	repos: VodRepoEntry[];
}

/**
 * Extract playable HTTP CMS sources and/or multi-repo warehouses from any decoded
 * TVBox, MoonTV (`api_site`), LibreTV, or plain array config payload.
 */
function parseKazumiRequest(raw: unknown): VodKazumiRequestConfig | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return null;
	}
	const rec = raw as Record<string, unknown>;
	const url = String(rec.url ?? "").trim();
	if (!HTTP_URL_RE.test(url)) {
		return null;
	}
	const rawMethod = String(rec.method ?? "GET").toUpperCase();
	if (rawMethod !== "GET" && rawMethod !== "POST") {
		return null;
	}
	const query: Record<string, string | number | boolean> = {};
	if (rec.query && typeof rec.query === "object" && !Array.isArray(rec.query)) {
		for (const [k, v] of Object.entries(rec.query as Record<string, unknown>)) {
			if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
				query[k] = v;
			}
		}
	}
	const headers = normalizeSafeHeaders(rec.headers);
	return {
		method: rawMethod,
		url,
		...(headers ? { headers } : {}),
		...(Object.keys(query).length > 0 ? { query } : {}),
	};
}

function classifyKazumiRule(
	record: Record<string, unknown>,
	index = 0,
): { source?: VodSourceDescriptor; skipped?: VodSkippedSource } | null {
	const hasKazumiMarkers =
		typeof record.baseURL === "string" &&
		(typeof record.searchMode === "string" ||
			typeof record.searchURL === "string" ||
			typeof record.chapterRoads === "string" ||
			typeof record.searchApiConfig === "object");
	if (!hasKazumiMarkers) {
		return null;
	}

	const name = String(record.name ?? "").trim() || `Kazumi_${index + 1}`;
	const key = sanitizeKey(`kazumi_${name}`, index);
	const searchMode = String(record.searchMode ?? "xpath").toLowerCase();
	const chapterMode = String(record.chapterMode ?? "xpath").toLowerCase();

	if (searchMode === "api" && chapterMode === "api") {
		const searchRaw = record.searchApiConfig as Record<string, unknown> | undefined;
		const chapterRaw = record.chapterApiConfig as Record<string, unknown> | undefined;
		const searchReq = parseKazumiRequest(searchRaw?.request);
		const chapterReq = parseKazumiRequest(chapterRaw?.request);
		const format = String(chapterRaw?.format ?? "delimited").toLowerCase();
		if (
			searchReq &&
			chapterReq &&
			searchReq.method === "GET" &&
			chapterReq.method === "GET" &&
			format === "delimited" &&
			typeof searchRaw?.listPath === "string" &&
			typeof searchRaw?.namePath === "string" &&
			typeof searchRaw?.sourcePath === "string" &&
			typeof chapterRaw?.roadNamesPath === "string" &&
			typeof chapterRaw?.roadEpisodesPath === "string"
		) {
			const kazumi: VodKazumiApiConfig = {
				baseURL: String(record.baseURL ?? "").trim() || undefined,
				referer: String(record.referer ?? "").trim() || undefined,
				userAgent: String(record.userAgent ?? "").trim() || undefined,
				searchApiConfig: {
					request: searchReq,
					listPath: searchRaw.listPath,
					namePath: searchRaw.namePath,
					sourcePath: searchRaw.sourcePath,
					...(typeof searchRaw.posterPath === "string"
						? { posterPath: searchRaw.posterPath }
						: {}),
					...(typeof searchRaw.remarksPath === "string"
						? { remarksPath: searchRaw.remarksPath }
						: {}),
					...(typeof searchRaw.yearPath === "string"
						? { yearPath: searchRaw.yearPath }
						: {}),
					...(typeof searchRaw.sourceTemplate === "string" && searchRaw.sourceTemplate
						? { sourceTemplate: searchRaw.sourceTemplate }
						: {}),
				},
				chapterApiConfig: {
					request: chapterReq,
					format: "delimited",
					roadNamesPath: chapterRaw.roadNamesPath,
					roadEpisodesPath: chapterRaw.roadEpisodesPath,
					roadSeparator:
						typeof chapterRaw.roadSeparator === "string"
							? chapterRaw.roadSeparator
							: "$$$",
					episodeSeparator:
						typeof chapterRaw.episodeSeparator === "string"
							? chapterRaw.episodeSeparator
							: "#",
					fieldSeparator:
						typeof chapterRaw.fieldSeparator === "string"
							? chapterRaw.fieldSeparator
							: "$",
				},
			};
			return {
				source: {
					key,
					name,
					api: searchReq.url,
					protocol: "kazumi-api",
					type: 1,
					searchable: true,
					kazumi,
				},
			};
		}
		return {
			skipped: {
				key,
				name,
				kind: "webview",
				reason: "该 Kazumi API 规则需要 WebView 嗅探播放页或 POST 接口，Web 端暂不支持",
			},
		};
	}

	return {
		skipped: {
			key,
			name,
			kind: "webview",
			reason: "Kazumi XPath / WebView 嗅探规则（需原生客户端内嵌浏览器，Web 端跳过）",
		},
	};
}

export function extractVodConfig(parsed: unknown, baseUrl = ""): ExtractedVodConfig {
	const sites: VodSourceDescriptor[] = [];
	const skipped: VodSkippedSource[] = [];
	const repos: VodRepoEntry[] = [];
	const seenApis = new Set<string>();
	const seenKeys = new Set<string>();

	const pushSource = (source: VodSourceDescriptor) => {
		const normApi = source.api.replace(TRAILING_SLASHES_RE, "").toLowerCase();
		if (seenApis.has(normApi)) {
			return;
		}
		seenApis.add(normApi);
		let uniqueKey = source.key;
		let suffix = 2;
		while (seenKeys.has(uniqueKey)) {
			uniqueKey = `${source.key}_${suffix}`;
			suffix += 1;
		}
		seenKeys.add(uniqueKey);
		sites.push({ ...source, key: uniqueKey });
	};

	if (Array.isArray(parsed)) {
		// Detect Kazumi rule repository `index.json` (array of `{ name, version, useNativePlayer }`)
		const looksLikeKazumiIndex =
			baseUrl &&
			parsed.length > 0 &&
			parsed.every(
				entry =>
					entry &&
					typeof entry === "object" &&
					!Array.isArray(entry) &&
					typeof (entry as Record<string, unknown>).name === "string" &&
					typeof (entry as Record<string, unknown>).api === "undefined" &&
					("useNativePlayer" in (entry as Record<string, unknown>) ||
						"version" in (entry as Record<string, unknown>)),
			);
		if (looksLikeKazumiIndex) {
			parsed.slice(0, MAX_REPOS).forEach((entry, index) => {
				const name = String((entry as Record<string, unknown>).name ?? "").trim();
				if (!name) {
					return;
				}
				try {
					const resolved = new URL(
						`./${encodeURIComponent(name)}.json`,
						baseUrl,
					).toString();
					repos.push({ index, name: `Kazumi · ${name}`, url: resolved });
				} catch {
					// ignore invalid base url
				}
			});
			if (repos.length > 0) {
				return { kind: "repos", sites, skipped, repos };
			}
		}

		parsed.forEach((entry, idx) => {
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
				return;
			}
			const kazumiRes = classifyKazumiRule(entry as Record<string, unknown>, idx);
			if (kazumiRes) {
				if (kazumiRes.source) {
					pushSource(kazumiRes.source);
				} else if (kazumiRes.skipped) {
					skipped.push(kazumiRes.skipped);
				}
				return;
			}
			const result = classifyTvboxSite(entry as Record<string, unknown>, idx);
			if (result.source) {
				pushSource(result.source);
			} else if (result.skipped) {
				skipped.push(result.skipped);
			}
		});
		return { kind: "sites", sites, skipped, repos };
	}

	if (!parsed || typeof parsed !== "object") {
		return { kind: "sites", sites, skipped, repos };
	}

	const record = parsed as Record<string, unknown>;

	// 0. Single Kazumi rule JSON object.
	const singleKazumi = classifyKazumiRule(record, 0);
	if (singleKazumi) {
		if (singleKazumi.source) {
			pushSource(singleKazumi.source);
		} else if (singleKazumi.skipped) {
			skipped.push(singleKazumi.skipped);
		}
		return { kind: "sites", sites, skipped, repos };
	}

	// 1. Multi-repo warehouse list (`urls: [{ name, url }]` or 影视仓 `storeHouse: [{ sourceName, sourceUrl }]`).
	const rawRepos = Array.isArray(record.urls)
		? record.urls
		: Array.isArray(record.storeHouse)
			? record.storeHouse
			: [];
	if (rawRepos.length > 0) {
		rawRepos.slice(0, MAX_REPOS).forEach((item, index) => {
			const obj = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
			const rawUrl =
				typeof item === "string"
					? item.trim()
					: obj
						? String(obj.url ?? obj.sourceUrl ?? "").trim()
						: "";
			if (!rawUrl) {
				return;
			}
			const rawName = obj ? String(obj.name ?? obj.sourceName ?? "").trim() : "";
			const name = rawName ? rawName.slice(0, 60) : maskPasswordInUrl(rawUrl);
			let resolved = rawUrl;
			if (!HTTP_URL_RE.test(resolved) && baseUrl) {
				try {
					resolved = new URL(resolved, baseUrl).toString();
				} catch {
					// keep raw
				}
			}
			repos.push({ index, name, url: resolved });
		});
	}

	// 2. MoonTV / LibreTV `api_site` dictionary (`{ api_site: { key: { api, name } } }`).
	const apiSite = record.api_site ?? record.apiSites;
	if (apiSite && typeof apiSite === "object" && !Array.isArray(apiSite)) {
		let idx = 0;
		for (const [key, val] of Object.entries(apiSite as Record<string, unknown>)) {
			if (!val || typeof val !== "object" || Array.isArray(val)) {
				continue;
			}
			const obj = val as Record<string, unknown>;
			const result = classifyTvboxSite(
				{
					key,
					name: obj.name ?? key,
					api: obj.api ?? obj.url,
					type: obj.type ?? 1,
					searchable: obj.searchable ?? true,
					header: obj.header,
				},
				idx,
			);
			idx += 1;
			if (result.source) {
				pushSource(result.source);
			} else if (result.skipped) {
				skipped.push(result.skipped);
			}
		}
	}

	// 3. Standard TVBox `sites` array (or `sources` array).
	const rawSites = Array.isArray(record.sites)
		? record.sites
		: Array.isArray(record.sources)
			? record.sources
			: [];
	rawSites.forEach((entry, idx) => {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			return;
		}
		const result = classifyTvboxSite(entry as Record<string, unknown>, idx);
		if (result.source) {
			pushSource(result.source);
		} else if (result.skipped) {
			skipped.push(result.skipped);
		}
	});

	if (repos.length > 0 && sites.length === 0) {
		return { kind: "repos", sites, skipped, repos };
	}

	return { kind: "sites", sites, skipped, repos };
}
