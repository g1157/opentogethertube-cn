<template>
	<v-dialog v-model="show" width="600" scrollable :aria-label="$t('client-settings.title')">
		<template v-slot:activator="{ props }">
			<v-btn v-bind="props" style="margin: 0 20px">
				{{ $t("client-settings.activator") }}
			</v-btn>
		</template>
		<v-card>
			<v-card-title>
				{{ $t("client-settings.title") }}
			</v-card-title>
			<v-card-text>
				{{ $t("client-settings.description") }}
			</v-card-text>

			<v-divider />

			<v-card-text>
				<v-select
					:label="$t('client-settings.room-layout')"
					:items="layouts"
					item-title="title"
					item-value="value"
					v-model="settings.roomLayout"
				/>
				<v-select
					:label="$t('client-settings.theme')"
					:items="themes"
					item-title="title"
					item-value="value"
					v-model="settings.theme"
				>
					<template #item="{ item, props }">
						<v-theme-provider :theme="item.value" with-background>
							<v-list-item v-bind="props" />
						</v-theme-provider>
					</template>
				</v-select>
				<v-select
					v-model="settings.chatOverlaySeconds"
					:label="$t('client-settings.chat-overlay-duration')"
					:hint="$t('client-settings.chat-overlay-hint')"
					:items="chatOverlayOptions"
					persistent-hint
					data-cy="chat-overlay-duration"
				/>
				<v-select
					v-model="settings.controlsHideSeconds"
					:label="$t('client-settings.controls-hide-delay')"
					:hint="$t('client-settings.controls-hide-hint')"
					:items="controlsHideOptions"
					persistent-hint
					data-cy="controls-hide-delay"
				/>
				<v-select
					v-model="settings.presenceNoticeSeconds"
					:label="$t('client-settings.presence-notice-duration')"
					:hint="$t('client-settings.room-notice-hint')"
					:items="roomNoticeOptions"
					persistent-hint
					data-cy="presence-notice-duration"
				/>
				<v-select
					v-model="settings.seekNoticeSeconds"
					:label="$t('client-settings.seek-notice-duration')"
					:hint="$t('client-settings.room-notice-hint')"
					:items="roomNoticeOptions"
					persistent-hint
					data-cy="seek-notice-duration"
				/>
				<v-select
					v-model="settings.hlsBufferSeconds"
					:label="$t('client-settings.hls-buffer-duration')"
					:hint="$t('client-settings.hls-buffer-hint')"
					:items="hlsBufferOptions"
					persistent-hint
					data-cy="hls-buffer-duration"
				/>
				<v-checkbox
					:label="$t('client-settings.sfx-enable')"
					:hint="$t('client-settings.sfx-hint')"
					v-model="settings.sfxEnabled"
					persistent-hint
					data-cy="chat-sound-enabled"
				/>
				<v-slider
					:label="$t('client-settings.audio-boost')"
					:aria-label="$t('client-settings.audio-boost')"
					:hint="audioBoostHint"
					:disabled="isAudioBoostUnsupported"
					persistent-hint
					v-model="settings.audioBoost"
					min="100"
					max="300"
					step="1"
				>
					<template #append>
						<span class="audio-boost-value">{{ settings.audioBoost }}%</span>
					</template>
				</v-slider>
				<v-slider
					:label="$t('client-settings.sfx-volume')"
					:aria-label="$t('client-settings.sfx-volume')"
					v-model="settings.sfxVolume"
					v-if="settings.sfxEnabled"
					min="0"
					max="1"
					step="0.01"
				/>

				<v-checkbox
					:label="$t('client-settings.room-settings')"
					v-model="showRoomSettings"
					:false-icon="mdiChevronUp"
					:true-icon="mdiChevronDown"
				/>

				<v-expand-transition>
					<div v-if="showRoomSettings">
						<AutoSkipSegmentSettings v-model="autoSkipCategories" />
					</div>
				</v-expand-transition>

				<v-checkbox
					:label="$t('client-settings.enable-adapter-selector')"
					v-model="settings.enableAdapterSelector"
				/>
				<v-select
					v-model="settings.seriesProbeLimit"
					:label="$t('client-settings.series-probe-limit')"
					:hint="$t('client-settings.series-probe-limit-hint')"
					:items="seriesProbeLimitOptions"
					persistent-hint
					data-cy="series-probe-limit"
				/>
			</v-card-text>

			<v-divider />

			<v-card-actions>
				<v-spacer />
				<v-btn color="primary" @click="applySettings">
					{{ $t("common.save") }}
				</v-btn>
				<v-btn @click="cancelSettings">
					{{ $t("common.cancel") }}
				</v-btn>
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { mdiChevronDown, mdiChevronUp } from "@mdi/js";
import cloneDeep from "lodash/cloneDeep";
import omit from "lodash/omit";
import { ALL_SKIP_CATEGORIES } from "ott-common";
import { computed, type Ref, ref, watch } from "vue";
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

/**
 * Volume and locale are applied elsewhere, and the upscale pair belongs to the video
 * settings panel. They must not be part of what this dialog saves: the auto-degrade ladder
 * writes a session-only value into state, and committing that wholesale made
 * `rememberPersistedTransient` record the degraded tier as the visitor's own choice —
 * so one save while a device had stepped down turned "anime4k" into "sharpen" forever.
 */
type ExcludedFields = "volume" | "locale" | "upscaleMode" | "upscaleScale";
type ExposedSettings = Omit<SettingsState, ExcludedFields>;
const EXCLUDED: ExcludedFields[] = ["volume", "locale", "upscaleMode", "upscaleScale"];

const show = ref(false);
const store = useStore();
const controls = useMediaPlayer();
const { t } = useI18n();
const settings: Ref<ExposedSettings> = ref(loadSettings());
const sfx = useSfx();
const chatOverlayOptions = computed(() =>
	CHAT_OVERLAY_SECONDS_OPTIONS.map(seconds => ({
		// biome-ignore lint/nursery/noVueRefAsOperand: seconds is a numeric option, not a Vue ref.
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
		// biome-ignore lint/nursery/noVueRefAsOperand: seconds is a numeric option, not a Vue ref.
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

const showRoomSettings = ref(false);
const autoSkipCategories = ref(
	settings.value.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES,
);

watch(autoSkipCategories, categories => {
	settings.value.defaultRoomSettings = {
		...settings.value.defaultRoomSettings,
		autoSkipSegmentCategories: categories,
	};
});

let openedSnapshot: ExposedSettings = loadSettings();

function loadSettings(): ExposedSettings {
	const copy = cloneDeep(store.state.settings);
	const filtered = omit(copy, EXCLUDED);
	return filtered;
}

function applySettings() {
	// Commit only fields the user changed while this dialog was open so live toggles
	// made elsewhere (mute, danmaku, EQ, notes, upscale) are never clobbered.
	const changed: Partial<ExposedSettings> = {};
	for (const key of Object.keys(settings.value) as (keyof ExposedSettings)[]) {
		if (JSON.stringify(settings.value[key]) !== JSON.stringify(openedSnapshot[key])) {
			(changed as Record<string, unknown>)[key] = settings.value[key];
		}
	}
	if (Object.keys(changed).length > 0) {
		store.commit("settings/UPDATE", changed);
	}
	show.value = false;
}

function implementsAudioBoost(player: MediaPlayer | null): player is MediaPlayerWithAudioBoost {
	return !!player && "setAudioBoost" in player;
}

function cancelSettings() {
	show.value = false;
}

watch(show, isOpen => {
	if (isOpen) {
		const fresh = loadSettings();
		openedSnapshot = cloneDeep(fresh);
		settings.value = fresh;
		autoSkipCategories.value =
			fresh.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES;
	}
});

watch(
	() => [store.state.settings.sfxEnabled, store.state.settings.sfxVolume] as const,
	([enabled, volume]) => {
		sfx.enabled = enabled;
		sfx.volume.value = volume;
	},
	{ immediate: true },
);

const layouts = computed(() =>
	enumKeys(RoomLayoutMode).map(value => ({
		// biome-ignore lint/nursery/noVueRefAsOperand: value is an enum member, not a Vue ref.
		title: t(`client-settings.layouts.${value}`),
		value,
	})),
);
const themes = computed(() =>
	enumKeys(Theme).map(value => ({
		// biome-ignore lint/nursery/noVueRefAsOperand: value is an enum member, not a Vue ref.
		title: t(`client-settings.themes.${value}`),
		value,
	})),
);
const isAudioBoostUnsupported = computed(() => {
	if (!elementAudioRoutingSupported()) {
		return true;
	}
	if (!controls.checkForPlayer(controls.player.value)) {
		return false;
	}

	return !implementsAudioBoost(controls.player.value);
});
const audioBoostHint = computed(() => {
	if (!elementAudioRoutingSupported()) {
		return t("client-settings.audio-boost-browser-unsupported");
	}
	if (isAudioBoostUnsupported.value) {
		return t("client-settings.audio-boost-unsupported");
	}

	return t("client-settings.audio-boost-hint");
});
</script>

<style scoped>
.audio-boost-value {
	min-width: 3.5rem;
	text-align: right;
}
</style>
