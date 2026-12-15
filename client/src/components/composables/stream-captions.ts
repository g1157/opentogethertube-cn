import { computed, watch } from "vue";
import { getSubtitleFormatFromUrl } from "ott-common/subtitles.js";
import type { CaptionTrack } from "@/models/media-tracks";
import { useCaptions } from "./media-player";
import { useJassubSubtitles, type UseJassubSubtitlesOptions } from "./jassub-subtitles";

interface StreamCaptionOptions extends Omit<UseJassubSubtitlesOptions, "onFailed"> {
	url: () => string | undefined;
	embeddedTracks: () => CaptionTrack[];
	embeddedIndex: () => number;
	selectEmbedded: (index: number) => void;
}

/** Keep the external choice independent of the number of in-band tracks discovered so far. */
export function useStreamCaptions(options: StreamCaptionOptions) {
	const captions = useCaptions();
	const externalVttUrl = computed(() => {
		const url = options.url();
		return url && getSubtitleFormatFromUrl(url) !== "ass" ? url : undefined;
	});
	let ready = false;
	let choice: "auto" | "off" | "external" | number = "auto";
	let activeExternal = false;
	let failedUrl: string | undefined;
	const subtitles = useJassubSubtitles({
		...options,
		onFailed() {
			failedUrl = options.url();
			activeExternal = false;
			captions.isCaptionsEnabled.value = false;
		},
	});

	// OmniPlayer echoes changes to the shared refs back to the active player. Keep that
	// bridge closed while reset() clears the previous source and until sync publishes tracks.
	function isCaptionsSupported(): boolean {
		return ready && (!!options.url() || options.embeddedTracks().length > 0);
	}

	function getCaptionsTracks(): CaptionTrack[] {
		if (!ready) {
			return [];
		}
		const tracks = options.embeddedTracks();
		if (options.url()) {
			tracks.push({
				kind: "subtitles",
				default: tracks.length === 0,
				format: externalVttUrl.value ? "vtt" : "ass",
			});
		}
		return tracks;
	}

	function isCaptionsEnabled(): boolean {
		return activeExternal || options.embeddedIndex() >= 0;
	}

	function apply(index: number | null, external: boolean) {
		const embedded = external || index === null ? -1 : index;
		if (options.embeddedIndex() !== embedded) {
			options.selectEmbedded(embedded);
		}
		activeExternal = external;
		captions.currentTrack.value = index;
		captions.isCaptionsEnabled.value = index !== null;
		void subtitles.apply({
			assUrl: external && !externalVttUrl.value ? options.url() : null,
			vttTrackIndex: external && externalVttUrl.value ? 0 : null,
		});
	}

	function setCaptionsTrack(index: number) {
		const tracks = getCaptionsTracks();
		if (!ready || !tracks[index]) {
			return;
		}
		const external = !!options.url() && index === tracks.length - 1;
		if (external ? activeExternal : !activeExternal && options.embeddedIndex() === index) {
			return;
		}
		failedUrl = undefined;
		choice = external ? "external" : index;
		apply(index, external);
	}

	function setCaptionsEnabled(enabled: boolean) {
		if (!ready) {
			choice = enabled ? "auto" : "off";
			return;
		}
		if (enabled) {
			const fallback = options.url() ? getCaptionsTracks().length - 1 : 0;
			setCaptionsTrack(captions.currentTrack.value ?? fallback);
		} else {
			choice = "off";
			if (isCaptionsEnabled()) {
				apply(null, false);
			}
		}
	}

	function sync() {
		ready = true;
		const tracks = getCaptionsTracks();
		const url = options.url();
		const embeddedCount = tracks.length - (url ? 1 : 0);
		captions.captionsTracks.value = tracks;
		captions.isCaptionsSupported.value = tracks.length > 0;
		if (choice === "off" || (failedUrl && failedUrl === url)) {
			apply(null, false);
			return;
		}
		const index = typeof choice === "number" ? choice : options.embeddedIndex();
		if (choice !== "external" && index >= 0 && index < embeddedCount) {
			apply(index, false);
		} else if (url) {
			apply(embeddedCount, true);
		} else {
			apply(null, false);
		}
	}

	function reset() {
		ready = false;
		choice = "auto";
		activeExternal = false;
		failedUrl = undefined;
		captions.isCaptionsSupported.value = false;
		captions.isCaptionsEnabled.value = false;
		captions.currentTrack.value = null;
		captions.captionsTracks.value = [];
		subtitles.destroy();
	}

	watch(options.url, () => {
		failedUrl = undefined;
		if (ready) {
			sync();
		}
	});

	return {
		externalVttUrl,
		subtitles,
		reset,
		sync,
		getCaptionsTracks,
		isCaptionsSupported,
		isCaptionsEnabled,
		setCaptionsEnabled,
		setCaptionsTrack,
	};
}
