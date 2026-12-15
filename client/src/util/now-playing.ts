import { mediaLabel, nowPlayingDetails, type MediaLabel } from "ott-common/media-label";
import type { Video } from "ott-common/models/video";
import { useI18n } from "vue-i18n";

export { nowPlayingDetails };

const ADDRESS_IN_TITLE = /https?:|[?=]|&\w+=/i;

export function useMediaLabel() {
	const { t } = useI18n();
	return (media?: MediaLabel) => {
		if (!media?.episode) {
			return media?.title ?? "";
		}
		const episode = t(media.season ? "player.season-episode" : "player.episode", {
			episode: media.episode,
			season: media.season ?? "",
		});
		return [episode, media.title].filter(Boolean).join(" · ");
	};
}

export function videoHost(video: Video) {
	if (!["direct", "hls", "dash"].includes(video.service)) {
		return "";
	}
	try {
		return new URL(video.id).hostname;
	} catch {
		return "";
	}
}

/** Queue entries and add previews share the same safe, localized display text. */
export function useVideoTitle() {
	const { t } = useI18n();
	const formatLabel = useMediaLabel();
	return (video: Video) => {
		const label = mediaLabel(video);
		if (label?.episode) {
			return formatLabel(label);
		}
		const title = nowPlayingDetails(video).title;
		if (title && !ADDRESS_IN_TITLE.test(title) && title !== video.id) {
			return title;
		}
		return videoHost(video) || t("video-queue.untitled");
	};
}
