export interface VideoTrack {
	label?: number;
	width: number;
	height: number;
}

export interface CaptionTrack {
	format?: "vtt" | "ass";
	kind?: "subtitles" | "captions";
	label?: string;
	srclang?: string; // If kind is "subtitles", srclang must be defined
	default?: boolean;
}

/** Both caption menus must tolerate incomplete or non-BCP-47 manifest metadata. */
export function captionLabel(track: CaptionTrack | undefined, fallback: string): string {
	if (track?.label?.trim()) {
		return track.label;
	}
	if (track?.srclang) {
		try {
			return (
				new Intl.DisplayNames([track.srclang], {
					type: "language",
					fallback: "none",
				}).of(track.srclang) ?? track.srclang
			);
		} catch {
			return track.srclang;
		}
	}
	return track?.format === "vtt" ? "WebVTT" : track?.format === "ass" ? "ASS / SSA" : fallback;
}
