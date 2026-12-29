import crypto from "node:crypto";
import { Semaphore } from "@divine/synchronization";
import express from "express";
import { z } from "zod";
import { assertPublicMediaUrl } from "../ffprobe.js";
import { getLogger } from "../logger.js";
import { conf } from "../ott-config.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import { asyncHandler } from "../util/async-handler.js";
import {
	fetchCmsDetail,
	fetchPublicVodBuffer,
	probeCmsSource,
	searchCmsSource,
	VodCmsError,
} from "../vod/cms-client.js";
import { fetchKazumiDetail, probeKazumiSource, searchKazumiSource } from "../vod/kazumi-client.js";
import {
	decodeVodConfigBuffer,
	decodeVodConfigText,
	extractVodConfig,
} from "../vod/config-decoder.js";
import { rewriteVodM3u8 } from "../vod/m3u8-filter.js";
import { classifyEpisodeUrl } from "../vod/play-lines.js";
import type {
	VodDetail,
	VodRepoEntry,
	VodSearchItem,
	VodSkippedSource,
	VodSourceDescriptor,
	VodSourceSearchStatus,
} from "../vod/types.js";

const log = getLogger("api/vod");

const UPSTREAM_SLOTS = new Semaphore(6);
async function withUpstreamSlot<T>(fn: () => Promise<T>): Promise<T> {
	await UPSTREAM_SLOTS.wait();
	try {
		return await fn();
	} finally {
		UPSTREAM_SLOTS.signal();
	}
}
const MAX_SOURCES_PER_SEARCH = 10;
const MAX_SOURCES_PER_PROBE = 12;
const MAX_REPO_EXPAND = 8;
const MAX_M3U8_BYTES = 1024 * 1024;
const M3U8_LINK_TTL_SECONDS = 6 * 60 * 60;
const SEARCH_CACHE_TTL_MS = 5 * 60_000;
const DETAIL_CACHE_TTL_MS = 15 * 60_000;
const BROWSER_M3U8_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FALLBACK_SIGNING_SECRET = crypto.randomBytes(32).toString("hex");
const HTTP_URL_RE = /^https?:\/\//i;
const EXTM3U_RE = /#EXTM3U/i;
const BOM_RE = /^\uFEFF/;
const XML_ROOT_RE = /<(?:list|video|rss)[\s>]/i;
const WWW_PREFIX_RE = /^www\./i;
const XML_PATH_SUFFIX_RE = /\/xml\/?$/i;
const SAFE_KEY_CHAR_RE = /[^a-zA-Z0-9._-]+/g;
const PK_MASK_RE = /(;pk;).*$/i;
const TRAILING_SLASHES_RE = /\/+$/;

interface CacheItem<T> {
	value: T;
	expiresAt: number;
}

function createLruCache<T>(maxEntries: number, ttlMs: number) {
	const store = new Map<string, CacheItem<T>>();
	return {
		get(key: string): T | undefined {
			const hit = store.get(key);
			if (!hit) {
				return undefined;
			}
			if (hit.expiresAt <= Date.now()) {
				store.delete(key);
				return undefined;
			}
			store.delete(key);
			store.set(key, hit);
			return hit.value;
		},
		set(key: string, value: T, overrideTtlMs = ttlMs): void {
			store.delete(key);
			store.set(key, { value, expiresAt: Date.now() + overrideTtlMs });
			while (store.size > maxEntries) {
				const oldest = store.keys().next().value;
				if (oldest === undefined) {
					break;
				}
				store.delete(oldest);
			}
		},
	};
}

const searchCache = createLruCache<VodSearchItem[]>(128, SEARCH_CACHE_TTL_MS);
const detailCache = createLruCache<VodDetail>(128, DETAIL_CACHE_TTL_MS);

function signingKey(): string {
	const raw = conf.get("session_secret");
	const base = typeof raw === "string" && raw.length > 0 ? raw : FALLBACK_SIGNING_SECRET;
	return crypto.createHash("sha256").update(`ott-vod-m3u8-v1:${base}`).digest("hex");
}

export function signVodM3u8Params(url: string, filterAds: boolean, exp: number): string {
	const payload = `${url}|${filterAds ? "1" : "0"}|${exp}`;
	return crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export function verifyVodM3u8Signature(
	url: string,
	filterAds: boolean,
	exp: number,
	sig: string,
): boolean {
	if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
		return false;
	}
	const expected = signVodM3u8Params(url, filterAds, exp);
	const a = Buffer.from(sig);
	const b = Buffer.from(expected);
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildSignedVodM3u8Path(
	url: string,
	filterAds: boolean,
	ttlSeconds = M3U8_LINK_TTL_SECONDS,
): string {
	const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
	const sig = signVodM3u8Params(url, filterAds, exp);
	const qs = new URLSearchParams({
		url,
		filterAds: filterAds ? "1" : "0",
		exp: String(exp),
		sig,
	});
	return `/api/vod/m3u8?${qs.toString()}`;
}

export function getManagedVodSources(): VodSourceDescriptor[] {
	const raw = String(conf.get("vod.sources_json") ?? "").trim();
	if (!raw) {
		return [];
	}
	try {
		const parsed = decodeVodConfigText(raw);
		const extracted = extractVodConfig(parsed);
		return extracted.sites.map(site => ({ ...site, managed: true }));
	} catch (error) {
		log.warn(
			`Failed to parse vod.sources_json: ${error instanceof Error ? error.message : String(error)}`,
		);
		return [];
	}
}

const kazumiRequestSchema = z.object({
	method: z.enum(["GET", "POST"]).optional(),
	url: z.string().trim().url().max(512),
	headers: z.record(z.string(), z.string().max(512)).optional(),
	query: z.record(z.string(), z.union([z.string().max(256), z.number(), z.boolean()])).optional(),
});

const kazumiApiConfigSchema = z.object({
	baseURL: z.string().max(512).optional(),
	referer: z.string().max(512).optional(),
	userAgent: z.string().max(512).optional(),
	searchApiConfig: z.object({
		request: kazumiRequestSchema,
		listPath: z.string().min(1).max(128),
		namePath: z.string().min(1).max(128),
		sourcePath: z.string().min(1).max(128),
		posterPath: z.string().max(128).optional(),
		remarksPath: z.string().max(128).optional(),
		yearPath: z.string().max(128).optional(),
		sourceTemplate: z.string().max(256).optional(),
	}),
	chapterApiConfig: z.object({
		request: kazumiRequestSchema,
		format: z.enum(["delimited", "nested"]).optional(),
		roadNamesPath: z.string().max(128).optional(),
		roadEpisodesPath: z.string().max(128).optional(),
		roadSeparator: z.string().max(16).optional(),
		episodeSeparator: z.string().max(16).optional(),
		fieldSeparator: z.string().max(16).optional(),
	}),
});

const sourceInputSchema = z.object({
	key: z.string().trim().min(1).max(64),
	name: z.string().trim().min(1).max(80),
	api: z.string().trim().url().max(512).optional(),
	protocol: z.enum(["cms", "kazumi-api"]).optional(),
	type: z.number().int().min(0).max(10).optional(),
	searchable: z.boolean().optional(),
	managed: z.boolean().optional(),
	header: z.record(z.string(), z.string().max(512)).optional(),
	kazumi: kazumiApiConfigSchema.optional(),
});

function resolveIncomingSource(
	input: z.infer<typeof sourceInputSchema>,
	managedMap: Map<string, VodSourceDescriptor>,
): VodSourceDescriptor | null {
	if (input.managed) {
		return managedMap.get(input.key) ?? null;
	}
	if (!input.api || !HTTP_URL_RE.test(input.api)) {
		return null;
	}
	return {
		key: input.key,
		name: input.name,
		api: input.api,
		protocol: input.protocol ?? (input.kazumi ? "kazumi-api" : "cms"),
		type: input.type ?? 1,
		searchable: input.searchable ?? true,
		header: input.header,
		...(input.kazumi ? { kazumi: input.kazumi } : {}),
		managed: false,
	};
}

const importSchema = z.object({
	url: z.string().trim().max(1024).optional(),
	rawText: z.string().max(512_000).optional(),
	password: z.string().max(128).optional(),
	repoIndices: z.array(z.number().int().min(0).max(64)).max(MAX_REPO_EXPAND).optional(),
});

const probeSchema = z.object({
	sources: z.array(sourceInputSchema).min(1).max(MAX_SOURCES_PER_PROBE),
});

const searchSchema = z.object({
	query: z.string().trim().min(1).max(120),
	page: z.number().int().min(1).max(20).optional(),
	sources: z.array(sourceInputSchema).min(1).max(MAX_SOURCES_PER_SEARCH),
});

const detailSchema = z.object({
	source: sourceInputSchema,
	vodId: z.string().trim().min(1).max(128),
});

const resolvePlaySchema = z.object({
	url: z.string().trim().min(1).max(2048),
	flag: z.string().trim().max(128).optional(),
	filterAds: z.boolean().optional(),
});

function parsePkUrl(raw: string, explicitPassword?: string): { url: string; password: string } {
	const pkIndex = raw.indexOf(";pk;");
	if (pkIndex >= 0) {
		return {
			url: raw.slice(0, pkIndex).trim(),
			password: explicitPassword || raw.slice(pkIndex + 4).trim(),
		};
	}
	return { url: raw.trim(), password: explicitPassword ?? "" };
}

function scoreSearchItem(item: VodSearchItem, query: string): number {
	const name = item.name.toLowerCase();
	const q = query.toLowerCase();
	if (name === q) {
		return 0;
	}
	if (name.startsWith(q)) {
		return 1;
	}
	if (name.includes(q)) {
		return 2;
	}
	return 3;
}

export const vodPublicRouter = express.Router();

vodPublicRouter.get(
	"/m3u8",
	asyncHandler(async (req, res) => {
		if (!conf.get("vod.m3u8_proxy_enabled")) {
			res.status(404).json({ success: false, error: { name: "FeatureDisabled" } });
			return;
		}
		const targetUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
		const filterAds = req.query.filterAds !== "0";
		const exp = Number(req.query.exp);
		const sig = typeof req.query.sig === "string" ? req.query.sig : "";

		if (
			!targetUrl ||
			!HTTP_URL_RE.test(targetUrl) ||
			!sig ||
			!verifyVodM3u8Signature(targetUrl, filterAds, exp, sig)
		) {
			res.status(403).json({
				success: false,
				error: { name: "InvalidSignature", message: "播放清单签名无效或已过期" },
			});
			return;
		}

		if (!(await consumeRateLimitPoints(res, req.ip, 2))) {
			return;
		}

		await assertPublicMediaUrl(targetUrl);
		let resp;
		try {
			resp = await withUpstreamSlot(() =>
				fetchPublicVodBuffer(targetUrl, {
					headers: {
						"User-Agent": BROWSER_M3U8_UA,
						Accept: "application/vnd.apple.mpegurl,application/x-mpegurl,text/plain,*/*",
					},
					timeoutMs: 12_000,
					maxBytes: MAX_M3U8_BYTES,
				}),
			);
		} catch (error) {
			res.status(502).json({
				success: false,
				error: {
					name: "UpstreamError",
					message: error instanceof Error ? error.message : "上游播放清单拉取失败",
				},
			});
			return;
		}
		if (resp.status < 200 || resp.status >= 300) {
			res.status(502).json({
				success: false,
				error: { name: "UpstreamError", message: `上游返回 HTTP ${resp.status}` },
			});
			return;
		}
		const bodyText = resp.body.toString("utf8");
		if (!EXTM3U_RE.test(bodyText.slice(0, 1024))) {
			res.status(502).json({
				success: false,
				error: { name: "InvalidPlaylist", message: "上游返回内容不是有效的 M3U8 清单" },
			});
			return;
		}

		const rewritten = rewriteVodM3u8(bodyText, {
			baseUrl: resp.url || targetUrl,
			filterAds,
			rewriteVariantUrl: absUrl => buildSignedVodM3u8Path(absUrl, filterAds),
		});

		res.set({
			"Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
			"Access-Control-Allow-Origin": "*",
			"Cache-Control": "private, max-age=30",
			"X-OTT-Vod-Ads-Removed": String(rewritten.removedSegments),
		});
		res.send(rewritten.playlist);
	}),
);

export const vodRouter = express.Router();

vodRouter.get("/sources", (_req, res) => {
	const managed = getManagedVodSources().map(s => ({
		key: s.key,
		name: s.name,
		type: s.type ?? 1,
		searchable: s.searchable ?? true,
		managed: true,
	}));
	res.json({
		managed,
		m3u8ProxyEnabled: Boolean(conf.get("vod.m3u8_proxy_enabled")),
	});
});

vodRouter.post(
	"/import",
	asyncHandler(async (req, res) => {
		const parsedBody = importSchema.safeParse(req.body);
		if (!parsedBody.success) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "请提供有效的订阅链接或配置文本" },
			});
			return;
		}
		if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
			return;
		}

		const {
			url: rawInputUrl,
			rawText,
			password: explicitPassword,
			repoIndices,
		} = parsedBody.data;
		if (!rawInputUrl && !rawText) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "请粘贴接口地址、订阅链接或配置 JSON" },
			});
			return;
		}

		let decoded: unknown;
		let resolvedBaseUrl = "";

		if (rawText && rawText.trim().length > 0) {
			try {
				decoded = decodeVodConfigText(rawText, { password: explicitPassword });
			} catch (error) {
				res.status(400).json({
					success: false,
					error: {
						name: "InvalidConfig",
						message: error instanceof Error ? error.message : "配置解析失败",
					},
				});
				return;
			}
		} else if (rawInputUrl) {
			const { url, password } = parsePkUrl(rawInputUrl, explicitPassword);
			if (!HTTP_URL_RE.test(url)) {
				res.status(400).json({
					success: false,
					error: { name: "BadApiArgument", message: "仅支持 http:// 或 https:// 链接" },
				});
				return;
			}
			resolvedBaseUrl = url;
			let fetched;
			try {
				fetched = await withUpstreamSlot(() =>
					fetchPublicVodBuffer(url, { timeoutMs: 12_000, maxBytes: 4 * 1024 * 1024 }),
				);
			} catch (error) {
				res.status(422).json({
					success: false,
					error: {
						name: "UpstreamError",
						message:
							error instanceof Error
								? error.message
								: "无法拉取订阅链接，请检查地址是否可访问",
					},
				});
				return;
			}
			if (fetched.status < 200 || fetched.status >= 300) {
				res.status(422).json({
					success: false,
					error: {
						name: "UpstreamError",
						message: `订阅链接返回 HTTP ${fetched.status}`,
					},
				});
				return;
			}

			// First check if the URL itself IS a direct MacCMS JSON/XML endpoint.
			const bodyText = fetched.body.toString("utf8").replace(BOM_RE, "").trim();
			let looksLikeSingleCms = false;
			if (bodyText.startsWith("<") && XML_ROOT_RE.test(bodyText)) {
				looksLikeSingleCms = true;
			} else {
				try {
					const maybeJson = JSON.parse(bodyText) as Record<string, unknown>;
					if (
						maybeJson &&
						typeof maybeJson === "object" &&
						!Array.isArray(maybeJson) &&
						(Array.isArray(maybeJson.list) || Array.isArray(maybeJson.class)) &&
						!Array.isArray(maybeJson.sites) &&
						!Array.isArray(maybeJson.urls) &&
						!maybeJson.api_site
					) {
						looksLikeSingleCms = true;
					}
				} catch {
					// Not plain JSON — proceed to TVBox/encrypted decoder.
				}
			}

			if (looksLikeSingleCms) {
				const parsedUrl = new URL(url);
				const hostLabel = parsedUrl.hostname.replace(WWW_PREFIX_RE, "");
				const cleanApi = `${parsedUrl.origin}${parsedUrl.pathname}`;
				const isXml =
					bodyText.startsWith("<") || XML_PATH_SUFFIX_RE.test(parsedUrl.pathname);
				res.json({
					kind: "sites",
					sites: [
						{
							key: hostLabel.replace(SAFE_KEY_CHAR_RE, "_"),
							name: hostLabel,
							api: cleanApi,
							type: isXml ? 0 : 1,
							searchable: true,
						},
					],
					skipped: [],
					repos: [],
				});
				return;
			}

			try {
				decoded = decodeVodConfigBuffer(fetched.body, {
					baseUrl: fetched.url || url,
					password,
				});
			} catch (error) {
				res.status(400).json({
					success: false,
					error: {
						name: "InvalidConfig",
						message:
							error instanceof Error ? error.message : "订阅内容无法识别或解密失败",
					},
				});
				return;
			}
		}

		const extracted = extractVodConfig(decoded, resolvedBaseUrl);

		// Multi-repo config without explicit warehouse selection: return list for picker UI!
		if (extracted.kind === "repos" && (!repoIndices || repoIndices.length === 0)) {
			res.json({
				kind: "repos",
				repos: extracted.repos.map(r => ({
					index: r.index,
					name: r.name,
					url: r.url.replace(PK_MASK_RE, "$1***"),
				})),
				sites: [],
				skipped: [],
			});
			return;
		}

		// Expand selected multi-repo warehouses when repoIndices are supplied.
		if (extracted.repos.length > 0 && repoIndices && repoIndices.length > 0) {
			const selected = extracted.repos
				.filter(r => repoIndices.includes(r.index))
				.slice(0, MAX_REPO_EXPAND);
			const allSites: VodSourceDescriptor[] = [...extracted.sites];
			const allSkipped: VodSkippedSource[] = [...extracted.skipped];
			const seenApis = new Set(
				allSites.map(s => s.api.replace(TRAILING_SLASHES_RE, "").toLowerCase()),
			);
			const seenKeys = new Set(allSites.map(s => s.key));
			const repoResults: VodRepoEntry[] = [];

			await Promise.all(
				selected.map(async repo => {
					const { url, password } = parsePkUrl(repo.url);
					try {
						const resp = await withUpstreamSlot(() =>
							fetchPublicVodBuffer(url, {
								timeoutMs: 12_000,
								maxBytes: 4 * 1024 * 1024,
							}),
						);
						if (resp.status < 200 || resp.status >= 300) {
							throw new Error(`HTTP ${resp.status}`);
						}
						const childDecoded = decodeVodConfigBuffer(resp.body, {
							baseUrl: resp.url || url,
							password,
						});
						const childExtracted = extractVodConfig(childDecoded, resp.url || url);
						for (const site of childExtracted.sites) {
							const norm = site.api.replace(TRAILING_SLASHES_RE, "").toLowerCase();
							if (seenApis.has(norm)) {
								continue;
							}
							seenApis.add(norm);
							let key = site.key;
							let n = 2;
							while (seenKeys.has(key)) {
								key = `${site.key}_${n}`;
								n += 1;
							}
							seenKeys.add(key);
							allSites.push({ ...site, key });
						}
						allSkipped.push(...childExtracted.skipped);
						repoResults.push({
							index: repo.index,
							name: repo.name,
							url: repo.url.replace(PK_MASK_RE, "$1***"),
						});
					} catch (error) {
						repoResults.push({
							index: repo.index,
							name: repo.name,
							url: repo.url.replace(PK_MASK_RE, "$1***"),
							error: error instanceof Error ? error.message : "加载失败",
						});
					}
				}),
			);

			res.json({
				kind: "sites",
				sites: allSites,
				skipped: allSkipped.slice(0, 60),
				repos: repoResults,
			});
			return;
		}

		res.json({
			kind: "sites",
			sites: extracted.sites,
			skipped: extracted.skipped.slice(0, 60),
			repos: [],
		});
	}),
);

vodRouter.post(
	"/probe",
	asyncHandler(async (req, res) => {
		const parsed = probeSchema.safeParse(req.body);
		if (!parsed.success) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "测速参数无效" },
			});
			return;
		}
		if (!(await consumeRateLimitPoints(res, req.ip, 4))) {
			return;
		}
		const managedMap = new Map(getManagedVodSources().map(s => [s.key, s]));
		const resolved = parsed.data.sources
			.map(s => resolveIncomingSource(s, managedMap))
			.filter((s): s is VodSourceDescriptor => s !== null);

		const results = await Promise.all(
			resolved.map(source =>
				withUpstreamSlot(async () => ({
					sourceKey: source.key,
					sourceName: source.name,
					...(source.protocol === "kazumi-api"
						? await probeKazumiSource(source, { timeoutMs: 6000 })
						: await probeCmsSource(source, { timeoutMs: 6000 })),
				})),
			),
		);
		res.json({ results });
	}),
);

vodRouter.post(
	"/search",
	asyncHandler(async (req, res) => {
		const parsed = searchSchema.safeParse(req.body);
		if (!parsed.success) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "请输入有效的搜索关键词和点播源" },
			});
			return;
		}
		if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
			return;
		}
		const { query, page = 1, sources } = parsed.data;
		const managedMap = new Map(getManagedVodSources().map(s => [s.key, s]));
		const activeSources = sources
			.map(s => resolveIncomingSource(s, managedMap))
			.filter((s): s is VodSourceDescriptor => s !== null && s.searchable !== false);

		if (activeSources.length === 0) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "没有可用的可搜索点播源" },
			});
			return;
		}

		const allResults: VodSearchItem[] = [];
		const sourceStatuses: VodSourceSearchStatus[] = [];

		await Promise.all(
			activeSources.map(async source => {
				const start = Date.now();
				const cacheKey = `${source.api}|${query.toLowerCase()}|${page}`;
				const cached = searchCache.get(cacheKey);
				if (cached) {
					allResults.push(...cached);
					sourceStatuses.push({
						sourceKey: source.key,
						sourceName: source.name,
						ok: true,
						count: cached.length,
						latencyMs: 0,
					});
					return;
				}
				try {
					const items = await withUpstreamSlot(() =>
						source.protocol === "kazumi-api"
							? searchKazumiSource(source, query, { timeoutMs: 8000 })
							: searchCmsSource(source, query, { page, timeoutMs: 8000 }),
					);
					searchCache.set(cacheKey, items);
					allResults.push(...items);
					sourceStatuses.push({
						sourceKey: source.key,
						sourceName: source.name,
						ok: true,
						count: items.length,
						latencyMs: Date.now() - start,
					});
				} catch (error) {
					const cmsErr =
						error instanceof VodCmsError
							? error
							: new VodCmsError(
									error instanceof Error ? error.message : "搜索失败",
									"cms-unreachable",
								);
					sourceStatuses.push({
						sourceKey: source.key,
						sourceName: source.name,
						ok: false,
						count: 0,
						latencyMs: Date.now() - start,
						errorCode: cmsErr.code,
						errorMessage: cmsErr.message,
					});
				}
			}),
		);

		allResults.sort((a, b) => {
			const scoreDiff = scoreSearchItem(a, query) - scoreSearchItem(b, query);
			if (scoreDiff !== 0) {
				return scoreDiff;
			}
			const yearDiff = Number(b.year || 0) - Number(a.year || 0);
			if (yearDiff !== 0) {
				return yearDiff;
			}
			return a.name.localeCompare(b.name, "zh-CN");
		});

		res.json({
			query,
			page,
			results: allResults,
			sourceStatuses,
		});
	}),
);

vodRouter.post(
	"/detail",
	asyncHandler(async (req, res) => {
		const parsed = detailSchema.safeParse(req.body);
		if (!parsed.success) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "影片详情参数无效" },
			});
			return;
		}
		if (!(await consumeRateLimitPoints(res, req.ip, 3))) {
			return;
		}
		const managedMap = new Map(getManagedVodSources().map(s => [s.key, s]));
		const source = resolveIncomingSource(parsed.data.source, managedMap);
		if (!source) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "无效的点播源" },
			});
			return;
		}

		const cacheKey = `${source.api}|detail|${parsed.data.vodId}`;
		const cached = detailCache.get(cacheKey);
		if (cached) {
			res.json({ detail: cached });
			return;
		}

		try {
			const detail = await withUpstreamSlot(() =>
				source.protocol === "kazumi-api"
					? fetchKazumiDetail(source, parsed.data.vodId, { timeoutMs: 10_000 })
					: fetchCmsDetail(source, parsed.data.vodId, { timeoutMs: 10_000 }),
			);
			detailCache.set(cacheKey, detail);
			res.json({ detail });
		} catch (error) {
			const cmsErr =
				error instanceof VodCmsError
					? error
					: new VodCmsError(
							error instanceof Error ? error.message : "详情加载失败",
							"cms-unreachable",
						);
			res.status(422).json({
				success: false,
				error: { name: cmsErr.code, message: cmsErr.message },
			});
		}
	}),
);

vodRouter.post(
	"/resolve-play",
	asyncHandler(async (req, res) => {
		const parsed = resolvePlaySchema.safeParse(req.body);
		if (!parsed.success) {
			res.status(400).json({
				success: false,
				error: { name: "BadApiArgument", message: "播放地址无效" },
			});
			return;
		}
		const classified = classifyEpisodeUrl(parsed.data.url, parsed.data.flag ?? "");
		if (classified.kind === "unsupported" || !classified.url) {
			res.status(400).json({
				success: false,
				error: {
					name: "UnsupportedPlayUrl",
					message: "该线路不是浏览器可直接播放的 HLS/MP4 地址，请切换其他线路",
				},
			});
			return;
		}
		await assertPublicMediaUrl(classified.url);
		const isHls = classified.kind === "hls" || classified.kind === "derived-hls";
		const filterAds = parsed.data.filterAds ?? true;
		const proxyEnabled = Boolean(conf.get("vod.m3u8_proxy_enabled"));
		const cleanPath =
			isHls && proxyEnabled ? buildSignedVodM3u8Path(classified.url, filterAds) : undefined;

		res.json({
			service: isHls ? "hls" : "direct",
			url: classified.url,
			cleanPath,
			kind: classified.kind,
		});
	}),
);
