import { PlayerStatus } from "ott-common/models/types";
import { useAppStore } from "@/store";

export interface PlayerStateWriter {
	setStatus(status: PlayerStatus): void;
	clearErrorStatus(): void;
	setBufferProgress(percent: number): void;
	setBufferSpans(spans: TimeRanges): void;
	resetBuffer(): void;
	setDuration(duration: number): void;
}

/**
 * Single write gateway for local player playback status, duration, and buffer metrics in the
 * app store. Keeps `OmniPlayer` and `useRoomPlaybackController` aligned on how buffering and
 * errors are reported to the room without scattering raw `PLAYBACK_*` store commits.
 */
export function createPlayerStateWriter(): PlayerStateWriter {
	const appStore = useAppStore();
	return {
		setStatus(status: PlayerStatus) {
			appStore.setPlaybackStatus(status);
		},
		clearErrorStatus() {
			if (appStore.playerStatus === PlayerStatus.error) {
				appStore.setPlaybackStatus(PlayerStatus.none);
			}
		},
		setBufferProgress(percent: number) {
			appStore.setPlaybackBuffer(percent);
		},
		setBufferSpans(spans: TimeRanges) {
			appStore.setPlaybackBufferSpans(spans);
		},
		resetBuffer() {
			appStore.resetPlaybackBuffer();
		},
		setDuration(duration: number) {
			appStore.setPlaybackDuration(duration);
		},
	};
}
