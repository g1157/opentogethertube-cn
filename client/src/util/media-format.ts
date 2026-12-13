import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import { getFriendlyResolutionLabel } from "@/util/misc";
import { qualityTierFromHeight } from "@/util/quality-display";

type Translate = (key: string, named?: Record<string, unknown>) => string;

/** Formats a subtitle track label with safe Intl.DisplayNames fallback for malformed tags. */
export function formatCaptionTrack(track: CaptionTrack | undefined, t: Translate): string {
	if (!track) {
		return t("player.settings.unknown");
	}
	let localizedLabel: string | undefined;
	if (track.srclang) {
		try {
			localizedLabel = new Intl.DisplayNames([track.srclang], {
				type: "language",
				fallback: "none",
			}).of(track.srclang);
		} catch {
			localizedLabel = undefined;
		}
	}
	return track.label ?? localizedLabel ?? track.srclang ?? t("player.settings.unknown");
}

const TRAILING_P = /p$/i;

/** Formats a video quality track without duplicating a trailing "p" suffix. */
export function formatQualityTrack(videoTrack: VideoTrack | undefined, t: Translate): string {
	if (!videoTrack) {
		return t("player.settings.auto");
	}
	const labelText = videoTrack.label != null ? String(videoTrack.label).trim() : "";
	const raw = labelText || String(getFriendlyResolutionLabel(videoTrack) ?? "").trim();
	const resolutionText = raw ? (TRAILING_P.test(raw) ? raw : `${raw}p`) : "";
	const tier = qualityTierFromHeight(videoTrack.height);
	if (!tier) {
		return resolutionText || t("player.settings.auto");
	}
	return resolutionText
		? `${t(`player.settings.quality-tiers.${tier}`)} · ${resolutionText}`
		: t(`player.settings.quality-tiers.${tier}`);
}

/** Formats the Auto quality option, guarding negative/out-of-bounds active indices (e.g. HLS/DASH -1). */
export function formatAutoQualityDisplay(
	videoTracks: VideoTrack[],
	currentVideoTrack: number | null,
	currentActiveQuality: number | null,
	t: Translate,
): string {
	if (
		currentVideoTrack === -1 &&
		currentActiveQuality !== null &&
		currentActiveQuality >= 0 &&
		currentActiveQuality < videoTracks.length
	) {
		const activeTrack = videoTracks[currentActiveQuality];
		if (activeTrack) {
			return t("player.settings.auto-with-value", {
				value: formatQualityTrack(activeTrack, t),
			});
		}
	}
	return t("player.settings.auto");
}
