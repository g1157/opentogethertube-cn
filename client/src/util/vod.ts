import { API } from "@/common-http";
import type { VideoAdd } from "ott-common/models/video";

export const VOD_SOURCES_STORAGE_KEY = "ott-vod-sources-v1";
export const VOD_HISTORY_STORAGE_KEY = "ott-vod-search-history-v1";
export const VOD_FILTER_ADS_STORAGE_KEY = "ott-vod-filter-ads-v1";
const HTTP_URL_RE = /^https?:\/\//i;
const TRAILING_SLASHES_RE = /\/+$/;

export type VodSourceErrorCode =
	| "cms-html"
	| "cms-no-search"
	| "cms-unreachable"
	| "cms-not-media"
	| "cms-empty"
	| "cms-invalid";

export interface VodSource {
	key: string;
	name: string;
	api?: string;
	protocol?: "cms" | "kazumi-api";
	type?: number;
	searchable?: boolean;
	enabled: boolean;
	managed?: boolean;
	header?: Record<string, string>;
	kazumi?: Record<string, unknown>;
}

export interface VodSkippedSource {
	key: string;
	name: string;
	kind: "jar" | "guard" | "js" | "drpy" | "webview" | "unknown";
	reason: string;
}

export interface VodRepoEntry {
	index: number;
	name: string;
	url: string;
	error?: string;
}

export interface VodImportResponse {
	kind: "sites" | "repos";
	sites: Array<Omit<VodSource, "enabled">>;
	skipped: VodSkippedSource[];
	repos: VodRepoEntry[];
}

export interface VodProbeResult {
	sourceKey: string;
	sourceName: string;
	ok: boolean;
	latencyMs: number;
	count: number;
	classes: number;
	errorCode?: VodSourceErrorCode;
	errorMessage?: string;
}

export interface VodSearchItem {
	id: string;
	name: string;
	poster: string;
	remarks: string;
	year: string;
	area: string;
	typeName: string;
	sourceKey: string;
	sourceName: string;
	sourceApi?: string;
	hasInlineLines?: boolean;
}

export interface VodSourceSearchStatus {
	sourceKey: string;
	sourceName: string;
	ok: boolean;
	count: number;
	latencyMs: number;
	errorCode?: VodSourceErrorCode;
	errorMessage?: string;
}

export interface VodSearchResponse {
	query: string;
	page: number;
	results: VodSearchItem[];
	sourceStatuses: VodSourceSearchStatus[];
}

export type VodPlayEpisodeKind = "hls" | "direct" | "derived-hls" | "unsupported";

export interface VodPlayEpisode {
	name: string;
	url: string;
	rawUrl?: string;
	kind: VodPlayEpisodeKind;
}

export interface VodPlayLine {
	flag: string;
	kind: VodPlayEpisodeKind;
	playable: boolean;
	episodes: VodPlayEpisode[];
}

export interface VodDetail {
	id: string;
	name: string;
	poster: string;
	remarks: string;
	year: string;
	area: string;
	lang: string;
	actor: string;
	director: string;
	typeName: string;
	content: string;
	sourceKey: string;
	sourceName: string;
	lines: VodPlayLine[];
}

export interface VodGroupedResult {
	groupKey: string;
	name: string;
	poster: string;
	remarks: string;
	year: string;
	area: string;
	typeName: string;
	items: VodSearchItem[];
}

export interface VodResolvedPlay {
	service: "hls" | "direct";
	url: string;
	cleanPath?: string;
	kind: VodPlayEpisodeKind;
}

function readStorage(key: string): string {
	try {
		return localStorage.getItem(key) ?? "";
	} catch {
		return "";
	}
}

function writeStorage(key: string, value: string): void {
	try {
		localStorage.setItem(key, value);
	} catch {
		// Ignore storage quota / privacy mode errors.
	}
}

export function loadLocalVodSources(): VodSource[] {
	const raw = readStorage(VOD_SOURCES_STORAGE_KEY);
	if (!raw) {
		return [];
	}
	try {
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) {
			return [];
		}
		return parsed
			.filter(
				(entry): entry is VodSource =>
					Boolean(entry) &&
					typeof entry === "object" &&
					typeof (entry as VodSource).key === "string" &&
					typeof (entry as VodSource).api === "string" &&
					HTTP_URL_RE.test((entry as VodSource).api ?? ""),
			)
			.map(entry => ({
				key: entry.key,
				name: String(entry.name || entry.key),
				api: entry.api,
				...(entry.protocol ? { protocol: entry.protocol } : {}),
				type: typeof entry.type === "number" ? entry.type : 1,
				searchable: entry.searchable !== false,
				enabled: entry.enabled !== false,
				managed: false,
				...(entry.header ? { header: entry.header } : {}),
				...(entry.kazumi ? { kazumi: entry.kazumi } : {}),
			}));
	} catch {
		return [];
	}
}

export function saveLocalVodSources(sources: VodSource[]): void {
	const localOnly = sources.filter(s => !s.managed && s.api);
	writeStorage(VOD_SOURCES_STORAGE_KEY, JSON.stringify(localOnly.slice(0, 60)));
}

export function mergeVodSources(
	existing: VodSource[],
	incoming: Array<Omit<VodSource, "enabled">>,
): VodSource[] {
	const out: VodSource[] = [...existing];
	const seenApis = new Set(
		existing
			.map(s => (s.api ?? "").replace(TRAILING_SLASHES_RE, "").toLowerCase())
			.filter(Boolean),
	);
	const seenKeys = new Set(existing.map(s => s.key));
	for (const item of incoming) {
		const normApi = (item.api ?? "").replace(TRAILING_SLASHES_RE, "").toLowerCase();
		if (normApi && seenApis.has(normApi)) {
			continue;
		}
		if (normApi) {
			seenApis.add(normApi);
		}
		let key = item.key;
		let suffix = 2;
		while (seenKeys.has(key)) {
			key = `${item.key}_${suffix}`;
			suffix += 1;
		}
		seenKeys.add(key);
		out.push({
			...item,
			key,
			enabled: true,
		});
	}
	return out;
}

export function loadVodSearchHistory(): string[] {
	const raw = readStorage(VOD_HISTORY_STORAGE_KEY);
	if (!raw) {
		return [];
	}
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed)
			? parsed
					.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
					.slice(0, 12)
			: [];
	} catch {
		return [];
	}
}

export function pushVodSearchHistory(query: string): string[] {
	const clean = query.trim();
	if (!clean) {
		return loadVodSearchHistory();
	}
	const next = [clean, ...loadVodSearchHistory().filter(q => q !== clean)].slice(0, 12);
	writeStorage(VOD_HISTORY_STORAGE_KEY, JSON.stringify(next));
	return next;
}

export function clearVodSearchHistory(): void {
	writeStorage(VOD_HISTORY_STORAGE_KEY, "[]");
}

export function loadVodFilterAdsPref(): boolean {
	const raw = readStorage(VOD_FILTER_ADS_STORAGE_KEY);
	return raw === "" ? true : raw !== "0";
}

export function saveVodFilterAdsPref(enabled: boolean): void {
	writeStorage(VOD_FILTER_ADS_STORAGE_KEY, enabled ? "1" : "0");
}

export function normalizeTitleForGroup(name: string): string {
	return name
		.toLowerCase()
		.replace(/[\s\-_:：·•.,，。!！?？()（）[\]【】《》'"“”‘’]/g, "")
		.trim();
}

/** Group search results by normalized title (MoonTV-style multi-source aggregation). */
export function groupVodSearchResults(items: VodSearchItem[]): VodGroupedResult[] {
	const groups = new Map<string, VodGroupedResult>();
	for (const item of items) {
		const norm = normalizeTitleForGroup(item.name) || `${item.sourceKey}:${item.id}`;
		const existing = groups.get(norm);
		if (!existing) {
			groups.set(norm, {
				groupKey: norm,
				name: item.name,
				poster: item.poster,
				remarks: item.remarks,
				year: item.year,
				area: item.area,
				typeName: item.typeName,
				items: [item],
			});
		} else {
			if (!existing.poster && item.poster) {
				existing.poster = item.poster;
			}
			if (!existing.year && item.year) {
				existing.year = item.year;
			}
			if (!existing.remarks && item.remarks) {
				existing.remarks = item.remarks;
			}
			if (!existing.items.some(i => i.sourceKey === item.sourceKey && i.id === item.id)) {
				existing.items.push(item);
			}
		}
	}
	return [...groups.values()];
}

function toApiSourcePayload(source: VodSource) {
	return {
		key: source.key,
		name: source.name,
		...(source.managed ? { managed: true } : { api: source.api }),
		...(source.protocol ? { protocol: source.protocol } : {}),
		type: source.type ?? 1,
		searchable: source.searchable !== false,
		...(source.header ? { header: source.header } : {}),
		...(source.kazumi ? { kazumi: source.kazumi } : {}),
	};
}

export async function fetchServerVodSources(): Promise<{
	managed: VodSource[];
	m3u8ProxyEnabled: boolean;
}> {
	const res = await API.get<{
		managed?: Array<Omit<VodSource, "enabled">>;
		m3u8ProxyEnabled?: boolean;
	}>("/vod/sources");
	const managed = Array.isArray(res.data?.managed)
		? res.data.managed.map(s => ({ ...s, managed: true, enabled: true }))
		: [];
	return {
		managed,
		m3u8ProxyEnabled: res.data?.m3u8ProxyEnabled !== false,
	};
}

export async function importVodConfig(payload: {
	url?: string;
	rawText?: string;
	password?: string;
	repoIndices?: number[];
}): Promise<VodImportResponse> {
	const res = await API.post<VodImportResponse>("/vod/import", payload);
	return res.data;
}

export async function probeVodSources(sources: VodSource[]): Promise<VodProbeResult[]> {
	const res = await API.post<{ results: VodProbeResult[] }>("/vod/probe", {
		sources: sources.slice(0, 12).map(toApiSourcePayload),
	});
	return res.data.results ?? [];
}

export async function searchVodSources(
	query: string,
	sources: VodSource[],
	page = 1,
): Promise<VodSearchResponse> {
	const enabled = sources.filter(s => s.enabled && s.searchable !== false).slice(0, 10);
	const res = await API.post<VodSearchResponse>("/vod/search", {
		query: query.trim(),
		page,
		sources: enabled.map(toApiSourcePayload),
	});
	return res.data;
}

export async function fetchVodDetail(source: VodSource, vodId: string): Promise<VodDetail> {
	const res = await API.post<{ detail: VodDetail }>("/vod/detail", {
		source: toApiSourcePayload(source),
		vodId,
	});
	return res.data.detail;
}

export async function resolveVodPlayUrl(
	url: string,
	flag: string,
	filterAds: boolean,
): Promise<VodResolvedPlay> {
	const res = await API.post<VodResolvedPlay>("/vod/resolve-play", {
		url,
		flag,
		filterAds,
	});
	return res.data;
}

export function buildVodVideoAdd(
	detail: VodDetail,
	line: VodPlayLine,
	episode: VodPlayEpisode,
	resolved: VodResolvedPlay,
	useCleanM3u8: boolean,
): VideoAdd {
	const playUrl =
		useCleanM3u8 && resolved.cleanPath && typeof window !== "undefined"
			? new URL(resolved.cleanPath, window.location.origin).toString()
			: resolved.url;
	const epLabel = episode.name.trim();
	const title =
		epLabel && epLabel !== detail.name && epLabel !== "正片"
			? `${detail.name} · ${epLabel}`
			: detail.name;
	return {
		service: resolved.service,
		id: playUrl,
		metadata: {
			title,
			description: `${detail.sourceName} · ${line.flag}`,
			mime: resolved.service === "hls" ? "application/vnd.apple.mpegurl" : "video/mp4",
			...(detail.poster ? { thumbnail: detail.poster } : {}),
			cors: true,
		},
	};
}
