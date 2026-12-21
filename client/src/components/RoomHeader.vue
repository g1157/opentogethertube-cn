<template>
	<div class="room-header">
		<h1 class="room-title" :title="roomDisplayTitle">{{ roomDisplayTitle }}</h1>
		<div class="room-presence">
			<RoomPresencePill :sidebar-open="sidebarOpen" @open-members="$emit('open-members')" />
		</div>
		<div class="room-status" role="status">
			<v-icon :icon="mdiCircle" :color="connectionStatusColor" size="9" aria-hidden="true" />
			<span id="connectStatus">{{ connectionStatus }}</span>
		</div>
		<RoomVisibilityMenu @open-settings="$emit('open-visibility')" />
		<div class="room-tools">
			<v-btn
				v-if="mdAndUp && hasSource"
				variant="text"
				class="dimmer-toggle-btn"
				:icon="settingsStore.cinemaDimmer ? mdiLightbulbOnOutline : mdiLightbulbOffOutline"
				size="44"
				:aria-label="dimmerLabel"
				:title="dimmerLabel"
				:aria-pressed="settingsStore.cinemaDimmer"
				data-cy="cinema-dimmer-toggle"
				@click="toggleCinemaDimmer"
			/>
			<v-btn
				v-if="mdAndUp"
				variant="text"
				class="cmd-trigger-btn"
				:prepend-icon="mdiMagnify"
				:aria-label="$t('command-palette.open')"
				:title="$t('command-palette.open')"
				data-cy="command-palette-trigger"
				@click="$emit('open-command-palette')"
			>
				<span>{{ $t("command-palette.open") }}</span>
				<kbd class="cmd-trigger-kbd">{{ commandPaletteShortcut }}</kbd>
			</v-btn>
			<RoomFollowButton />
			<v-btn
				variant="tonal"
				class="header-invite-btn"
				:color="headerInviteCopied ? 'success' : 'primary'"
				:disabled="!roomLink"
				:prepend-icon="headerInviteCopied ? mdiCheck : mdiLinkVariant"
				:aria-label="$t('room.copy-invite')"
				:title="$t('room.copy-invite')"
				data-cy="room-header-invite"
				@click="$emit('copy-invite')"
			>
				{{ headerInviteCopied ? $t("room.invite-copied") : $t("room.copy-invite") }}
			</v-btn>
			<v-btn
				v-if="canShare"
				variant="text"
				:icon="mdiShareVariant"
				size="44"
				:aria-label="$t('share-invite.share')"
				:title="$t('share-invite.share')"
				data-cy="room-share"
				@click="$emit('share-room')"
			/>
			<v-defaults-provider :defaults="fullscreenOverlayDefaults">
				<ClientSettingsDialog ref="clientSettingsDialog" />
			</v-defaults-provider>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiCheck,
	mdiCircle,
	mdiLightbulbOffOutline,
	mdiLightbulbOnOutline,
	mdiLinkVariant,
	mdiMagnify,
	mdiShareVariant,
} from "@mdi/js";
import { useRoomStore, useSettingsStore } from "@/store";
import ClientSettingsDialog from "@/components/ClientSettingsDialog.vue";
import RoomPresencePill from "@/components/RoomPresencePill.vue";
import RoomVisibilityMenu from "@/components/RoomVisibilityMenu.vue";
import RoomFollowButton from "@/components/RoomFollowButton.vue";

defineProps<{
	roomDisplayTitle: string;
	connectionStatus: string;
	connectionStatusColor: string;
	mdAndUp: boolean;
	commandPaletteShortcut: string;
	headerInviteCopied: boolean;
	roomLink: string;
	canShare: boolean;
	fullscreenOverlayDefaults: Record<string, unknown>;
	sidebarOpen?: boolean;
}>();

defineEmits<{
	"open-visibility": [];
	"open-command-palette": [];
	"open-members": [];
	"copy-invite": [];
	"share-room": [];
}>();

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const { t } = useI18n();
const hasSource = computed(() => Boolean(roomStore.currentSource?.id));
const dimmerLabel = computed(() =>
	t(settingsStore.cinemaDimmer ? "room.cinema-dimmer.disable" : "room.cinema-dimmer.enable"),
);

function toggleCinemaDimmer() {
	settingsStore.update({ cinemaDimmer: !settingsStore.cinemaDimmer });
}

const clientSettingsDialog = ref<InstanceType<typeof ClientSettingsDialog> | null>(null);

function openPreferences() {
	clientSettingsDialog.value?.open?.();
}

defineExpose({
	openPreferences,
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: shared room layout selectors -->
<style lang="scss">
.cmd-trigger-btn {
	border-color: var(--line-strong);
	color: var(--muted-foreground);
	font-size: 0.8rem;
}

.cmd-trigger-kbd {
	margin-left: 8px;
	padding: 1px 5px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.room-header {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto auto auto auto;
	grid-template-areas: "title presence status visibility tools";
	align-items: center;
	gap: 12px;
	margin: 0 0 12px;

	.v-btn {
		min-width: 44px;
		min-height: 44px;
		border-radius: var(--r-md);
		text-transform: none;
		letter-spacing: normal;
	}

	.room-visibility-badge {
		grid-area: visibility;
		justify-self: start;
		background: transparent;
	}
}

.room-tools {
	grid-area: tools;
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 4px;

	.v-btn {
		font-size: 0.875rem;
	}
}

.room-title {
	grid-area: title;
	min-width: 0;
	margin: 0;
	font-size: clamp(1.125rem, 1.55vw, 1.45rem);
	font-weight: 650;
	line-height: 1.35;
	letter-spacing: -0.015em;
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}

.room-presence {
	grid-area: presence;
	justify-self: end;
}

.room-status {
	grid-area: status;
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 6px;
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	white-space: nowrap;
}

@media (max-width: 719px) {
	.room-header {
		grid-template-areas:
			"title presence status"
			"visibility tools tools";
		grid-template-columns: minmax(0, 1fr) auto auto;
		gap: 6px;
	}
}

// Prioritize the name and keep every action reachable with a thumb.
@media (max-width: 479px), (min-width: 720px) and (max-width: 1120px) {
	.room-tools .prefs-trigger-btn,
	.room-tools .cmd-trigger-btn {
		width: 44px;
		padding: 0;

		.v-btn__prepend {
			margin: 0;
		}
		.v-btn__content {
			display: none;
		}
	}
}

@media (max-width: 409px) {
	.room-tools .header-invite-btn {
		width: 44px;
		padding: 0;

		.v-btn__prepend {
			margin: 0;
		}
		.v-btn__content {
			display: none;
		}
	}
}
</style>
