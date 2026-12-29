import axios from "axios";
import { assertPublicMediaUrl, createPublicMediaAgents } from "../ffprobe.js";
import { getNativeAddon } from "../native-bridge.js";
import { parseVodPlayLines } from "./play-lines.js";
import type { VodDetail, VodSearchItem, VodSourceDescriptor, VodSourceErrorCode } from "./types.js";

const DEFAULT_UA = "okhttp/3.15";
const MAX_CMS_BYTES = 2 * 1024 * 1024;
const MAX_CONFIG_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const XML_ROOT_RE = /<(?:list|video|rss)[\s>]/i;
const XML_FLAG_ATTR_RE = /\bflag\s*=\s*["']([^"']+)["']/i;
const XML_ID_ATTR_RE = /\bid\s*=\s*["']([^"']+)["']/i;
const XML_LIST_ATTR_RE = /<list\b([^>]*)>/i;
const XML_PAGE_ATTR_RE = /\bpage\s*=\s*["'](\d+)["']/i;
const XML_PAGECOUNT_ATTR_RE = /\bpagecount\s*=\s*["'](\d+)["']/i;
const HTML_DOC_RE = /<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>]|cf-browser-verification/i;
const TRANSPORT_ERR_RE =
	/fetch failed|abort|timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|CERT|SOCKET|private|disallowed/i;
const NATIVE_POLICY_ERR_RE =
	/private|disallowed|loopback|blocked|invalid url|exceeds|too many redirects|not allowed/i;
const BOM_RE = /^\uFEFF/;
const SEARCH_DISABLED_RE =
	/(?:暂不支持|不支持|未开启|已关闭)\s*搜索|search\s*(?:is\s*)?(?:not\s*supported|disabled)/i;
const SERVER_SEARCH_DISABLED_RE = /暂不支持|未开启|关闭.*搜索/i;
const HTTP_URL_RE = /^https?:\/\//i;

export class VodCmsError extends Error {
	constructor(
		message: string,
		readonly code: VodSourceErrorCode,
		readonly status?: number,
	) {
		super(message);
		this.name = "VodCmsError";
	}
}

export interface FetchPublicVodResult {
	url: string;
	status: number;
	headers: Record<string, string>;
	body: Buffer;
}

export type VodFetchImpl = (
	url: string,
	options: {
		headers: Record<string, string>;
		timeoutMs: number;
		maxBytes: number;
		signal?: AbortSignal;
	},
) => Promise<FetchPublicVodResult>;

function normalizeHeadersRecord(raw: Record<string, unknown>): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (typeof val === "string") {
			out[key.toLowerCase()] = val;
		} else if (Array.isArray(val) && val.length > 0) {
			out[key.toLowerCase()] = String(val[0]);
		}
	}
	return out;
}

/**
 * SSRF-guarded outbound HTTP(S) fetch using OTT's Rust `SafeHttpClient` when available,
 * falling back to `assertPublicMediaUrl` + `createPublicMediaAgents` with hop-by-hop redirect validation.
 */
export async function fetchPublicVodBuffer(
	targetUrl: string,
	options: {
		headers?: Record<string, string>;
		timeoutMs?: number;
		maxBytes?: number;
		signal?: AbortSignal;
		fetchImpl?: VodFetchImpl;
	} = {},
): Promise<FetchPublicVodResult> {
	const timeoutMs = Math.max(1000, Math.min(30_000, options.timeoutMs ?? 10_000));
	const maxBytes = Math.max(1024, Math.min(MAX_CONFIG_BYTES, options.maxBytes ?? MAX_CMS_BYTES));
	const headers: Record<string, string> = {
		"User-Agent": DEFAULT_UA,
		Accept: "application/json,text/xml,text/plain,*/*",
		...(options.headers ?? {}),
	};

	if (options.fetchImpl) {
		return options.fetchImpl(targetUrl, {
			headers,
			timeoutMs,
			maxBytes,
			signal: options.signal,
		});
	}

	await assertPublicMediaUrl(targetUrl);
	const native = process.env.NODE_ENV !== "test" ? getNativeAddon() : null;
	if (native) {
		try {
			const resp = await native.fetchPublicBounded(
				targetUrl,
				maxBytes,
				timeoutMs,
				MAX_REDIRECTS,
				headers,
				false,
			);
			return {
				url: resp.finalUrl || targetUrl,
				status: resp.status,
				headers: normalizeHeadersRecord(resp.headers),
				body: resp.body,
			};
		} catch (error) {
			const msg = error instanceof Error ? error.message : String(error);
			if (options.signal?.aborted || NATIVE_POLICY_ERR_RE.test(msg)) {
				throw error;
			}
			// Fall through to the SSRF-guarded OpenSSL/axios path below when rustls
			// rejects an upstream CDN certificate chain (e.g. Certum G2 roots).
		}
	}

	let currentUrl = targetUrl;
	const deadline = Date.now() + timeoutMs;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		const remaining = Math.max(500, deadline - Date.now());
		await assertPublicMediaUrl(currentUrl);
		const { httpAgent, httpsAgent } = createPublicMediaAgents();
		try {
			const resp = await axios.get<ArrayBuffer>(currentUrl, {
				headers,
				responseType: "arraybuffer",
				maxRedirects: 0,
				maxContentLength: maxBytes,
				maxBodyLength: maxBytes,
				timeout: remaining,
				httpAgent,
				httpsAgent,
				signal: options.signal,
				validateStatus: () => true,
			});
			const respHeaders = normalizeHeadersRecord(resp.headers as Record<string, unknown>);
			if (
				resp.status >= 300 &&
				resp.status < 400 &&
				respHeaders.location &&
				hop < MAX_REDIRECTS
			) {
				currentUrl = new URL(respHeaders.location, currentUrl).toString();
				continue;
			}
			return {
				url: currentUrl,
				status: resp.status,
				headers: respHeaders,
				body: Buffer.from(resp.data),
			};
		} finally {
			httpAgent.destroy();
			httpsAgent.destroy();
		}
	}
	throw new VodCmsError("上游重定向次数过多", "cms-unreachable");
}

function buildCmsUrl(api: string, params: Record<string, string>): string {
	const url = new URL(api);
	for (const [k, v] of Object.entries(params)) {
		if (v !== "") {
			url.searchParams.set(k, v);
		}
	}
	return url.toString();
}

export function buildCmsSearchUrls(source: VodSourceDescriptor, query: string, page = 1): string[] {
	const type = Number.isFinite(source.type) ? Number(source.type) : 1;
	const base = { wd: query.trim(), pg: String(Math.max(1, page)) };
	const variants =
		type === 0
			? [
					{ ...base, ac: "videolist" },
					{ ...base, ac: "detail" },
				]
			: [
					{ ...base, ac: "detail" },
					{ ...base, ac: "videolist" },
				];
	const seen = new Set<string>();
	const urls: string[] = [];
	for (const variant of variants) {
		const built = buildCmsUrl(source.api, variant);
		if (!seen.has(built)) {
			seen.add(built);
			urls.push(built);
		}
	}
	return urls;
}

export function buildCmsDetailUrls(source: VodSourceDescriptor, vodId: string): string[] {
	const id = String(vodId).trim();
	const variants: Array<Record<string, string>> = [
		{ ac: "detail", ids: id },
		{ ac: "videolist", ids: id },
		{ ac: "detail", id },
	];
	const seen = new Set<string>();
	const urls: string[] = [];
	for (const variant of variants) {
		const built = buildCmsUrl(source.api, variant);
		if (!seen.has(built)) {
			seen.add(built);
			urls.push(built);
		}
	}
	return urls;
}

function decodeXmlEntities(text: string): string {
	return text
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&amp;/g, "&")
		.trim();
}

function extractXmlTag(block: string, tag: string): string {
	const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
	const match = re.exec(block);
	return match ? decodeXmlEntities(match[1]) : "";
}

function stripHtmlTags(text: string): string {
	return text
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

export interface RawCmsVodRecord {
	vod_id?: string | number;
	id?: string | number;
	vod_name?: string;
	name?: string;
	vod_pic?: string;
	pic?: string;
	vod_remarks?: string;
	note?: string;
	vod_year?: string | number;
	year?: string | number;
	vod_area?: string;
	area?: string;
	vod_lang?: string;
	lang?: string;
	vod_actor?: string;
	actor?: string;
	vod_director?: string;
	director?: string;
	type_name?: string;
	type?: string;
	vod_content?: string;
	vod_blurb?: string;
	des?: string;
	vod_play_from?: string;
	vod_play_url?: string;
}

export interface ParsedCmsPayload {
	list: RawCmsVodRecord[];
	classes: Array<{ id: string; name: string }>;
	page: number;
	pagecount: number;
}

/** Zero-dependency MacCMS XML (`<rss><list><video>...`) parser for type-0 sources. */
export function parseCmsXml(xml: string): ParsedCmsPayload | null {
	const trimmed = xml.trim();
	if (!trimmed.startsWith("<") || !XML_ROOT_RE.test(trimmed)) {
		return null;
	}
	const list: RawCmsVodRecord[] = [];
	const videoRegex = /<video\b[^>]*>([\s\S]*?)<\/video>/gi;
	for (const match of trimmed.matchAll(videoRegex)) {
		const block = match[1];
		const id = extractXmlTag(block, "id");
		const name = extractXmlTag(block, "name");
		if (!id && !name) {
			continue;
		}
		const ddFlags: string[] = [];
		const ddUrls: string[] = [];
		const ddRegex = /<dd\b([^>]*)>([\s\S]*?)<\/dd>/gi;
		for (const dd of block.matchAll(ddRegex)) {
			const flagMatch = XML_FLAG_ATTR_RE.exec(dd[1]);
			ddFlags.push(
				flagMatch ? decodeXmlEntities(flagMatch[1]) : `线路 ${ddFlags.length + 1}`,
			);
			ddUrls.push(decodeXmlEntities(dd[2]));
		}
		list.push({
			vod_id: id,
			vod_name: name,
			vod_pic: extractXmlTag(block, "pic"),
			vod_remarks: extractXmlTag(block, "note"),
			vod_year: extractXmlTag(block, "year"),
			vod_area: extractXmlTag(block, "area"),
			vod_lang: extractXmlTag(block, "lang"),
			vod_actor: extractXmlTag(block, "actor"),
			vod_director: extractXmlTag(block, "director"),
			type_name: extractXmlTag(block, "type"),
			vod_content: extractXmlTag(block, "des"),
			...(ddUrls.length > 0
				? { vod_play_from: ddFlags.join("$$$"), vod_play_url: ddUrls.join("$$$") }
				: {}),
		});
	}

	const classes: Array<{ id: string; name: string }> = [];
	const tyRegex = /<ty\b([^>]*)>([\s\S]*?)<\/ty>/gi;
	for (const ty of trimmed.matchAll(tyRegex)) {
		const idMatch = XML_ID_ATTR_RE.exec(ty[1]);
		const name = decodeXmlEntities(ty[2]);
		if (idMatch && name) {
			classes.push({ id: idMatch[1], name });
		}
	}

	const listAttrMatch = XML_LIST_ATTR_RE.exec(trimmed);
	const pageMatch = listAttrMatch ? XML_PAGE_ATTR_RE.exec(listAttrMatch[1]) : null;
	const pageCountMatch = listAttrMatch ? XML_PAGECOUNT_ATTR_RE.exec(listAttrMatch[1]) : null;

	return {
		list,
		classes,
		page: pageMatch ? Number(pageMatch[1]) : 1,
		pagecount: pageCountMatch ? Number(pageCountMatch[1]) : 1,
	};
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

function firstArray(record: Record<string, unknown>, keys: string[]): unknown[] {
	let empty: unknown[] | null = null;
	for (const key of keys) {
		const value = record[key];
		if (!Array.isArray(value)) {
			continue;
		}
		if (value.length > 0) {
			return value;
		}
		if (!empty) {
			empty = value;
		}
	}
	return empty ?? [];
}

function parseCmsJson(payload: unknown): ParsedCmsPayload | null {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
		return null;
	}
	const record = asRecord(payload);
	const nested = asRecord(record.data);
	const listKeys = ["list", "data", "vod_list", "items"];
	const classKeys = ["class", "classes", "type_list", "types"];
	const hasAnyKey =
		[...listKeys, ...classKeys].some(k => Array.isArray(record[k])) ||
		[...listKeys, ...classKeys].some(k => Array.isArray(nested[k]));
	if (!hasAnyKey) {
		return null;
	}
	const rawList = firstArray(record, listKeys);
	const list = (rawList.length > 0 ? rawList : firstArray(nested, ["list", "vod_list", "items"]))
		.filter(item => item && typeof item === "object" && !Array.isArray(item))
		.map(item => item as RawCmsVodRecord);
	const rawClasses = firstArray(record, classKeys);
	const classes = (rawClasses.length > 0 ? rawClasses : firstArray(nested, classKeys))
		.filter(item => item && typeof item === "object" && !Array.isArray(item))
		.map(item => {
			const rec = item as Record<string, unknown>;
			return {
				id: String(rec.type_id ?? rec.id ?? "").trim(),
				name: String(rec.type_name ?? rec.name ?? "").trim(),
			};
		})
		.filter(c => c.id && c.name);
	return {
		list,
		classes,
		page: Number(record.page ?? nested.page) || 1,
		pagecount:
			Number(
				record.pagecount ?? record.page_count ?? record.total_page ?? nested.pagecount,
			) || 1,
	};
}

function looksLikeHtml(text: string): boolean {
	return HTML_DOC_RE.test(text.slice(0, 4000));
}

function classifyTransportError(error: unknown): VodCmsError {
	if (error instanceof VodCmsError) {
		return error;
	}
	const msg = error instanceof Error ? error.message : String(error);
	const code =
		error && typeof error === "object" && "code" in error
			? String((error as { code?: unknown }).code ?? "")
			: "";
	if (TRANSPORT_ERR_RE.test(`${msg} ${code}`)) {
		return new VodCmsError(
			`无法连接该站源（${code || "网络不可达"}）：域名失效、超时或被拦截`,
			"cms-unreachable",
		);
	}
	return new VodCmsError(msg || "站源请求失败", "cms-invalid");
}

async function requestCmsVariants(
	source: VodSourceDescriptor,
	urls: string[],
	options: {
		timeoutMs?: number;
		acceptEmpty?: boolean;
		signal?: AbortSignal;
		fetchImpl?: VodFetchImpl;
	},
): Promise<ParsedCmsPayload> {
	const deadline = Date.now() + Math.max(1500, options.timeoutMs ?? 8000);
	let lastError: VodCmsError | null = null;

	for (const url of urls) {
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			break;
		}
		try {
			const resp = await fetchPublicVodBuffer(url, {
				headers: source.header,
				timeoutMs: remaining,
				maxBytes: MAX_CMS_BYTES,
				signal: options.signal,
				fetchImpl: options.fetchImpl,
			});
			if (resp.status < 200 || resp.status >= 300) {
				lastError = new VodCmsError(
					`站源返回 HTTP ${resp.status}`,
					"cms-unreachable",
					resp.status,
				);
				continue;
			}
			const trimmed = resp.body.toString("utf8").replace(BOM_RE, "").trim();
			if (!trimmed) {
				lastError = new VodCmsError("站源返回空内容（接口失效或被拦截）", "cms-empty");
				continue;
			}
			if (trimmed.length < 240 && SEARCH_DISABLED_RE.test(trimmed)) {
				lastError = new VodCmsError("该站源未开启搜索接口", "cms-no-search");
				continue;
			}
			if (trimmed.startsWith("<")) {
				const xmlParsed = parseCmsXml(trimmed);
				if (xmlParsed && (xmlParsed.list.length > 0 || options.acceptEmpty)) {
					return xmlParsed;
				}
				lastError = looksLikeHtml(trimmed)
					? new VodCmsError(
							"站源返回网页而非接口数据（可能触发反爬或域名变更）",
							"cms-html",
						)
					: new VodCmsError("站源返回非影片 XML 数据", "cms-not-media");
				continue;
			}
			let jsonRaw: unknown;
			try {
				jsonRaw = JSON.parse(trimmed);
			} catch {
				lastError = looksLikeHtml(trimmed)
					? new VodCmsError("站源返回网页而非 JSON 接口", "cms-html")
					: new VodCmsError("站源返回非 JSON 响应", "cms-invalid");
				continue;
			}
			const parsed = parseCmsJson(jsonRaw);
			if (parsed && (parsed.list.length > 0 || options.acceptEmpty)) {
				return parsed;
			}
			const rec = asRecord(jsonRaw);
			const serverMsg = String(rec.msg ?? rec.message ?? "").trim();
			if (SERVER_SEARCH_DISABLED_RE.test(serverMsg)) {
				lastError = new VodCmsError(
					`该站源未开启搜索：${serverMsg.slice(0, 60)}`,
					"cms-no-search",
				);
			} else {
				lastError = new VodCmsError(serverMsg || "站源未返回影片列表", "cms-empty");
			}
		} catch (error) {
			lastError = classifyTransportError(error);
		}
	}

	throw lastError ?? new VodCmsError("站源请求失败", "cms-unreachable");
}

function normalizePosterUrl(raw: unknown): string {
	const value = String(raw ?? "").trim();
	if (HTTP_URL_RE.test(value)) {
		return value;
	}
	if (value.startsWith("//")) {
		return `https:${value}`;
	}
	return "";
}

function toSearchItem(record: RawCmsVodRecord, source: VodSourceDescriptor): VodSearchItem | null {
	const id = String(record.vod_id ?? record.id ?? "").trim();
	const name = String(record.vod_name ?? record.name ?? "").trim();
	if (!id || !name) {
		return null;
	}
	return {
		id,
		name,
		poster: normalizePosterUrl(record.vod_pic ?? record.pic),
		remarks: String(record.vod_remarks ?? record.note ?? "").trim(),
		year: String(record.vod_year ?? record.year ?? "").trim(),
		area: String(record.vod_area ?? record.area ?? "").trim(),
		typeName: String(record.type_name ?? record.type ?? "").trim(),
		sourceKey: source.key,
		sourceName: source.name,
		...(source.managed ? {} : { sourceApi: source.api }),
		hasInlineLines: Boolean(record.vod_play_url && String(record.vod_play_url).trim()),
	};
}

export async function searchCmsSource(
	source: VodSourceDescriptor,
	query: string,
	options: {
		page?: number;
		timeoutMs?: number;
		signal?: AbortSignal;
		fetchImpl?: VodFetchImpl;
	} = {},
): Promise<VodSearchItem[]> {
	const urls = buildCmsSearchUrls(source, query, options.page ?? 1);
	const payload = await requestCmsVariants(source, urls, {
		timeoutMs: options.timeoutMs ?? 8000,
		acceptEmpty: true,
		signal: options.signal,
		fetchImpl: options.fetchImpl,
	});
	const out: VodSearchItem[] = [];
	const seenIds = new Set<string>();
	for (const rec of payload.list) {
		const item = toSearchItem(rec, source);
		if (!item || seenIds.has(item.id)) {
			continue;
		}
		seenIds.add(item.id);
		out.push(item);
		if (out.length >= 40) {
			break;
		}
	}
	return out;
}

export async function fetchCmsDetail(
	source: VodSourceDescriptor,
	vodId: string,
	options: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: VodFetchImpl } = {},
): Promise<VodDetail> {
	const urls = buildCmsDetailUrls(source, vodId);
	const payload = await requestCmsVariants(source, urls, {
		timeoutMs: options.timeoutMs ?? 10_000,
		acceptEmpty: false,
		signal: options.signal,
		fetchImpl: options.fetchImpl,
	});
	const record =
		payload.list.find(
			entry => String(entry.vod_id ?? entry.id ?? "").trim() === vodId.trim(),
		) ?? payload.list[0];
	if (!record) {
		throw new VodCmsError("未找到该影片详情", "cms-empty");
	}
	const lines = parseVodPlayLines(record.vod_play_from, record.vod_play_url);
	return {
		id: String(record.vod_id ?? record.id ?? vodId).trim(),
		name: String(record.vod_name ?? record.name ?? "").trim() || vodId,
		poster: normalizePosterUrl(record.vod_pic ?? record.pic),
		remarks: String(record.vod_remarks ?? record.note ?? "").trim(),
		year: String(record.vod_year ?? record.year ?? "").trim(),
		area: String(record.vod_area ?? record.area ?? "").trim(),
		lang: String(record.vod_lang ?? record.lang ?? "").trim(),
		actor: String(record.vod_actor ?? record.actor ?? "").trim(),
		director: String(record.vod_director ?? record.director ?? "").trim(),
		typeName: String(record.type_name ?? record.type ?? "").trim(),
		content: stripHtmlTags(String(record.vod_content ?? record.vod_blurb ?? record.des ?? "")),
		sourceKey: source.key,
		sourceName: source.name,
		lines,
	};
}

export async function probeCmsSource(
	source: VodSourceDescriptor,
	options: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: VodFetchImpl } = {},
): Promise<{
	ok: boolean;
	latencyMs: number;
	count: number;
	classes: number;
	errorCode?: VodSourceErrorCode;
	errorMessage?: string;
}> {
	const start = Date.now();
	try {
		const urls = [
			buildCmsUrl(source.api, { ac: "list", pg: "1" }),
			buildCmsUrl(source.api, { ac: "videolist", pg: "1" }),
		];
		const payload = await requestCmsVariants(source, urls, {
			timeoutMs: options.timeoutMs ?? 6000,
			acceptEmpty: true,
			signal: options.signal,
			fetchImpl: options.fetchImpl,
		});
		return {
			ok: true,
			latencyMs: Date.now() - start,
			count: payload.list.length,
			classes: payload.classes.length,
		};
	} catch (error) {
		const cmsErr = classifyTransportError(error);
		return {
			ok: false,
			latencyMs: Date.now() - start,
			count: 0,
			classes: 0,
			errorCode: cmsErr.code,
			errorMessage: cmsErr.message,
		};
	}
}
