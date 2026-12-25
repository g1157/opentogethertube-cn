<template>
	<div
		class="voice-bar"
		:class="{ 'voice-bar-collapsed': voiceBarCollapsed, 'voice-bar-idle': idle }"
		data-cy="voice-bar"
	>
		<UiButton
			:color="voiceSpeaking ? 'primary' : undefined"
			:variant="voiceJoined && !voiceMuted ? 'flat' : 'plain'"
			size="small"
			density="comfortable"
			:aria-label="voiceToggleLabel"
			:aria-pressed="voiceJoined ? voiceMuted : undefined"
			:disabled="!voiceJoined && (!voiceSupported || voiceFull)"
			:data-cy="voiceJoined ? 'voice-mute' : 'voice-join'"
			@click="voiceJoined ? emit('toggle-mute') : emit('join')"
		>
			<UiIcon :icon="voiceJoined && !voiceMuted ? mdiMicrophone : mdiMicrophoneOff" />
			<UiTooltip activator="parent" location="top">
				{{ voiceToggleLabel }}
			</UiTooltip>
		</UiButton>
		<template v-if="!voiceBarCollapsed">
			<UiButton
				v-if="voiceJoined"
				variant="plain"
				size="small"
				density="comfortable"
				:aria-label="$t('room.voice-leave')"
				data-cy="voice-leave"
				@click="emit('leave')"
			>
				<UiIcon :icon="mdiPhoneHangup" />
				<UiTooltip activator="parent" location="top">
					{{ $t("room.voice-leave") }}
				</UiTooltip>
			</UiButton>
			<span class="voice-count" v-if="voiceParticipants.length > 0" data-cy="voice-count">
				{{
					voiceMaxParticipants > 0
						? $t("room.voice-participants-cap", {
								count: voiceParticipants.length,
								max: voiceMaxParticipants,
							})
						: $t("room.voice-participants", {
								count: voiceParticipants.length,
							})
				}}
			</span>
			<span class="voice-full" v-if="voiceFull && !voiceJoined" data-cy="voice-full">
				{{ $t("room.voice-full-hint", { max: voiceMaxParticipants }) }}
			</span>
			<span
				v-if="voiceStatus"
				class="voice-status"
				:class="`voice-status-${voiceStatus.tone}`"
				:title="voiceStatusDetail"
				data-cy="voice-status"
			>
				{{ voiceStatus.text }}
			</span>
			<span class="voice-error" v-if="!voiceSupported" data-cy="voice-unsupported">
				{{ $t("room.voice-error-unsupported") }}
			</span>
			<span class="voice-error" v-else-if="voiceError" data-cy="voice-error">
				{{ voiceErrorText }}
			</span>
		</template>
		<!-- The expand/collapse handle only makes sense once voice is joined: before that
							     the pill is just the microphone button. -->
		<UiButton
			v-if="voiceJoined"
			variant="plain"
			size="small"
			density="comfortable"
			:aria-label="$t(voiceBarCollapsed ? 'room.voice-expand' : 'room.voice-collapse')"
			:data-cy="voiceBarCollapsed ? 'voice-expand' : 'voice-collapse'"
			@click="emit('toggle-bar')"
		>
			<UiIcon :icon="voiceBarCollapsed ? mdiChevronRight : mdiChevronLeft" />
			<UiTooltip activator="parent" location="top">
				{{ $t(voiceBarCollapsed ? "room.voice-expand" : "room.voice-collapse") }}
			</UiTooltip>
		</UiButton>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiChevronLeft,
	mdiChevronRight,
	mdiMicrophone,
	mdiMicrophoneOff,
	mdiPhoneHangup,
} from "@mdi/js";

export interface VoiceStatusDisplay {
	text: string;
	tone: string;
}

withDefaults(
	defineProps<{
		voiceBarCollapsed: boolean;
		voiceSpeaking: boolean;
		voiceJoined: boolean;
		voiceMuted: boolean;
		voiceToggleLabel: string;
		voiceParticipants: string[];
		voiceMaxParticipants: number;
		voiceFull: boolean;
		voiceSupported: boolean;
		voiceStatus: VoiceStatusDisplay | null;
		voiceStatusDetail: string;
		voiceError: unknown;
		voiceErrorText: string;
		idle?: boolean;
	}>(),
	{
		idle: false,
	},
);

const emit = defineEmits<{
	"join": [];
	"leave": [];
	"toggle-mute": [];
	"toggle-bar": [];
}>();
</script>

<style lang="scss" scoped>
.voice-bar {
	position: absolute;
	left: 12px;
	bottom: calc(var(--player-controls-height, 0px) + 12px);
	z-index: 4;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	max-width: calc(100% - 24px);
	padding: 4px;
	border-radius: 999px;
	background: rgba(0, 0, 0, 0.55);
	color: white;

	&.voice-bar-collapsed {
		flex-wrap: nowrap;
		gap: 4px;
		padding: 3px 5px 3px 3px;
	}

	&.voice-bar-idle {
		top: 10px;
		left: 10px;
		bottom: auto;
	}

	.voice-count,
	.voice-full,
	.voice-status,
	.voice-error {
		padding-right: 8px;
		font-size: 12px;
		white-space: nowrap;
	}

	.voice-full {
		color: #ffd54f;
	}

	.voice-status {
		font-weight: 500;
	}

	.voice-status-direct {
		color: #81c784;
	}

	.voice-status-relay {
		color: #ffd54f;
	}

	.voice-status-connected,
	.voice-status-connecting {
		color: #b0bec5;
	}

	.voice-status-failed {
		color: #ff8a80;
	}

	.voice-error {
		color: rgb(var(--v-theme-error));
		max-width: 240px;
		white-space: normal;
		line-height: 1.25;
	}

	@media (max-width: 800px) {
		left: 8px;
		bottom: calc(var(--player-controls-height, 0px) + 8px);
		gap: 4px;
		padding: 3px 5px 3px 3px;

		&.voice-bar-idle {
			top: 8px;
			left: 8px;
			bottom: auto;
		}

		.voice-count,
		.voice-full,
		.voice-status,
		.voice-error {
			padding-right: 4px;
			font-size: 11px;
		}
	}
}

@media (pointer: coarse) {
	.voice-bar :deep(.ott-btn) {
		min-width: 40px;
		min-height: 40px;
	}
}
</style>
