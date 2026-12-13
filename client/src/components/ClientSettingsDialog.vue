<template>
	<v-dialog
		v-model="show"
		max-width="760"
		scrollable
		content-class="preferences-dialog"
		:aria-label="$t('client-settings.title')"
	>
		<template #activator="{ props: activatorProps }">
			<v-btn
				v-bind="activatorProps"
				variant="tonal"
				size="small"
				class="prefs-trigger-btn"
				:prepend-icon="mdiTune"
				data-cy="open-preferences"
			>
				{{ $t("client-settings.activator") }}
			</v-btn>
		</template>
		<v-card class="prefs-card">
			<div class="prefs-header">
				<div class="prefs-header-copy">
					<h2 class="prefs-title">{{ $t("client-settings.title") }}</h2>
					<p class="prefs-subtitle">{{ $t("client-settings.description") }}</p>
				</div>
				<v-btn
					icon
					size="small"
					variant="text"
					:aria-label="$t('common.close')"
					@click="show = false"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</div>

			<v-divider />

			<div class="prefs-body">
				<nav class="prefs-nav" role="tablist" :aria-label="$t('client-settings.title')">
					<button
						v-for="section in sections"
						:key="section.id"
						type="button"
						role="tab"
						class="prefs-nav-item"
						:class="{ 'is-active': activeSection === section.id }"
						:aria-selected="activeSection === section.id"
						:data-cy="`prefs-tab-${section.id}`"
						@click="activeSection = section.id"
					>
						<v-icon :icon="section.icon" size="18" aria-hidden="true" />
						<span>{{ section.label }}</span>
					</button>
				</nav>

				<div class="prefs-panel">
					<template v-if="activeSection === 'appearance'">
						<v-select
							:label="$t('client-settings.room-layout')"
							:items="layouts"
							item-title="title"
							item-value="value"
							variant="outlined"
							density="comfortable"
							:model-value="store.state.settings.roomLayout"
							@update:model-value="updateSetting('roomLayout', $event)"
						/>
						<v-select
							:label="$t('client-settings.theme')"
							:items="themes"
							item-title="title"
							item-value="value"
							variant="outlined"
							density="comfortable"
							:model-value="store.state.settings.theme"
							@update:model-value="updateSetting('theme', $event)"
						>
							<template #item="{ item, props: itemProps }">
								<v-theme-provider :theme="item.value" with-background>
									<v-list-item v-bind="itemProps" />
								</v-theme-provider>
							</template>
						</v-select>
						<v-select
							:model-value="store.state.settings.chatOverlaySeconds"
							:label="$t('client-settings.chat-overlay-duration')"
							:hint="$t('client-settings.chat-overlay-hint')"
							:items="chatOverlayOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="chat-overlay-duration"
							@update:model-value="updateSetting('chatOverlaySeconds', $event)"
						/>
					</template>

					<template v-else-if="activeSection === 'playback'">
						<v-select
							:model-value="store.state.settings.controlsHideSeconds"
							:label="$t('client-settings.controls-hide-delay')"
							:hint="$t('client-settings.controls-hide-hint')"
							:items="controlsHideOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="controls-hide-delay"
							@update:model-value="updateSetting('controlsHideSeconds', $event)"
						/>
						<v-select
							:model-value="store.state.settings.hlsBufferSeconds"
							:label="$t('client-settings.hls-buffer-duration')"
							:hint="$t('client-settings.hls-buffer-hint')"
							:items="hlsBufferOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="hls-buffer-duration"
							@update:model-value="updateSetting('hlsBufferSeconds', $event)"
						/>
						<v-select
							:model-value="store.state.settings.seriesProbeLimit"
							:label="$t('client-settings.series-probe-limit')"
							:hint="$t('client-settings.series-probe-limit-hint')"
							:items="seriesProbeLimitOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="series-probe-limit"
							@update:model-value="updateSetting('seriesProbeLimit', $event)"
						/>
					</template>

					<template v-else-if="activeSection === 'audio'">
						<div class="prefs-slider-group">
							<v-slider
								:label="$t('client-settings.audio-boost')"
								:aria-label="$t('client-settings.audio-boost')"
								:hint="audioBoostHint"
								:disabled="isAudioBoostUnsupported"
								persistent-hint
								color="primary"
								:model-value="store.state.settings.audioBoost"
								min="100"
								max="300"
								step="1"
								@update:model-value="updateSetting('audioBoost', $event)"
							>
								<template #append>
									<span class="audio-boost-value"
										>{{ store.state.settings.audioBoost }}%</span
									>
								</template>
							</v-slider>
						</div>

						<v-switch
							:label="$t('client-settings.sfx-enable')"
							:hint="$t('client-settings.sfx-hint')"
							color="primary"
							density="comfortable"
							persistent-hint
							:model-value="store.state.settings.sfxEnabled"
							data-cy="chat-sound-enabled"
							@update:model-value="onToggleSfx(Boolean($event))"
						/>

						<div v-if="store.state.settings.sfxEnabled" class="prefs-slider-group">
							<v-slider
								:label="$t('client-settings.sfx-volume')"
								:aria-label="$t('client-settings.sfx-volume')"
								color="primary"
								:model-value="store.state.settings.sfxVolume"
								min="0"
								max="1"
								step="0.01"
								@update:model-value="onSfxVolumeChange($event)"
							/>
						</div>

						<v-select
							:model-value="store.state.settings.presenceNoticeSeconds"
							:label="$t('client-settings.presence-notice-duration')"
							:hint="$t('client-settings.room-notice-hint')"
							:items="roomNoticeOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="presence-notice-duration"
							@update:model-value="updateSetting('presenceNoticeSeconds', $event)"
						/>
						<v-select
							:model-value="store.state.settings.seekNoticeSeconds"
							:label="$t('client-settings.seek-notice-duration')"
							:hint="$t('client-settings.room-notice-hint')"
							:items="roomNoticeOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="seek-notice-duration"
							@update:model-value="updateSetting('seekNoticeSeconds', $event)"
						/>
					</template>

					<template v-else-if="activeSection === 'advanced'">
						<div class="prefs-subcard">
							<h3 class="prefs-subcard-title">
								{{ $t("client-settings.room-settings") }}
							</h3>
							<AutoSkipSegmentSettings v-model="autoSkipCategories" />
						</div>

						<v-switch
							:label="$t('client-settings.enable-adapter-selector')"
							color="primary"
							density="comfortable"
							hide-details
							:model-value="store.state.settings.enableAdapterSelector"
							@update:model-value="
								updateSetting('enableAdapterSelector', Boolean($event))
							"
						/>
					</template>
				</div>
			</div>

			<v-divider />

			<v-card-actions class="prefs-footer">
				<v-spacer />
				<v-btn variant="tonal" color="primary" @click="show = false">
					{{ $t("common.close") }}
				</v-btn>
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import {
	mdiClose,
	mdiCogOutline,
	mdiPaletteOutline,
	mdiPlayCircleOutline,
	mdiTune,
	mdiVolumeHigh,
} from "@mdi/js";
import { ALL_SKIP_CATEGORIES } from "ott-common";
import type { Category } from "sponsorblock-api";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { MediaPlayer, MediaPlayerWithAudioBoost } from "@/components/composables";
import { useMediaPlayer } from "@/components/composables";
import { useSfx } from "@/plugins/sfx";
import { useStore } from "@/store";
import {
	CHAT_OVERLAY_SECONDS_OPTIONS,
	CONTROLS_HIDE_SECONDS_OPTIONS,
	HLS_BUFFER_SECONDS_OPTIONS,
	ROOM_NOTICE_SECONDS_OPTIONS,
	SERIES_PROBE_LIMIT_OPTIONS,
	RoomLayoutMode,
	type SettingsState,
	Theme,
} from "@/stores/settings";
import { enumKeys } from "@/util/misc";
import { elementAudioRoutingSupported } from "@/util/audio-eq";
import AutoSkipSegmentSettings from "./AutoSkipSegmentSettings.vue";

type SectionId = "appearance" | "playback" | "audio" | "advanced";

const show = ref(false);
const activeSection = ref<SectionId>("appearance");
const store = useStore();
const controls = useMediaPlayer();
const { t } = useI18n();
const sfx = useSfx();

watch(
	() => [store.state.settings.sfxEnabled, store.state.settings.sfxVolume] as const,
	([enabled, volume]) => {
		sfx.enabled = enabled;
		sfx.volume.value = volume;
	},
	{ immediate: true },
);

// Opened from the command palette as well as the header activator.
defineExpose({ open: () => (show.value = true) });

const sections = computed(() => [
	{
		id: "appearance" as const,
		label: t("client-settings.sections.appearance"),
		icon: mdiPaletteOutline,
	},
	{
		id: "playback" as const,
		label: t("client-settings.sections.playback"),
		icon: mdiPlayCircleOutline,
	},
	{
		id: "audio" as const,
		label: t("client-settings.sections.audio"),
		icon: mdiVolumeHigh,
	},
	{
		id: "advanced" as const,
		label: t("client-settings.sections.advanced"),
		icon: mdiCogOutline,
	},
]);

function updateSetting<K extends keyof SettingsState>(key: K, value: SettingsState[K]) {
	store.commit("settings/UPDATE", { [key]: value });
}

function onToggleSfx(enabled: boolean) {
	updateSetting("sfxEnabled", enabled);
	if (enabled) {
		void sfx.play("pop", store.state.settings.sfxVolume);
	}
}

function onSfxVolumeChange(volume: number) {
	updateSetting("sfxVolume", volume);
	if (store.state.settings.sfxEnabled) {
		void sfx.play("pop", volume);
	}
}

const autoSkipCategories = computed<Category[]>({
	get: () =>
		store.state.settings.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES,
	set: categories => {
		store.commit("settings/UPDATE", {
			defaultRoomSettings: {
				...store.state.settings.defaultRoomSettings,
				autoSkipSegmentCategories: categories,
			},
		});
	},
});

const chatOverlayOptions = computed(() =>
	CHAT_OVERLAY_SECONDS_OPTIONS.map(seconds => ({
		title: seconds > 0 ? t("player.interactions.seconds", { count: seconds }) : t("common.off"),
		value: seconds,
	})),
);
const controlsHideOptions = computed(() =>
	CONTROLS_HIDE_SECONDS_OPTIONS.map(value => ({
		title: t("player.interactions.seconds", { count: value }),
		value,
	})),
);
const roomNoticeOptions = computed(() =>
	ROOM_NOTICE_SECONDS_OPTIONS.map(seconds => ({
		title: seconds > 0 ? t("player.interactions.seconds", { count: seconds }) : t("common.off"),
		value: seconds,
	})),
);
const hlsBufferOptions = computed(() =>
	HLS_BUFFER_SECONDS_OPTIONS.map(value => ({
		title: t("player.interactions.seconds", { count: value }),
		value,
	})),
);
const seriesProbeLimitOptions = computed(() =>
	SERIES_PROBE_LIMIT_OPTIONS.map(value => ({
		title: t("client-settings.series-probe-limit-value", { count: value }),
		value,
	})),
);

function implementsAudioBoost(player: MediaPlayer | null): player is MediaPlayerWithAudioBoost {
	return !!player && "setAudioBoost" in player;
}

const layouts = computed(() =>
	enumKeys(RoomLayoutMode).map(key => ({
		title: t(`client-settings.layouts.${RoomLayoutMode[key]}`),
		value: RoomLayoutMode[key],
	})),
);

const themes = computed(() =>
	enumKeys(Theme).map(key => ({
		title: t(`client-settings.themes.${Theme[key]}`),
		value: Theme[key],
	})),
);

const audioRoutingBrowserSupported = elementAudioRoutingSupported();
const isAudioBoostUnsupported = computed(
	() =>
		!audioRoutingBrowserSupported ||
		!controls.checkForPlayer(controls.player.value) ||
		!implementsAudioBoost(controls.player.value),
);
const audioBoostHint = computed(() =>
	!audioRoutingBrowserSupported
		? t("client-settings.audio-boost-browser-unsupported")
		: isAudioBoostUnsupported.value
			? t("client-settings.audio-boost-unsupported")
			: t("client-settings.audio-boost-hint"),
);
</script>

<style lang="scss" scoped>
.prefs-trigger-btn {
	border-radius: 10px;
	text-transform: none;
	font-weight: 500;
}

.prefs-card {
	border: 1px solid var(--line-strong);
	border-radius: 14px;
	background: var(--card);
	overflow: hidden;
}

.prefs-header {
	display: flex;
	align-items: flex-start;
	justify-content: space-between;
	gap: 12px;
	padding: 16px 20px;
}

.prefs-title {
	margin: 0;
	font-size: 1.1rem;
	font-weight: 600;
	line-height: 1.3;
}

.prefs-subtitle {
	margin: 4px 0 0;
	color: var(--muted-foreground);
	font-size: 0.84rem;
}

.prefs-body {
	display: grid;
	grid-template-columns: 200px minmax(0, 1fr);
	min-height: 360px;
	max-height: min(68vh, 520px);
}

.prefs-nav {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 12px;
	border-right: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 60%, transparent);
}

.prefs-nav-item {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 9px 12px;
	border: 0;
	border-radius: 10px;
	background: transparent;
	color: var(--muted-foreground);
	font: inherit;
	font-size: 0.86rem;
	font-weight: 500;
	text-align: left;
	cursor: pointer;
	transition:
		background-color 0.15s ease,
		color 0.15s ease;

	&:hover {
		background: color-mix(in srgb, var(--foreground) 6%, transparent);
		color: var(--foreground);
	}

	&.is-active {
		background: color-mix(in srgb, var(--primary) 15%, transparent);
		color: var(--primary);
		font-weight: 600;
	}
}

.prefs-panel {
	display: flex;
	flex-direction: column;
	gap: 18px;
	padding: 18px 20px;
	overflow-y: auto;
}

.prefs-slider-group {
	padding: 6px 2px 0;
}

.audio-boost-value {
	min-width: 3.4em;
	text-align: right;
	font-variant-numeric: tabular-nums;
	font-size: 0.84rem;
	color: var(--muted-foreground);
}

.prefs-subcard {
	padding: 14px 16px;
	border: 1px solid var(--line);
	border-radius: 10px;
	background: var(--surface);
}

.prefs-subcard-title {
	margin: 0 0 10px;
	font-size: 0.9rem;
	font-weight: 600;
}

.prefs-footer {
	padding: 10px 16px;
}

@media (max-width: 640px) {
	.prefs-body {
		grid-template-columns: minmax(0, 1fr);
		max-height: 70vh;
	}

	.prefs-nav {
		flex-direction: row;
		overflow-x: auto;
		border-right: 0;
		border-bottom: 1px solid var(--line);
		padding: 8px 12px;
	}

	.prefs-nav-item {
		flex-shrink: 0;
		padding: 7px 10px;
		font-size: 0.82rem;
	}
}
</style>
