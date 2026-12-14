import { describe, expect, it } from "vitest";
import { assDialogueVtt } from "@/util/ass-dialogue";

const header = [
	"[Script Info]",
	"Timer: 100.0000",
	"[V4+ Styles]",
	"Format: Name, Fontname, Alignment, MarginL",
	"Style: Default, Noto Sans SC, 2, 10",
	"Style: Title, Noto Sans SC, 8, 10",
	"[Events]",
	"Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
	"Comment: this is not displayed",
	"",
].join("\r\n");
const row = "Dialogue: 0,0:00:02.05,0:00:04.16,Default,,0,0,0,,";
const file = header + row + "Hello";

describe("lightweight ASS dialogue", () => {
	it("preserves time boundaries, literal markup, commas and explicit line breaks", () => {
		const next = "Dialogue: 0,0:00:04.16,1:01:23.40,Default,,0,0,0,,";
		expect(assDialogueVtt(header + row + "你好, <b>&\\Nsecond\\hline\n" + next + "A\\nB")).toBe(
			"WEBVTT\n\n00:00:02.050 --> 00:00:04.160\n你好, &lt;b&gt;&amp;\nsecond\u00a0line\n\n00:00:04.160 --> 01:01:23.400\nA B\n\n",
		);
	});

	it("accepts SSA's marked field and ignores comments and unused title styles", () => {
		const ssa = file
			.replace("V4+", "V4")
			.replace("Layer,", "Marked,")
			.replace("Dialogue: 0", "Dialogue: Marked=0");
		expect(assDialogueVtt(ssa)).toContain("Hello");
		expect(assDialogueVtt(ssa)).not.toContain("not displayed");
	});

	it.each([
		["positioned", file.replace("Hello", "{\\pos(2,5)}Hello")],
		["animated", file + "{\\k12}"],
		["drawing", file + "{\\p1}m 0 0"],
		["overlap", file + "\n" + row + "Other"],
		["upper style", file.replace("16,Default", "16,Title")],
		["margins", file.replace("0,0,0,,", "4,0,0,,")],
		["effect", file.replace(",,Hello", ",Banner,Hello")],
		["reversed", file.replace("04.16", "01.00")],
		["bad time", file.replace("02.05", "60.00")],
		["unknown event format", file.replace("Start, End", "End, Start")],
		["empty line", file + "\\N\\Nextra"],
		["unsupported timer", file.replace("100.0000", "50.0000")],
		["invalid bytes", file + "\uFFFD"],
		["oversize", file + "x".repeat(512 * 1024)],
		["missing events", header],
		["incomplete", header + "Dialogue: 0"],
	])("leaves %s tracks entirely to the source renderer", (_, content) => {
		expect(assDialogueVtt(content)).toBeNull();
	});
});
