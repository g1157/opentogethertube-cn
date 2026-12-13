import { computed, effectScope, inject, type Ref, ref, shallowRef, watch } from "vue";
import type { CaptionTrack, VideoTrack } from "@/models/media-tracks";
import type { AudioEqPreset } from "@/stores/settings";
import { useStore } from "@/store";

const volume = ref(100);
const prevVolume = ref(100);
const isMuted = ref(false);
/**
 * Multiplier applied on top of the user's volume without touching it. Room voice uses this to
 * duck the video while someone is speaking, so the slider never fights the ducking.
 */
const duckFactor = ref(1);
/**
 * Second multiplier for the same reason: a preparation round has to stay inaudible until the
 * room actually starts. Room.vue derives it from the preparation engine instead of toggling
 * it by hand, so no early return or error path can leave the video silent.
 */
const preparationFactor = ref(1);

// The volume refs are module-level singletons; their persistence watchers must be
// singletons too, otherwise every useVolume() caller commits the same UPDATE once
// per tick of the slider. They also have to outlive whichever component bound them
// first: a watcher created inside a component's setup is stopped when that component
// unmounts, which silently stopped persisting the volume after leaving one room.
// A detached scope keeps them alive for the lifetime of the page.
let boundStore: ReturnType<typeof useStore> | null = null;
let volumeWatchersScope = effectScope(true);
let syncingFromStore = false;

function hydrateVolumeFromStore(store: ReturnType<typeof useStore>) {
	syncingFromStore = true;
	try {
		const savedVolume = store.state.settings.volume;
		const savedMuted = store.state.settings.muted;
		prevVolume.value = savedVolume > 0 ? savedVolume : prevVolume.value || 100;
		isMuted.value = savedMuted;
		volume.value = savedMuted ? 0 : savedVolume;
	} finally {
		syncingFromStore = false;
	}
}

function bindVolumeWatchers(store: ReturnType<typeof useStore> | undefined) {
	if (!store || boundStore === store) {
		return;
	}
	if (boundStore !== null) {
		volumeWatchersScope.stop();
		volumeWatchersScope = effectScope(true);
	}
	boundStore = store;
	// Hydrate once per store BEFORE registering watchers so remounting controls or opening
	// compact settings never writes savedVolume over a muted session and accidentally unmutes it.
	hydrateVolumeFromStore(store);
	volumeWatchersScope.run(() => {
		watch(volume, () => {
			if (syncingFromStore) {
				return;
			}
			// If user drags the volume slider while muted, automatically unmute
			if (isMuted.value && volume.value > 0) {
				isMuted.value = false;
			}
			// Save volume to settings only when not muted and volume is greater than 0
			// This prevents saving volume = 0 when the user is muted
			if (!isMuted.value && volume.value > 0) {
				prevVolume.value = volume.value;
				if (store.state.settings.volume !== volume.value) {
					store.commit("settings/UPDATE", { volume: volume.value });
				}
			}
		});
		watch(isMuted, () => {
			if (syncingFromStore) {
				return;
			}
			if (isMuted.value) {
				// When muting: save current volume if it's > 0, otherwise keep the previous saved volume
				// This prevents losing the previous non-zero volume if user had manually set volume to 0
				prevVolume.value = volume.value > 0 ? volume.value : prevVolume.value;
				volume.value = 0;
			} else {
				volume.value = prevVolume.value;
			}
			if (store.state.settings.muted !== isMuted.value) {
				store.commit("settings/UPDATE", { muted: isMuted.value });
			}
		});
		// Keep the singleton aligned when external paths (e.g. ClientSettingsDialog or swipe)
		// update settings directly in the store.
		watch(
			() => [store.state.settings.volume, store.state.settings.muted] as const,
			([nextVolume, nextMuted]) => {
				if (syncingFromStore) {
					return;
				}
				syncingFromStore = true;
				try {
					if (nextVolume > 0) {
						prevVolume.value = nextVolume;
					}
					if (isMuted.value !== nextMuted) {
						isMuted.value = nextMuted;
					}
					const effective = nextMuted ? 0 : nextVolume;
					if (volume.value !== effective) {
						volume.value = effective;
					}
				} finally {
					syncingFromStore = false;
				}
			},
		);
	});
}

export function useVolume() {
	const store = useStore();
	bindVolumeWatchers(store);

	return { volume, prevVolume, isMuted, duckFactor, preparationFactor };
}

export interface MediaPlayer {
	/** Explicit opt-in for arbitrary local rates, independent of the room speed menu. */
	readonly supportsRateBend?: boolean;
	/**
	 * Play the video.
	 *
	 * Some browsers emit promises for this, and some don't.
	 */
	play(userInitiated?: boolean): void | Promise<void>;
	/**
	 * Pause the video.
	 *
	 * Some browsers emit promises for this, and some don't.
	 */
	pause(): void | Promise<void>;
	setVolume(volume: number): void | Promise<void>;
	getPosition(): number | Promise<number>;
	setPosition(position: number): void | Promise<void>;
	/** Reload this client's media without sending a room playback or seek request. */
	retry?(): void | Promise<void>;
	isSeeking?(): boolean;
	isRecovering?(): boolean;
	/**
	 * The underlying video element, when the player owns one. The playback details
	 * panel reads live statistics from it; iframe players (YouTube, Vimeo) have none.
	 */
	getVideoElement?(): HTMLVideoElement | undefined;
	/** The source permits video texture uploads; reads reactive CORS fallback state. */
	isVideoEnhancementSupported?(): boolean;

	isCaptionsSupported(): boolean;
	isQualitySupported(): boolean;
	getAvailablePlaybackRates(): number[];
}

export interface MediaPlayerWithAudioBoost extends MediaPlayer {
	setAudioBoost(boost: number): void;
	/** This device's audio tone preset; local only and safe to change mid-playback. */
	setAudioEq(preset: AudioEqPreset): void;
}

export interface MediaPlayerWithCaptions extends MediaPlayer {
	isCaptionsEnabled(): boolean;
	setCaptionsEnabled(enabled: boolean): void;
	getCaptionsTracks(): CaptionTrack[];
	setCaptionsTrack(track: number): void;
}

export interface MediaPlayerWithPlaybackRate extends MediaPlayer {
	getPlaybackRate(): number;
	setPlaybackRate(rate: number): void | Promise<void>;
	/**
	 * Toggles the element's pitch-preserving time-stretch. The sync engine's fine corrections
	 * use it to play resampled, where Chromium's time-stretch warbles worst. Returns false when
	 * the element has no `preservesPitch`, which turns that correction off.
	 */
	setPreservesPitch?(preserve: boolean): boolean;
}

export interface MediaPlayerWithQuality extends MediaPlayer {
	getVideoTracks(): VideoTrack[];
	setVideoTrack(idx: number): void;
	isAutoQualitySupported(): boolean;
	getCurrentActiveQuality(): number | null;
}

export class MediaPlayerV2 {
	player: Ref<MediaPlayer | null> = shallowRef(null);
	apiReady = ref(false);
	playing = ref(false);
	isCaptionsSupported = ref(false);

	setPlayer(player: MediaPlayer | null) {
		this.apiReady.value = false;
		this.player.value = player;
	}

	checkForPlayer(p: MediaPlayer | null): p is MediaPlayer {
		if (!p) {
			return false;
		}
		return this.apiReady.value ?? false;
	}

	isPlayerPresent(): boolean {
		return !!this.player.value;
	}

	supportsRateBend(): boolean {
		return this.player.value?.supportsRateBend === true;
	}

	isSeeking(): boolean {
		return this.player.value?.isSeeking?.() ?? false;
	}

	isRecovering(): boolean {
		return this.player.value?.isRecovering?.() ?? false;
	}

	markApiReady() {
		if (!this.player.value) {
			// FIXME: im not sure if this branch gets taken anymore
			new Promise(resolve => {
				const stop = watch(this.player, newPlayer => {
					if (newPlayer) {
						stop();
						resolve(true);
					}
				});
			}).then(() => {
				this.apiReady.value = true;
			});
		} else {
			this.apiReady.value = true;
		}
	}

	async play(userInitiated?: boolean): Promise<void> {
		if (!this.checkForPlayer(this.player.value)) {
			return Promise.reject("Player not available yet");
		}
		return this.player.value.play(userInitiated);
	}
	async pause(): Promise<void> {
		if (!this.checkForPlayer(this.player.value)) {
			return Promise.reject("Player not available yet");
		}
		return this.player.value.pause();
	}
	getPosition(): number | Promise<number> {
		// vimeo video player returns a promise, so we need to handle that
		if (!this.checkForPlayer(this.player.value)) {
			return 0;
		}
		return this.player.value.getPosition();
	}
	setPosition(position: number): void | Promise<void> {
		if (!this.checkForPlayer(this.player.value)) {
			return;
		}
		return this.player.value.setPosition(position);
	}
}

const PLAYER_KEY = Symbol("player");
const player = new MediaPlayerV2();

export function useMediaPlayer() {
	return inject(PLAYER_KEY, player);
}

const isCaptionsSupported: Ref<boolean> = ref(false);
const isCaptionsEnabled: Ref<boolean> = ref(false);
const captionsTracks: Ref<CaptionTrack[]> = ref([]);
const currentTrack: Ref<number | null> = ref(null);

export function useCaptions() {
	return {
		isCaptionsSupported,
		isCaptionsEnabled,
		captionsTracks,
		currentTrack,
	};
}

const isQualitySupported: Ref<boolean> = ref(false);
const videoTracks: Ref<VideoTrack[]> = ref([]);
const currentVideoTrack: Ref<number> = ref(-1);
const isAutoQualitySupported: Ref<boolean> = ref(false);
const currentActiveQuality: Ref<number | null> = ref(null);

export function useQualities() {
	return {
		isQualitySupported,
		videoTracks,
		currentVideoTrack,
		isAutoQualitySupported,
		currentActiveQuality,
	};
}

const playbackRate: Ref<number> = ref(1);
const availablePlaybackRates: Ref<number[]> = ref([1]);
const isPlaybackRateSupported = computed(() => {
	return availablePlaybackRates.value.length > 1;
});

export function usePlaybackRate() {
	return {
		isPlaybackRateSupported,
		playbackRate,
		availablePlaybackRates,
	};
}

export interface MediaPlayerError {
	type: "unknown" | "network" | "decode" | "unsupported";
	message?: string;
	retryable?: boolean;
	/**
	 * Set when the player confirmed that this device cannot reach the source at all. Media error
	 * code 4 covers both unreachable hosts and unplayable formats, so the UI needs the distinction.
	 */
	sourceUnreachable?: boolean;
}
