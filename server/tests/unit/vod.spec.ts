import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
	buildSignedVodM3u8Path,
	signVodM3u8Params,
	verifyVodM3u8Signature,
} from "../../api/vod.js";
import {
	fetchCmsDetail,
	parseCmsXml,
	searchCmsSource,
	VodCmsError,
	type VodFetchImpl,
} from "../../vod/cms-client.js";
import {
	evalSimpleJsonPath,
	fetchKazumiDetail,
	searchKazumiSource,
} from "../../vod/kazumi-client.js";
import {
	decodeVodConfigBuffer,
	decodeVodConfigText,
	extractVodConfig,
} from "../../vod/config-decoder.js";
import { rewriteVodM3u8 } from "../../vod/m3u8-filter.js";
import {
	derivePlayPageMediaUrl,
	parseVodPlayLines,
	pickFallbackVodLine,
} from "../../vod/play-lines.js";

function encryptTvbox2423(plainJson: string, key = "ottkey", iv = "1234567890123"): string {
	const pad16 = (s: string) => (s.length >= 16 ? s.slice(0, 16) : s + "1".repeat(16 - s.length));
	const cipher = crypto.createCipheriv(
		"aes-128-cbc",
		Buffer.from(pad16(key)),
		Buffer.from(pad16(iv)),
	);
	const encrypted = Buffer.concat([
		cipher.update(Buffer.from(plainJson, "utf8")),
		cipher.final(),
	]);
	const prefix = Buffer.from(`$#${key}#$`, "utf8").toString("hex");
	const suffix = Buffer.from(iv, "utf8").toString("hex");
	return `${prefix}${encrypted.toString("hex")}${suffix}`;
}

describe("VOD config decoder & extractor", () => {
	it("decodes JSONC with comments, Markdown fences, and MoonTV api_site map", () => {
		const raw = [
			"```json",
			"{",
			"  // MoonTV / LibreTV config",
			'  "api_site": {',
			'    "alpha": { "name": "Alpha VOD", "api": "https://cms.example.com/api.php/provide/vod/" },',
			'    "beta": { "name": "Beta XML", "api": "https://xml.example.com/api.php/provide/vod/at/xml/", "type": 0 },',
			"  },",
			"}",
			"```",
		].join("\n");
		const parsed = decodeVodConfigText(raw);
		const extracted = extractVodConfig(parsed);
		expect(extracted.kind).toBe("sites");
		expect(extracted.sites).toHaveLength(2);
		expect(extracted.sites[0].key).toBe("alpha");
		expect(extracted.sites[1].type).toBe(0);
	});

	it("decodes TVBoxOSC 2423 AES-128-CBC envelope and classifies web CMS vs Android spiders", () => {
		const payload = JSON.stringify({
			sites: [
				{
					key: "cms1",
					name: "标准采集",
					type: 1,
					api: "https://ok.example.com/api.php/provide/vod/",
				},
				{ key: "jar1", name: "安卓豆瓣", type: 3, api: "csp_Douban" },
				{
					key: "js1",
					name: "DRPY 源",
					type: 3,
					api: "https://cdn.example.com/drpy2.min.js",
				},
			],
		});
		const encoded = encryptTvbox2423(payload);
		const decoded = decodeVodConfigText(encoded);
		const extracted = extractVodConfig(decoded);
		expect(extracted.sites).toHaveLength(1);
		expect(extracted.sites[0].key).toBe("cms1");
		expect(extracted.skipped).toHaveLength(2);
		expect(extracted.skipped.map(s => s.kind)).toEqual(["jar", "drpy"]);
	});

	it("supports 影视仓 storeHouse multi-repo, apostrophes inside JSON strings, and csp_* plain-ext CMS rescue", () => {
		const storeHousePayload = JSON.stringify({
			storeHouse: [
				{ sourceName: "主仓", sourceUrl: "https://repo.example.com/a.json" },
				{ sourceName: "备仓", sourceUrl: "./b.json" },
			],
		});
		const shExtracted = extractVodConfig(
			decodeVodConfigText(storeHousePayload),
			"https://repo.example.com/root/index.json",
		);
		expect(shExtracted.kind).toBe("repos");
		expect(shExtracted.repos).toHaveLength(2);
		expect(shExtracted.repos[0].name).toBe("主仓");
		expect(shExtracted.repos[1].url).toBe("https://repo.example.com/root/b.json");

		const dirtyWithApostrophe = `{
			// Mike's config
			"sites": [
				{
					"key": "appys",
					"name": "Mike's CMS",
					"type": 3,
					"api": "csp_AppYsV2",
					"ext": "https://app.example.com/api.php/provide/vod/"
				}
			]
		}`;
		const extExtracted = extractVodConfig(decodeVodConfigText(dirtyWithApostrophe));
		expect(extExtracted.sites).toHaveLength(1);
		expect(extExtracted.sites[0].api).toBe("https://app.example.com/api.php/provide/vod/");
	});

	it("strips JPEG jacket + ** Base64 wrapper and detects multi-repo warehouses", () => {
		const repoJson = JSON.stringify({
			urls: [
				{ name: "主仓", url: "https://repo.example.com/main.json" },
				{ name: "备仓", url: "./backup.json" },
			],
		});
		const jacket = Buffer.concat([
			Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]),
			Buffer.from(`ABCD1234**${Buffer.from(repoJson, "utf8").toString("base64")}`, "utf8"),
		]);
		const decoded = decodeVodConfigBuffer(jacket, {
			baseUrl: "https://repo.example.com/root/index.json",
		});
		const extracted = extractVodConfig(decoded, "https://repo.example.com/root/index.json");
		expect(extracted.kind).toBe("repos");
		expect(extracted.repos).toHaveLength(2);
		expect(extracted.repos[1].url).toBe("https://repo.example.com/root/backup.json");
	});
});

describe("VOD play-lines parser & fallback", () => {
	it("derives /play/<token>/index.m3u8 but leaves /share/ pages alone", () => {
		expect(derivePlayPageMediaUrl("https://cdn.example.com/play/abc123")).toBe(
			"https://cdn.example.com/play/abc123/index.m3u8",
		);
		expect(derivePlayPageMediaUrl("https://cdn.example.com/share/abc123")).toBe("");
	});

	it("ranks direct HLS lines first, deduplicates identical derived URLs, and supports bounded fallback", () => {
		const from = "quark$$$cloud$$$m3u8line$$$mp4line";
		const url = [
			"第1集$https://pan.quark.cn/s/xyz123",
			"第1集$https://play.example.com/play/tok1#第2集$https://play.example.com/play/tok2",
			"第1集$https://play.example.com/play/tok1/index.m3u8#第2集$https://play.example.com/play/tok2/index.m3u8",
			"第1集$https://cdn.example.com/ep1.mp4#第2集$https://cdn.example.com/ep2.mp4",
		].join("$$$");

		const lines = parseVodPlayLines(from, url);
		// cloud line resolves to the exact same URLs as m3u8line, so the native hls copy wins;
		// direct mp4 is ranked ahead of unsupported quark share.
		expect(lines.map(l => l.flag)).toEqual(["m3u8line", "mp4line", "quark"]);
		expect(lines[0].playable).toBe(true);
		expect(lines[0].episodes[0].url).toBe("https://play.example.com/play/tok1/index.m3u8");
		expect(lines[1].kind).toBe("direct");
		expect(lines[2].playable).toBe(false);

		const fb = pickFallbackVodLine(lines, ["m3u8line"], 1);
		expect(fb?.line.flag).toBe("mp4line");
		expect(fb?.episode.url).toBe("https://cdn.example.com/ep2.mp4");
		expect(pickFallbackVodLine(lines, ["m3u8line", "mp4line"], 1)).toBeNull();
	});
});

describe("VOD M3U8 rewriter & ad-block cleaner", () => {
	it("resolves relative URIs and strips foreign-origin #EXT-X-DISCONTINUITY ad splice", () => {
		const manifest = [
			"#EXTM3U",
			"#EXT-X-VERSION:3",
			"#EXT-X-TARGETDURATION:6",
			"#EXTINF:5.0,",
			"seg0.ts",
			"#EXTINF:5.0,",
			"seg1.ts",
			"#EXTINF:5.0,",
			"seg2.ts",
			"#EXTINF:5.0,",
			"seg3.ts",
			"#EXT-X-DISCONTINUITY",
			"#EXTINF:4.0,",
			"https://ads.othercdn.example/ad/0.ts",
			"#EXTINF:4.0,",
			"https://ads.othercdn.example/ad/1.ts",
			"#EXT-X-DISCONTINUITY",
			"#EXTINF:5.0,",
			"seg4.ts",
			"#EXTINF:5.0,",
			"seg5.ts",
			"#EXT-X-ENDLIST",
		].join("\n");

		const result = rewriteVodM3u8(manifest, {
			baseUrl: "https://media.example.com/hls/ep1/index.m3u8",
			filterAds: true,
		});
		expect(result.isMaster).toBe(false);
		expect(result.removedSegments).toBe(2);
		expect(result.playlist).toContain("https://media.example.com/hls/ep1/seg0.ts");
		expect(result.playlist).toContain("https://media.example.com/hls/ep1/seg5.ts");
		expect(result.playlist).not.toContain("ads.othercdn.example");
	});

	it("rewrites master playlist variants through callback", () => {
		const master = [
			"#EXTM3U",
			"#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080",
			"1080p/index.m3u8",
		].join("\n");
		const result = rewriteVodM3u8(master, {
			baseUrl: "https://media.example.com/hls/master.m3u8",
			filterAds: true,
			rewriteVariantUrl: abs => `/api/vod/m3u8?url=${encodeURIComponent(abs)}`,
		});
		expect(result.isMaster).toBe(true);
		expect(result.playlist).toContain(
			"/api/vod/m3u8?url=https%3A%2F%2Fmedia.example.com%2Fhls%2F1080p%2Findex.m3u8",
		);
	});
});

describe("VOD CMS XML/JSON client & error classification", () => {
	it("parses MacCMS XML detail with CDATA play lines", () => {
		const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="5.1">
  <list page="1" pagecount="1">
    <video>
      <id>42</id>
      <name><![CDATA[测试番剧]]></name>
      <pic>https://img.example.com/42.jpg</pic>
      <note><![CDATA[更新至02集]]></note>
      <dl>
        <dd flag="m3u8"><![CDATA[第01集$https://cdn.example.com/1.m3u8#第02集$https://cdn.example.com/2.m3u8]]></dd>
      </dl>
    </video>
  </list>
</rss>`;
		const parsed = parseCmsXml(xml);
		expect(parsed?.list).toHaveLength(1);
		expect(parsed?.list[0].vod_name).toBe("测试番剧");
		expect(parsed?.list[0].vod_play_from).toBe("m3u8");
	});

	it("classifies HTML challenge pages as cms-html and search-disabled text as cms-no-search", async () => {
		const htmlFetch: VodFetchImpl = async url => ({
			url,
			status: 200,
			headers: { "content-type": "text/html" },
			body: Buffer.from("<!doctype html><html><body>Just a moment...</body></html>"),
		});
		await expect(
			searchCmsSource(
				{
					key: "s1",
					name: "HTML Site",
					api: "https://s1.example.com/api.php/provide/vod/",
				},
				"test",
				{ fetchImpl: htmlFetch },
			),
		).rejects.toMatchObject({ code: "cms-html" } satisfies Partial<VodCmsError>);

		const disabledFetch: VodFetchImpl = async url => ({
			url,
			status: 200,
			headers: { "content-type": "text/plain" },
			body: Buffer.from("暂不支持搜索功能"),
		});
		await expect(
			searchCmsSource(
				{ key: "s2", name: "NoSearch", api: "https://s2.example.com/api.php/provide/vod/" },
				"test",
				{ fetchImpl: disabledFetch },
			),
		).rejects.toMatchObject({ code: "cms-no-search" } satisfies Partial<VodCmsError>);
	});

	it("fetches and normalizes JSON detail with ranked play lines", async () => {
		const jsonFetch: VodFetchImpl = async url => ({
			url,
			status: 200,
			headers: { "content-type": "application/json" },
			body: Buffer.from(
				JSON.stringify({
					list: [
						{
							vod_id: 99,
							vod_name: "三体",
							vod_pic: "https://img.example.com/99.jpg",
							vod_year: "2023",
							vod_remarks: "全30集",
							vod_play_from: "web$$$ffm3u8",
							vod_play_url:
								"第1集$https://site.example.com/share/abc$$$第1集$https://cdn.example.com/ep1.m3u8",
						},
					],
				}),
			),
		});
		const detail = await fetchCmsDetail(
			{ key: "s3", name: "JSON Site", api: "https://s3.example.com/api.php/provide/vod/" },
			"99",
			{ fetchImpl: jsonFetch },
		);
		expect(detail.name).toBe("三体");
		expect(detail.lines[0].flag).toBe("ffm3u8");
		expect(detail.lines[0].playable).toBe(true);
		expect(detail.lines[1].playable).toBe(false);
	});
});

describe("VOD M3U8 URL signing", () => {
	it("signs and verifies valid URLs and rejects tampered or expired tokens", () => {
		const url = "https://cdn.example.com/live/index.m3u8";
		const future = Math.floor(Date.now() / 1000) + 300;
		const sig = signVodM3u8Params(url, true, future);
		expect(verifyVodM3u8Signature(url, true, future, sig)).toBe(true);
		expect(verifyVodM3u8Signature(url, false, future, sig)).toBe(false);
		expect(verifyVodM3u8Signature("https://evil.example.com/x.m3u8", true, future, sig)).toBe(
			false,
		);
		expect(verifyVodM3u8Signature(url, true, future - 600, sig)).toBe(false);

		const path = buildSignedVodM3u8Path(url, true, 600);
		expect(path).toContain("/api/vod/m3u8?");
		expect(path).toContain("sig=");
	});
});

describe("Kazumi v9/v10 API rules", () => {
	it("extracts Kazumi API rules, skips XPath/WebView rules, and expands index.json rule repos", () => {
		const apiRule = {
			api: "9",
			name: "animeApi",
			baseURL: "https://ani.example.com",
			searchMode: "api",
			chapterMode: "api",
			searchApiConfig: {
				request: {
					method: "GET",
					url: "https://api.example.com/Vod/get_list",
					query: { vod_name: "@keyword" },
				},
				listPath: "$.info.rows[*]",
				namePath: "$.vod_name",
				sourcePath: "$.vod_id",
			},
			chapterApiConfig: {
				request: {
					method: "GET",
					url: "https://api.example.com/Vod/get_detail",
					query: { vod_id: "@source" },
				},
				format: "delimited",
				roadNamesPath: "$.info.vod_play_from",
				roadEpisodesPath: "$.info.vod_play_url",
				roadSeparator: "$$$",
				episodeSeparator: "#",
				fieldSeparator: "$",
			},
		};
		const res = extractVodConfig(apiRule);
		expect(res.sites).toHaveLength(1);
		expect(res.sites[0].protocol).toBe("kazumi-api");
		expect(res.sites[0].kazumi?.searchApiConfig.listPath).toBe("$.info.rows[*]");

		const webviewRule = {
			api: "5",
			name: "ageWebview",
			baseURL: "https://age.example.com/",
			useWebview: true,
			searchURL: "https://age.example.com/search?q=@keyword",
			chapterRoads: "//div/ul",
		};
		const skippedRes = extractVodConfig(webviewRule);
		expect(skippedRes.sites).toHaveLength(0);
		expect(skippedRes.skipped).toHaveLength(1);
		expect(skippedRes.skipped[0].kind).toBe("webview");

		const indexRepo = [
			{ name: "giriGiriLove", version: "2.7", useNativePlayer: true },
			{ name: "lzizy", version: "1.0.2", useNativePlayer: true },
		];
		const repoRes = extractVodConfig(
			indexRepo,
			"https://raw.githubusercontent.com/Predidit/KazumiRules/main/index.json",
		);
		expect(repoRes.kind).toBe("repos");
		expect(repoRes.repos).toHaveLength(2);
		expect(repoRes.repos[0].url).toBe(
			"https://raw.githubusercontent.com/Predidit/KazumiRules/main/giriGiriLove.json",
		);
	});

	it("evaluates JSONPath and executes Kazumi API search & detail with ranked lines", async () => {
		expect(
			evalSimpleJsonPath({ info: { rows: [{ id: 1 }, { id: 2 }] } }, "$.info.rows[*]"),
		).toHaveLength(2);
		const rule = extractVodConfig({
			api: "9",
			name: "giriTest",
			baseURL: "https://ani.example.com",
			searchMode: "api",
			chapterMode: "api",
			searchApiConfig: {
				request: {
					method: "GET",
					url: "https://api.example.com/Vod/get_list",
					query: { vod_name: "@keyword" },
				},
				listPath: "$.info.rows[*]",
				namePath: "$.vod_name",
				sourcePath: "$.vod_id",
			},
			chapterApiConfig: {
				request: {
					method: "GET",
					url: "https://api.example.com/Vod/get_detail",
					query: { vod_id: "@source" },
				},
				format: "delimited",
				roadNamesPath: "$.info.vod_play_from",
				roadEpisodesPath: "$.info.vod_play_url",
				roadSeparator: "$$$",
				episodeSeparator: "#",
				fieldSeparator: "$",
			},
		}).sites[0];

		const mockFetch: VodFetchImpl = async url => {
			if (url.includes("get_list")) {
				return {
					url,
					status: 200,
					headers: {},
					body: Buffer.from(
						JSON.stringify({
							info: {
								rows: [
									{
										vod_id: 25524,
										vod_name: "葬送的芙莉莲",
										vod_pic: "/img/1.jpg",
									},
								],
							},
						}),
					),
				};
			}
			return {
				url,
				status: 200,
				headers: {},
				body: Buffer.from(
					JSON.stringify({
						info: {
							vod_id: 25524,
							vod_name: "葬送的芙莉莲",
							vod_play_from: "chs$$$hls",
							vod_play_url:
								"第01集$https://cdn.example.com/ep1.mp4$$$第01集$https://cdn.example.com/ep1.m3u8",
						},
					}),
				),
			};
		};

		const items = await searchKazumiSource(rule, "芙莉莲", { fetchImpl: mockFetch });
		expect(items).toHaveLength(1);
		expect(items[0].poster).toBe("https://ani.example.com/img/1.jpg");

		const detail = await fetchKazumiDetail(rule, "25524", { fetchImpl: mockFetch });
		expect(detail.lines[0].flag).toBe("hls");
		expect(detail.lines[0].kind).toBe("hls");
		expect(detail.lines[1].flag).toBe("chs");
		expect(detail.lines[1].kind).toBe("direct");
	});
});
