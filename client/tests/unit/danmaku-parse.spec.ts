import { describe, expect, it, vi } from "vitest";
import { parseDanmakuXml, shiftDanmakuTime } from "@/util/danmaku/parse";

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<i>
	<chatserver>chat.bilibili.com</chatserver>
	<mission>0</mission>
	<d p="0,1,25,16711680,1412878811,0,61f94885,0">红字滚动</d>
	<d p="12.5,5,25,65280,1413001515,0,9865e823,0">顶部绿字</d>
	<d p="13,4,25,16777215,1413001538,0,9865e823,0">底部白字</d>
	<d p="14,6,25,16777215,1413000000,0,abcdef,0">逆向滚动</d>
	<d p="15,7,25,16777215,1413000000,0,abcdef,0">高级弹幕</d>
	<d p="16,8,25,16777215,1413000000,0,abcdef,0">代码弹幕</d>
	<d p="bad,1,25,16777215,1413000000,0,abcdef,0">坏时间</d>
	<d p="20,1,25,16777215,1413000000,0,abcdef,0"></d>
</i>`;

describe("parseDanmakuXml", () => {
	it("reads Bilibili XML into comments sorted by time", () => {
		const items = parseDanmakuXml(SAMPLE);
		expect(items.map(item => item.text)).toEqual([
			"红字滚动",
			"顶部绿字",
			"底部白字",
			"逆向滚动",
		]);
		expect(items[0]).toEqual({
			time: 0,
			mode: "scroll",
			color: "#ff0000",
			text: "红字滚动",
		});
		expect(items[1]).toEqual({
			time: 12.5,
			mode: "top",
			color: "#00ff00",
			text: "顶部绿字",
		});
		expect(items[2].mode).toBe("bottom");
		// Mode 6 is a reverse scroll; it rides the ordinary scroll lanes here.
		expect(items[3].mode).toBe("scroll");
	});

	it("preserves entity decoding, XML line endings and mixed CDATA", () => {
		const sample = (text: string) => '<i><d p="0,1,25,0">' + text + "</d></i>";
		expect(parseDanmakuXml(sample("a&amp;b\r\nc&#33;"))[0].text).toBe("a&b\nc!");
		expect(parseDanmakuXml(sample("a<![CDATA[<b>]]><!--skip-->c"))[0].text).toBe("a<b>c");
	});
	it("returns nothing for a malformed or empty document", () => {
		expect(parseDanmakuXml("<html><body>404</body></html>")).toEqual([]);
		expect(parseDanmakuXml("")).toEqual([]);
	});

	it("keeps comments after raw control characters that XML forbids", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<i>
	<chatserver>chat.bilibili.com</chatserver>
	<d p="1,1,25,16777215,1413000000,0,abcdef,0">先说话</d>
	<d p="2,1,25,16777215,1413000000,0,abcdef,0">带退格\u0008的弹幕</d>
	<d p="3,1,25,16777215,1413000000,0,abcdef,0">后面还能看到</d>
</i>`;
		expect(parseDanmakuXml(xml).map(item => item.text)).toEqual([
			"先说话",
			"带退格的弹幕",
			"后面还能看到",
		]);
	});

	it("shifts every comment when another source's timeline is off", () => {
		const items = parseDanmakuXml(SAMPLE);
		const shifted = shiftDanmakuTime(items, 1.5);
		expect(shifted.map(item => item.time)).toEqual(items.map(item => item.time + 1.5));
		// The original list is left alone: the offset belongs to the binding, not the parse.
		expect(items[0].time).toBe(0);
		expect(shiftDanmakuTime(items, 0)).toBe(items);
	});
});

describe("danmaku text boundaries", () => {
	it("preserves declaration-like text inside CDATA", () => {
		const items = parseDanmakuXml(
			'<i><d p="1,1,25,16777215"><![CDATA[<!ENTITY hello>]]></d></i>',
		);
		expect(items.map(item => item.text)).toEqual(["<!ENTITY hello>"]);
	});

	it("skips nested elements and oversized text while keeping normal comments", () => {
		const xml =
			'<i><d p="1,1"><span>nested</span></d>' +
			'<d p="2,1">' +
			"x".repeat(2001) +
			'</d><d p="3,1">normal</d></i>';
		expect(parseDanmakuXml(xml).map(item => item.text)).toEqual(["normal"]);
	});
});

describe("danmaku sanitized markup boundaries", () => {
	it("rechecks comments after stripping controls before allocating a DOM", () => {
		const parse = vi.spyOn(DOMParser.prototype, "parseFromString");
		try {
			expect(() => parseDanmakuXml("<i>" + "<d\u0008/>".repeat(100001) + "</i>")).toThrow(
				"comment limit",
			);
			expect(parse).not.toHaveBeenCalled();
		} finally {
			parse.mockRestore();
		}
	});
});
