import { ref, watch, type Ref } from "vue";

/** The browser owns the cue clock. The same text plane sits above native and enhanced video. */
export function useVideoCaptions(
	video: Ref<HTMLVideoElement | undefined>,
	enhanced: () => boolean,
) {
	const text = ref("");
	watch(
		[video, enhanced],
		([element, overCanvas], _, cleanup) => {
			text.value = "";
			const list = element?.textTracks;
			if (!element || !list?.addEventListener) {
				return;
			}
			const observed = new Set<TextTrack>();
			const nativeOnly = !globalThis.CSS?.supports?.("selector(video::cue)");
			let nativeSurface =
				document.pictureInPictureElement === element ||
				!!(element as HTMLVideoElement & { webkitDisplayingFullscreen?: boolean })
					.webkitDisplayingFullscreen;

			function update() {
				const lines: string[] = [];
				if (element?.seeking || nativeSurface || (nativeOnly && !overCanvas)) {
					text.value = "";
					return;
				}
				for (const track of observed) {
					if (track.mode !== "showing" || !track.activeCues) {
						continue;
					}
					for (const item of Array.from(track.activeCues)) {
						const cue = item as VTTCue;
						// Respect authored positioning and vertical writing in the native renderer.
						if (
							!overCanvas &&
							(cue.vertical ||
								cue.region ||
								(cue.line != null && cue.line !== "auto") ||
								(cue.position != null &&
									cue.position !== "auto" &&
									cue.position !== 50))
						) {
							text.value = "";
							return;
						}
						if (cue.text) {
							const value = cue.getCueAsHTML?.().textContent ?? cue.text;
							if (value) {
								lines.push(value);
							}
						}
					}
				}
				text.value = lines.join("\n");
			}

			const bind = () => {
				const current = new Set(
					Array.from(list).filter(
						track => track.kind === "subtitles" || track.kind === "captions",
					),
				);
				for (const track of observed) {
					if (!current.has(track)) {
						track.removeEventListener("cuechange", update);
						observed.delete(track);
					}
				}
				for (const track of current) {
					if (!observed.has(track)) {
						track.addEventListener("cuechange", update);
						observed.add(track);
					}
				}
				update();
			};
			const enter = () => {
				nativeSurface = true;
				update();
			};
			const leave = () => {
				nativeSurface = false;
				update();
			};
			const clear = () => {
				text.value = "";
			};
			const events: Record<string, () => void> = {
				seeked: update,
				seeking: clear,
				emptied: clear,
				enterpictureinpicture: enter,
				leavepictureinpicture: leave,
				webkitbeginfullscreen: enter,
				webkitendfullscreen: leave,
			};
			for (const [event, listener] of Object.entries(events)) {
				element.addEventListener(event, listener);
			}
			list.addEventListener("addtrack", bind);
			list.addEventListener("removetrack", bind);
			list.addEventListener("change", update);
			bind();
			cleanup(() => {
				for (const [event, listener] of Object.entries(events)) {
					element.removeEventListener(event, listener);
				}
				list.removeEventListener("addtrack", bind);
				list.removeEventListener("removetrack", bind);
				list.removeEventListener("change", update);
				for (const track of observed) {
					track.removeEventListener("cuechange", update);
				}
			});
		},
		{ immediate: true },
	);
	return text;
}
