import type { Store } from "vuex";
import { PlayerStatus } from "ott-common/models/types";
import type { FullOTTStoreState } from "@/store";

export interface PlayerStateWriter {
	setStatus(status: PlayerStatus): void;
	clearErrorStatus(): void;
	setBufferProgress(percent: number): void;
	setBufferSpans(spans: TimeRanges): void;
	resetBuffer(): void;
	setDuration(duration: number): void;
}

/**
 * Single write gateway for local player playback status, duration, and buffer metrics in Vuex.
 * Keeps `OmniPlayer` and `useRoomPlaybackController` aligned on how buffering and errors are
 * reported to the room without scattering raw `PLAYBACK_*` store commits.
 */
export function createPlayerStateWriter(store: Store<FullOTTStoreState>): PlayerStateWriter {
	return {
		setStatus(status: PlayerStatus) {
			store.commit("PLAYBACK_STATUS", status);
		},
		clearErrorStatus() {
			if (store.state.playerStatus === PlayerStatus.error) {
				store.commit("PLAYBACK_STATUS", PlayerStatus.none);
			}
		},
		setBufferProgress(percent: number) {
			store.commit("PLAYBACK_BUFFER", percent);
		},
		setBufferSpans(spans: TimeRanges) {
			store.commit("PLAYBACK_BUFFER_SPANS", spans);
		},
		resetBuffer() {
			store.commit("PLAYBACK_BUFFER_RESET");
		},
		setDuration(duration: number) {
			store.commit("PLAYBACK_DURATION", duration);
		},
	};
}
