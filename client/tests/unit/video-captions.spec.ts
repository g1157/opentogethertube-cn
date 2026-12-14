import { describe, expect, it, vi, afterEach } from "vitest";
import { effectScope, nextTick, shallowRef, ref } from "vue";
import { useVideoCaptions } from "@/components/composables/video-captions";

function createVideo() {
	const video = document.createElement("video");
	const cue = {
		text: "<i>Hello</i>",
		line: "auto",
		getCueAsHTML: () => document.createTextNode("Hello"),
	};
	const track = Object.assign(new EventTarget(), {
		mode: "showing",
		kind: "subtitles",
		activeCues: [cue],
	});
	const tracks = Object.assign(new EventTarget(), { 0: track, length: 1 });
	Object.defineProperty(video, "textTracks", { value: tracks });
	return { video, tracks, track, cue };
}

describe("synchronized WebVTT", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("uses the native cue clock, clears stale seeks and yields to PiP or native fullscreen", () => {
		vi.stubGlobal("CSS", { supports: () => true });
		const { video, track, cue, tracks } = createVideo();
		const scope = effectScope();
		const text = scope.run(() => useVideoCaptions(shallowRef(video), () => false))!;
		expect(text.value).toBe("Hello");
		video.dispatchEvent(new Event("seeking"));
		expect(text.value).toBe("");
		cue.getCueAsHTML = () => document.createTextNode("下一句");
		video.dispatchEvent(new Event("seeked"));
		expect(text.value).toBe("下一句");
		for (const [enter, leave] of [
			["enterpictureinpicture", "leavepictureinpicture"],
			["webkitbeginfullscreen", "webkitendfullscreen"],
		]) {
			video.dispatchEvent(new Event(enter));
			track.dispatchEvent(new Event("cuechange"));
			expect(text.value).toBe("");
			expect(track.mode).toBe("showing");
			video.dispatchEvent(new Event(leave));
			expect(text.value).toBe("下一句");
		}
		track.mode = "disabled";
		tracks.dispatchEvent(new Event("change"));
		expect(text.value).toBe("");
		scope.stop();
	});

	it("detaches old elements and removed tracks, including on unmount", async () => {
		const old = createVideo();
		const next = createVideo();
		const current = shallowRef(old.video);
		const scope = effectScope();
		const text = scope.run(() => useVideoCaptions(current, () => true))!;
		next.tracks.length = 0;
		current.value = next.video;
		await nextTick();
		old.track.dispatchEvent(new Event("cuechange"));
		expect(text.value).toBe("");
		next.tracks.length = 1;
		next.tracks.dispatchEvent(new Event("addtrack"));
		expect(text.value).toBe("Hello");
		next.tracks.length = 0;
		next.tracks.dispatchEvent(new Event("removetrack"));
		expect(text.value).toBe("");
		scope.stop();
		next.tracks.length = 1;
		next.tracks.dispatchEvent(new Event("addtrack"));
		expect(text.value).toBe("");
	});

	it("preserves positioned native cues and keeps text readable over a GPU canvas", async () => {
		vi.stubGlobal("CSS", { supports: () => true });
		const { video, track, cue } = createVideo();
		cue.line = "1";
		const enhanced = ref(false);
		const scope = effectScope();
		const text = scope.run(() => useVideoCaptions(shallowRef(video), () => enhanced.value))!;
		expect(text.value).toBe("");
		enhanced.value = true;
		await nextTick();
		expect(text.value).toBe("Hello");
		track.activeCues = [];
		track.dispatchEvent(new Event("cuechange"));
		expect(text.value).toBe("");
		scope.stop();
	});
});
