import { onUnmounted, ref } from "vue";
import type { LevelSide } from "@/util/player-gestures";
import type { usePlayerBrightness } from "@/util/player-brightness";

/** How long a one-off interaction message (a denied action, a busy gesture) stays up. */
export const INTERACTION_NOTICE_MS = 2000;
/** How long the brightness/volume read-out stays up after the finger leaves. */
export const LEVEL_NOTICE_MS = 800;

type Translate = (key: string, named?: Record<string, unknown>) => string;

export interface RoomNoticesOptions {
	t: Translate;
	/** Simulated panel brightness, shared with the scrim and the swipe levels. */
	brightness: ReturnType<typeof usePlayerBrightness>;
	/** Current settings volume, as a percentage. */
	getVolume(): number;
	/** Commit the already clamped percentage back to settings. */
	setVolume(percent: number): void;
}

export interface LevelIndicator {
	kind: "brightness" | "volume";
	percent: number;
}

/**
 * The gesture read-outs: one-off interaction messages for actions the room or the browser
 * refused, and the fullscreen swipe levels (left dims the picture, right moves the volume,
 * the way phone players do it). Both are transient, so they live here with their timers.
 */
export function useRoomNotices(options: RoomNoticesOptions) {
	const interactionNotice = ref("");
	const levelNotice = ref("");
	const levelIndicator = ref<LevelIndicator | null>(null);
	let noticeTimer: ReturnType<typeof setTimeout> | null = null;
	let levelTimer: ReturnType<typeof setTimeout> | null = null;
	// Float accumulator keeps sub-1% deltas alive across slow high-refresh-rate touch drags.
	let volumeFloat: number | null = null;

	function showInteractionNotice(key: string) {
		interactionNotice.value = options.t(`player.interactions.${key}`);
		if (noticeTimer !== null) {
			clearTimeout(noticeTimer);
		}
		noticeTimer = setTimeout(() => {
			interactionNotice.value = "";
		}, INTERACTION_NOTICE_MS);
	}

	function showLevelSnapshot(kind: "brightness" | "volume", percent: number) {
		const rounded = Math.round(Math.min(100, Math.max(0, percent)));
		levelNotice.value = options.t(
			kind === "brightness"
				? "player.interactions.level-brightness"
				: "player.interactions.level-volume",
			{ value: rounded },
		);
		levelIndicator.value = { kind, percent: rounded };
		if (levelTimer !== null) {
			clearTimeout(levelTimer);
		}
		levelTimer = setTimeout(() => {
			levelTimer = null;
			levelNotice.value = "";
			levelIndicator.value = null;
		}, LEVEL_NOTICE_MS);
	}

	function onLevelStart() {
		if (levelTimer !== null) {
			clearTimeout(levelTimer);
			levelTimer = null;
		}
		volumeFloat = options.getVolume();
	}

	function onLevelMove(side: LevelSide, delta: number) {
		// A full-height drag moves the level through its whole range; the clamp discards
		// any overshoot instead of making the user undo it before the value comes back.
		if (side === "left") {
			options.brightness.setBrightness(options.brightness.brightness.value + delta);
			const pct = Math.round(options.brightness.brightness.value * 100);
			levelNotice.value = options.t("player.interactions.level-brightness", {
				value: pct,
			});
			levelIndicator.value = { kind: "brightness", percent: pct };
		} else {
			const base = volumeFloat ?? options.getVolume();
			const clamped = Math.min(100, Math.max(0, base + delta * 100));
			volumeFloat = clamped;
			const rounded = Math.round(clamped);
			if (rounded !== Math.round(options.getVolume())) {
				options.setVolume(rounded);
			}
			const reported = Math.round(options.getVolume());
			levelNotice.value = options.t("player.interactions.level-volume", {
				value: reported,
			});
			levelIndicator.value = { kind: "volume", percent: reported };
		}
	}

	function onLevelEnd() {
		volumeFloat = null;
		if (levelTimer !== null) {
			clearTimeout(levelTimer);
		}
		levelTimer = setTimeout(() => {
			levelTimer = null;
			levelNotice.value = "";
			levelIndicator.value = null;
		}, LEVEL_NOTICE_MS);
	}

	onUnmounted(() => {
		if (noticeTimer !== null) {
			clearTimeout(noticeTimer);
			noticeTimer = null;
		}
		if (levelTimer !== null) {
			clearTimeout(levelTimer);
			levelTimer = null;
		}
	});

	return {
		interactionNotice,
		levelNotice,
		levelIndicator,
		showInteractionNotice,
		showLevelSnapshot,
		onLevelStart,
		onLevelMove,
		onLevelEnd,
	};
}
