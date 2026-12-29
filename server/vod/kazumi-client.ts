import { fetchPublicVodBuffer, VodCmsError, type VodFetchImpl } from "./cms-client.js";
import { parseVodPlayLines } from "./play-lines.js";
import type {
	VodDetail,
	VodKazumiRequestConfig,
	VodSearchItem,
	VodSourceDescriptor,
	VodSourceErrorCode,
} from "./types.js";

const BROWSER_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PATH_TOKEN_RE = /\.?([^.[\]]+)|\[(\*|\d+)\]/g;
const HTTP_URL_RE = /^https?:\/\//i;
const SAFE_HEADER_KEY_RE = /^(?:user-agent|referer|accept|accept-language)$/i;
const HTML_TAG_RE = /<[^>]+>/g;
const WHITESPACE_RE = /\s+/g;
const BOM_RE = /^\uFEFF/;
const SURROUNDING_QUOTES_RE = /^"(.*)"$/;

/**
 * Evaluate Kazumi's declarative JSONPath subset (`$.info.rows[*]`, `$.list[0].vod_play_from`, etc.).
 * Always returns an array of matched values (empty if path does not resolve).
 */
export function evalSimpleJsonPath(root: unknown, rawPath: string | undefined): unknown[] {
	const path = String(rawPath ?? "").trim();
	if (!path || root === null || root === undefined) {
		return [];
	}
	const cleaned = path.startsWith("$.")
		? path.slice(2)
		: path.startsWith("$")
			? path.slice(1)
			: path;
	if (!cleaned) {
		return [root];
	}

	let current: unknown[] = [root];
	for (const match of cleaned.matchAll(PATH_TOKEN_RE)) {
		const prop = match[1];
		const bracket = match[2];
		const next: unknown[] = [];
		for (const node of current) {
			if (node === null || node === undefined) {
				continue;
			}
			if (prop !== undefined) {
				if (typeof node === "object" && !Array.isArray(node)) {
					const val = (node as Record<string, unknown>)[prop];
					if (val !== undefined) {
						next.push(val);
					}
				}
			} else if (bracket === "*") {
				if (Array.isArray(node)) {
					next.push(...node);
				}
			} else if (bracket !== undefined) {
				const idx = Number(bracket);
				if (Array.isArray(node) && idx >= 0 && idx < node.length) {
					next.push(node[idx]);
				}
			}
		}
		current = next;
		if (current.length === 0) {
			break;
		}
	}
	return current;
}

function firstStringPath(root: unknown, path: string | undefined): string {
	const hits = evalSimpleJsonPath(root, path);
	for (const val of hits) {
		if (typeof val === "string" && val.trim()) {
			return val.trim();
		}
		if (typeof val === "number" && Number.isFinite(val)) {
			return String(val);
		}
	}
	return "";
}

function replaceTemplate(value: string, vars: Record<string, string>): string {
	let out = value;
	for (const [k, v] of Object.entries(vars)) {
		out = out.split(k).join(v);
	}
	// Kazumi rules like lzizy wrap "@keyword" in literal quotes in query templates.
	const unquoted = SURROUNDING_QUOTES_RE.exec(out.trim());
	if (unquoted && Object.values(vars).some(v => v && unquoted[1] === v)) {
		return unquoted[1];
	}
	return out;
}

function buildKazumiUrl(reqCfg: VodKazumiRequestConfig, vars: Record<string, string>): string {
	const urlStr = replaceTemplate(reqCfg.url, vars);
	const url = new URL(urlStr);
	if (reqCfg.query) {
		for (const [key, rawVal] of Object.entries(reqCfg.query)) {
			url.searchParams.set(key, replaceTemplate(String(rawVal), vars));
		}
	}
	return url.toString();
}

function buildKazumiHeaders(
	source: VodSourceDescriptor,
	reqCfg: VodKazumiRequestConfig,
): Record<string, string> {
	const headers: Record<string, string> = {
		"User-Agent": source.kazumi?.userAgent || BROWSER_UA,
		Accept: "application/json,text/plain,*/*",
	};
	if (source.kazumi?.referer) {
		headers.Referer = source.kazumi.referer;
	}
	for (const map of [source.header, reqCfg.headers]) {
		if (!map) {
			continue;
		}
		for (const [k, v] of Object.entries(map)) {
			if (SAFE_HEADER_KEY_RE.test(k.trim())) {
				headers[k.trim()] = String(v).slice(0, 512);
			}
		}
	}
	return headers;
}

function resolvePoster(raw: string, baseURL?: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		return "";
	}
	if (HTTP_URL_RE.test(trimmed)) {
		return trimmed;
	}
	if (trimmed.startsWith("//")) {
		return `https:${trimmed}`;
	}
	if (baseURL && HTTP_URL_RE.test(baseURL)) {
		try {
			return new URL(trimmed, baseURL).toString();
		} catch {
			return "";
		}
	}
	return "";
}

async function fetchKazumiJson(
	source: VodSourceDescriptor,
	reqCfg: VodKazumiRequestConfig,
	vars: Record<string, string>,
	options: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: VodFetchImpl },
): Promise<unknown> {
	if (reqCfg.method && reqCfg.method.toUpperCase() !== "GET") {
		throw new VodCmsError("该 Kazumi 规则使用非 GET 请求，暂不支持", "cms-invalid");
	}
	const targetUrl = buildKazumiUrl(reqCfg, vars);
	const headers = buildKazumiHeaders(source, reqCfg);
	const resp = await fetchPublicVodBuffer(targetUrl, {
		headers,
		timeoutMs: options.timeoutMs ?? 8000,
		maxBytes: 2 * 1024 * 1024,
		signal: options.signal,
		fetchImpl: options.fetchImpl,
	});
	if (resp.status < 200 || resp.status >= 300) {
		throw new VodCmsError(`站源返回 HTTP ${resp.status}`, "cms-unreachable", resp.status);
	}
	const text = resp.body.toString("utf8").replace(BOM_RE, "").trim();
	if (!text) {
		throw new VodCmsError("站源返回空响应", "cms-empty");
	}
	try {
		return JSON.parse(text);
	} catch {
		throw new VodCmsError("Kazumi API 规则返回非 JSON 数据", "cms-html");
	}
}

export async function searchKazumiSource(
	source: VodSourceDescriptor,
	query: string,
	options: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: VodFetchImpl } = {},
): Promise<VodSearchItem[]> {
	const cfg = source.kazumi?.searchApiConfig;
	if (!cfg) {
		throw new VodCmsError("缺少 Kazumi searchApiConfig", "cms-invalid");
	}
	const payload = await fetchKazumiJson(
		source,
		cfg.request,
		{ "@keyword": query.trim() },
		options,
	);
	const rows = evalSimpleJsonPath(payload, cfg.listPath);
	const out: VodSearchItem[] = [];
	const seen = new Set<string>();
	for (const row of rows) {
		const rawId = firstStringPath(row, cfg.sourcePath);
		const id =
			cfg.sourceTemplate && rawId
				? replaceTemplate(cfg.sourceTemplate, { "@source": rawId })
				: rawId;
		const name = firstStringPath(row, cfg.namePath);
		if (!id || !name || seen.has(id)) {
			continue;
		}
		seen.add(id);
		const rawPoster =
			firstStringPath(row, cfg.posterPath) ||
			firstStringPath(row, "$.vod_pic") ||
			firstStringPath(row, "$.pic");
		const remarks =
			firstStringPath(row, cfg.remarksPath) ||
			firstStringPath(row, "$.vod_remarks") ||
			firstStringPath(row, "$.note");
		const year =
			firstStringPath(row, cfg.yearPath) ||
			firstStringPath(row, "$.vod_year") ||
			firstStringPath(row, "$.year");
		out.push({
			id,
			name,
			poster: resolvePoster(rawPoster, source.kazumi?.baseURL),
			remarks,
			year,
			area: firstStringPath(row, "$.vod_area"),
			typeName: firstStringPath(row, "$.type_name") || "动漫",
			sourceKey: source.key,
			sourceName: source.name,
			...(source.managed ? {} : { sourceApi: source.api }),
		});
		if (out.length >= 40) {
			break;
		}
	}
	return out;
}

export async function fetchKazumiDetail(
	source: VodSourceDescriptor,
	vodId: string,
	options: { timeoutMs?: number; signal?: AbortSignal; fetchImpl?: VodFetchImpl } = {},
): Promise<VodDetail> {
	const cfg = source.kazumi?.chapterApiConfig;
	if (!cfg) {
		throw new VodCmsError("缺少 Kazumi chapterApiConfig", "cms-invalid");
	}
	const payload = await fetchKazumiJson(
		source,
		cfg.request,
		{ "@source": vodId.trim() },
		{ ...options, timeoutMs: options.timeoutMs ?? 10_000 },
	);

	// Locate primary record object for metadata (handles `$.info`, `$.data`, `$.list[0]`).
	const metaNode =
		evalSimpleJsonPath(payload, "$.info")[0] ??
		evalSimpleJsonPath(payload, "$.data")[0] ??
		evalSimpleJsonPath(payload, "$.list[0]")[0] ??
		payload;

	let vodPlayFrom = "";
	let vodPlayUrl = "";
	if (cfg.format !== "nested") {
		const rawFrom = firstStringPath(payload, cfg.roadNamesPath);
		const rawUrl = firstStringPath(payload, cfg.roadEpisodesPath);
		const roadSep = cfg.roadSeparator || "$$$";
		const epSep = cfg.episodeSeparator || "#";
		const fieldSep = cfg.fieldSeparator || "$";
		vodPlayFrom = roadSep === "$$$" ? rawFrom : rawFrom.split(roadSep).join("$$$");
		vodPlayUrl = rawUrl
			.split(roadSep)
			.map(group =>
				group
					.split(epSep)
					.map(ep => {
						if (fieldSep === "$") {
							return ep;
						}
						const idx = ep.indexOf(fieldSep);
						return idx >= 0
							? `${ep.slice(0, idx)}$${ep.slice(idx + fieldSep.length)}`
							: ep;
					})
					.join("#"),
			)
			.join("$$$");
	}

	const lines = parseVodPlayLines(vodPlayFrom, vodPlayUrl);
	const rawPoster = firstStringPath(metaNode, "$.vod_pic") || firstStringPath(metaNode, "$.pic");

	return {
		id: vodId.trim(),
		name:
			firstStringPath(metaNode, "$.vod_name") ||
			firstStringPath(metaNode, "$.name") ||
			vodId.trim(),
		poster: resolvePoster(rawPoster, source.kazumi?.baseURL),
		remarks: firstStringPath(metaNode, "$.vod_remarks"),
		year: firstStringPath(metaNode, "$.vod_year"),
		area: firstStringPath(metaNode, "$.vod_area"),
		lang: firstStringPath(metaNode, "$.vod_lang"),
		actor: firstStringPath(metaNode, "$.vod_actor"),
		director: firstStringPath(metaNode, "$.vod_director"),
		typeName: firstStringPath(metaNode, "$.type_name") || "动漫",
		content: firstStringPath(metaNode, "$.vod_content")
			.replace(HTML_TAG_RE, " ")
			.replace(WHITESPACE_RE, " ")
			.trim(),
		sourceKey: source.key,
		sourceName: source.name,
		lines,
	};
}

export async function probeKazumiSource(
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
		const items = await searchKazumiSource(source, "a", {
			timeoutMs: options.timeoutMs ?? 6000,
			signal: options.signal,
			fetchImpl: options.fetchImpl,
		});
		return {
			ok: true,
			latencyMs: Date.now() - start,
			count: items.length,
			classes: 0,
		};
	} catch (error) {
		const err =
			error instanceof VodCmsError
				? error
				: new VodCmsError(
						error instanceof Error ? error.message : "探测失败",
						"cms-unreachable",
					);
		return {
			ok: false,
			latencyMs: Date.now() - start,
			count: 0,
			classes: 0,
			errorCode: err.code,
			errorMessage: err.message,
		};
	}
}
