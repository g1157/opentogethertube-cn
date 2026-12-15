import type { MediaLabel } from "ott-common/media-label";
import { useI18n } from "vue-i18n";

export { nowPlayingDetails } from "ott-common/media-label";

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
