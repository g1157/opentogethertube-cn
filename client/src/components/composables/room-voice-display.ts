import { computed, ref, watch } from "vue";
import type { ComposerTranslation } from "vue-i18n";
import { useVoice } from "@/util/voice";

export type VoiceStatusDisplay = {
	text: string;
	tone: "direct" | "relay" | "connected" | "connecting" | "failed";
};

/**
 * Presentation state for the room's compact voice status bar, extracted from `Room.vue`.
 */
export function useRoomVoiceDisplay(t: ComposerTranslation) {
	const {
		available: voiceAvailable,
		supported: voiceSupported,
		joined: voiceJoined,
		muted: voiceMuted,
		speaking: voiceSpeaking,
		participants: voiceParticipants,
		maxParticipants: voiceMaxParticipants,
		relay: voiceRelay,
		error: voiceError,
		summary: voiceSummary,
		join: joinVoice,
		leave: leaveVoice,
		toggleMute: toggleVoiceMute,
	} = useVoice();

	const voiceToggleLabel = computed(() => {
		if (!voiceJoined.value) {
			return t("room.voice-join");
		}
		return voiceMuted.value ? t("room.voice-unmute") : t("room.voice-mute");
	});

	// Phones start collapsed: the expanded row was wide enough to crowd the player controls.
	const voiceBarCollapsed = ref(
		typeof window !== "undefined" && typeof window.matchMedia === "function"
			? window.matchMedia("(hover: none) and (pointer: coarse)").matches
			: false,
	);

	function toggleVoiceBar() {
		voiceBarCollapsed.value = !voiceBarCollapsed.value;
	}

	const voiceStatus = computed<VoiceStatusDisplay | null>(() => {
		if (!voiceJoined.value) {
			return null;
		}
		const summary = voiceSummary.value;
		if (summary.failed > 0) {
			return {
				text: voiceRelay.value
					? t("room.voice-status-failed", { count: summary.failed })
					: t("room.voice-status-failed-no-relay"),
				tone: "failed",
			};
		}
		if (summary.connecting > 0) {
			return {
				text: t("room.voice-status-connecting", { count: summary.connecting }),
				tone: "connecting",
			};
		}
		if (summary.relay > 0) {
			return {
				text:
					summary.direct > 0
						? t("room.voice-status-mixed", {
								direct: summary.direct,
								relay: summary.relay,
							})
						: t("room.voice-status-relay", { count: summary.relay }),
				tone: "relay",
			};
		}
		if (summary.direct > 0) {
			return {
				text: t("room.voice-status-direct", { count: summary.direct }),
				tone: "direct",
			};
		}
		if (summary.connected > 0) {
			return {
				text: t("room.voice-status-connected", { count: summary.connected }),
				tone: "connected",
			};
		}
		return null;
	});

	const voiceStatusDetail = computed(() => {
		if (!voiceJoined.value) {
			return "";
		}
		const summary = voiceSummary.value;
		const parts: string[] = [];
		if (summary.direct > 0) {
			parts.push(t("room.voice-status-direct", { count: summary.direct }));
		}
		if (summary.relay > 0) {
			parts.push(t("room.voice-status-relay", { count: summary.relay }));
		}
		if (summary.connected > 0) {
			parts.push(t("room.voice-status-connected", { count: summary.connected }));
		}
		if (summary.connecting > 0) {
			parts.push(t("room.voice-status-connecting", { count: summary.connecting }));
		}
		if (summary.failed > 0) {
			parts.push(t("room.voice-status-failed", { count: summary.failed }));
		}
		return parts.join(" · ");
	});

	const voiceErrorText = computed(() =>
		voiceError.value ? t(`room.voice-error-${voiceError.value}`) : "",
	);

	const voiceFull = computed(
		() =>
			voiceMaxParticipants.value > 0 &&
			voiceParticipants.value.length >= voiceMaxParticipants.value,
	);

	watch(voiceError, value => {
		// A denied join or a microphone problem needs to be readable, not hidden behind the pill.
		if (value) {
			voiceBarCollapsed.value = false;
		}
	});

	return {
		voiceAvailable,
		voiceSupported,
		voiceJoined,
		voiceMuted,
		voiceToggleLabel,
		voiceSpeaking,
		voiceParticipants,
		voiceMaxParticipants,
		voiceFull,
		voiceRelay,
		voiceError,
		voiceStatus,
		voiceStatusDetail,
		voiceErrorText,
		voiceBarCollapsed,
		joinVoice,
		leaveVoice,
		toggleVoiceMute,
		toggleVoiceBar,
	};
}
