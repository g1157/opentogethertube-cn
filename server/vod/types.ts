export type VodSourceFormat = "json" | "xml" | "auto";
export type VodSourceProtocol = "cms" | "kazumi-api";

export interface VodKazumiRequestConfig {
	method?: "GET" | "POST";
	url: string;
	headers?: Record<string, string>;
	query?: Record<string, string | number | boolean>;
	bodyType?: "json" | "form" | "text";
	body?: unknown;
}

export interface VodKazumiApiConfig {
	baseURL?: string;
	referer?: string;
	userAgent?: string;
	searchApiConfig: {
		request: VodKazumiRequestConfig;
		listPath: string;
		namePath: string;
		sourcePath: string;
		posterPath?: string;
		remarksPath?: string;
		yearPath?: string;
		sourceTemplate?: string;
	};
	chapterApiConfig: {
		request: VodKazumiRequestConfig;
		format?: "delimited" | "nested";
		roadNamesPath?: string;
		roadEpisodesPath?: string;
		roadSeparator?: string;
		episodeSeparator?: string;
		fieldSeparator?: string;
		roadsPath?: string;
		roadNamePath?: string;
		episodesPath?: string;
		episodeNamePath?: string;
		episodeUrlPath?: string;
	};
}

export type VodSourceErrorCode =
	| "cms-html"
	| "cms-no-search"
	| "cms-unreachable"
	| "cms-not-media"
	| "cms-empty"
	| "cms-invalid";

export interface VodSourceDescriptor {
	key: string;
	name: string;
	api: string;
	protocol?: VodSourceProtocol;
	/** MacCMS / TVBox site type: 0 = XML, 1 = JSON, 4 = JSON/action. */
	type?: number;
	searchable?: boolean;
	/** Optional safe HTTP headers (e.g. User-Agent, Referer). */
	header?: Record<string, string>;
	/** Declarative Kazumi v9/v10 API rule definition when `protocol === "kazumi-api"`. */
	kazumi?: VodKazumiApiConfig;
	/** True when declared by server environment/config rather than browser storage. */
	managed?: boolean;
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
	skipped?: boolean;
}

export type VodPlayEpisodeKind = "hls" | "direct" | "derived-hls" | "unsupported";

export interface VodPlayEpisode {
	name: string;
	url: string;
	/** Original URL before `/play/<token>/index.m3u8` derivation, when derived. */
	rawUrl?: string;
	kind: VodPlayEpisodeKind;
}

export interface VodPlayLine {
	flag: string;
	kind: VodPlayEpisodeKind;
	playable: boolean;
	episodes: VodPlayEpisode[];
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
	/** Present when the search response already included full play URLs. */
	hasInlineLines?: boolean;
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

export interface VodSourceSearchStatus {
	sourceKey: string;
	sourceName: string;
	ok: boolean;
	count: number;
	latencyMs: number;
	errorCode?: VodSourceErrorCode;
	errorMessage?: string;
}
