import { describe, expect, it } from "vitest";
import {
	buildVodVideoAdd,
	groupVodSearchResults,
	mergeVodSources,
	type VodDetail,
	type VodPlayEpisode,
	type VodPlayLine,
	type VodSearchItem,
	type VodSource,
} from "@/util/vod";

describe("client VOD utilities", () => {
	it("groups search results with the same normalized title across multiple sources", () => {
		const items: VodSearchItem[] = [
			{
				id: "1",
				name: "葬送的芙莉莲",
				poster: "https://a.example.com/1.jpg",
				remarks: "更新至28集",
				year: "2023",
				area: "日本",
				typeName: "动漫",
				sourceKey: "srcA",
				sourceName: "源 A",
			},
			{
				id: "88",
				name: "葬送的芙莉莲 ",
				poster: "",
				remarks: "全28集",
				year: "2023",
				area: "日本",
				typeName: "番剧",
				sourceKey: "srcB",
				sourceName: "源 B",
			},
			{
				id: "2",
				name: "三体",
				poster: "https://a.example.com/2.jpg",
				remarks: "全30集",
				year: "2023",
				area: "大陆",
				typeName: "国产剧",
				sourceKey: "srcA",
				sourceName: "源 A",
			},
		];
		const grouped = groupVodSearchResults(items);
		expect(grouped).toHaveLength(2);
		expect(grouped[0].items).toHaveLength(2);
		expect(grouped[0].poster).toBe("https://a.example.com/1.jpg");
		expect(grouped[1].name).toBe("三体");
	});

	it("deduplicates merged VOD sources by API URL and keeps keys unique", () => {
		const existing: VodSource[] = [
			{
				key: "cms",
				name: "Alpha",
				api: "https://a.example.com/api.php/provide/vod/",
				enabled: true,
			},
		];
		const merged = mergeVodSources(existing, [
			{ key: "dup", name: "Alpha Dup", api: "https://a.example.com/api.php/provide/vod" },
			{ key: "cms", name: "Beta", api: "https://b.example.com/api.php/provide/vod/" },
		]);
		expect(merged).toHaveLength(2);
		expect(merged[1].key).toBe("cms_2");
		expect(merged[1].enabled).toBe(true);
	});

	it("builds VideoAdd using signed clean M3U8 URL when enabled and raw URL otherwise", () => {
		const detail: VodDetail = {
			id: "10",
			name: "三体",
			poster: "https://img.example.com/10.jpg",
			remarks: "全30集",
			year: "2023",
			area: "大陆",
			lang: "国语",
			actor: "",
			director: "",
			typeName: "国产剧",
			content: "",
			sourceKey: "srcA",
			sourceName: "源 A",
			lines: [],
		};
		const line: VodPlayLine = { flag: "ffm3u8", kind: "hls", playable: true, episodes: [] };
		const ep: VodPlayEpisode = {
			name: "第01集",
			url: "https://cdn.example.com/ep1.m3u8",
			kind: "hls",
		};
		const resolved = {
			service: "hls" as const,
			url: ep.url,
			cleanPath: "/api/vod/m3u8?url=https%3A%2F%2Fcdn.example.com%2Fep1.m3u8&sig=abc",
			kind: "hls" as const,
		};

		const cleaned = buildVodVideoAdd(detail, line, ep, resolved, true);
		expect(cleaned.service).toBe("hls");
		expect(cleaned.id).toContain("/api/vod/m3u8?");
		expect(cleaned.metadata?.title).toBe("三体 · 第01集");

		const raw = buildVodVideoAdd(detail, line, ep, resolved, false);
		expect(raw.id).toBe("https://cdn.example.com/ep1.m3u8");
	});
});
