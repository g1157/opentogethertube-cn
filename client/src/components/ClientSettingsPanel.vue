<template>
	<div class="client-settings-panel">
		<div class="settings-shell">
			<nav class="settings-nav" role="tablist" :aria-label="$t('client-settings.title')">
				<button
					v-for="section in navSections"
					:key="section.id"
					type="button"
					role="tab"
					class="settings-nav-item"
					:class="{ 'is-active': activeSection === section.id }"
					:aria-selected="activeSection === section.id"
					:data-cy="`prefs-tab-${section.id}`"
					@click="activeSection = section.id"
				>
					<v-icon :icon="section.icon" size="17" aria-hidden="true" />
					<span>{{ section.label }}</span>
				</button>
			</nav>

			<div class="settings-main">
				<p class="settings-intro">{{ $t("client-settings.description") }}</p>

				<section
					v-show="activeSection === 'appearance'"
					class="settings-group"
					role="tabpanel"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("client-settings.sections.appearance") }}
						</h3>
					</header>
					<div class="settings-card">
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.room-layout") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									:aria-label="$t('client-settings.room-layout')"
									:items="layouts"
									item-title="title"
									item-value="value"
									v-model="settings.roomLayout"
									variant="outlined"
									density="compact"
									hide-details
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.theme") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									:aria-label="$t('client-settings.theme')"
									:items="themes"
									item-title="title"
									item-value="value"
									v-model="settings.theme"
									variant="outlined"
									density="compact"
									hide-details
								>
									<template #item="{ item, props }">
										<v-theme-provider :theme="item.value" with-background>
											<v-list-item v-bind="props" />
										</v-theme-provider>
									</template>
								</v-select>
							</div>
						</div>
					</div>
				</section>

				<section
					v-show="activeSection === 'overlays'"
					class="settings-group"
					role="tabpanel"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("client-settings.sections.overlays") }}
						</h3>
					</header>
					<div class="settings-card">
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.chat-overlay-duration") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.chat-overlay-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.chatOverlaySeconds"
									:aria-label="$t('client-settings.chat-overlay-duration')"
									:items="chatOverlayOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="chat-overlay-duration"
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.controls-hide-delay") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.controls-hide-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.controlsHideSeconds"
									:aria-label="$t('client-settings.controls-hide-delay')"
									:items="controlsHideOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="controls-hide-delay"
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.presence-notice-duration") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.room-notice-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.presenceNoticeSeconds"
									:aria-label="$t('client-settings.presence-notice-duration')"
									:items="roomNoticeOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="presence-notice-duration"
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.seek-notice-duration") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.room-notice-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.seekNoticeSeconds"
									:aria-label="$t('client-settings.seek-notice-duration')"
									:items="roomNoticeOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="seek-notice-duration"
								/>
							</div>
						</div>
					</div>
				</section>

				<section v-show="activeSection === 'audio'" class="settings-group" role="tabpanel">
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("client-settings.sections.audio-playback") }}
						</h3>
					</header>
					<div class="settings-card">
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.hls-buffer-duration") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.hls-buffer-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.hlsBufferSeconds"
									:aria-label="$t('client-settings.hls-buffer-duration')"
									:items="hlsBufferOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="hls-buffer-duration"
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.sfx-enable") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.sfx-hint") }}
								</div>
							</div>
							<div class="setting-row-control setting-row-control-switch">
								<v-switch
									v-model="settings.sfxEnabled"
									:aria-label="$t('client-settings.sfx-enable')"
									color="primary"
									inset
									density="compact"
									hide-details
									data-cy="chat-sound-enabled"
								/>
							</div>
						</div>
						<div v-if="settings.sfxEnabled" class="setting-row setting-row-stacked">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.sfx-volume") }}
								</div>
							</div>
							<v-slider
								:aria-label="$t('client-settings.sfx-volume')"
								v-model="settings.sfxVolume"
								min="0"
								max="1"
								step="0.01"
								color="primary"
								hide-details
							>
								<template #append>
									<span class="slider-readout"
										>{{ Math.round(settings.sfxVolume * 100) }}%</span
									>
								</template>
							</v-slider>
						</div>
						<div class="setting-row setting-row-stacked">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.audio-boost") }}
								</div>
								<div class="setting-row-hint">{{ audioBoostHint }}</div>
							</div>
							<v-slider
								:aria-label="$t('client-settings.audio-boost')"
								:disabled="isAudioBoostUnsupported"
								v-model="settings.audioBoost"
								min="100"
								max="300"
								step="1"
								color="primary"
								hide-details
							>
								<template #append>
									<span class="slider-readout">{{ settings.audioBoost }}%</span>
								</template>
							</v-slider>
						</div>
					</div>
				</section>

				<section
					v-show="activeSection === 'advanced'"
					class="settings-group"
					role="tabpanel"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("client-settings.sections.advanced") }}
						</h3>
					</header>
					<div class="settings-card">
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.enable-adapter-selector") }}
								</div>
							</div>
							<div class="setting-row-control setting-row-control-switch">
								<v-switch
									v-model="settings.enableAdapterSelector"
									:aria-label="$t('client-settings.enable-adapter-selector')"
									color="primary"
									inset
									density="compact"
									hide-details
								/>
							</div>
						</div>
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.series-probe-limit") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("client-settings.series-probe-limit-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.seriesProbeLimit"
									:aria-label="$t('client-settings.series-probe-limit')"
									:items="seriesProbeLimitOptions"
									variant="outlined"
									density="compact"
									hide-details
									data-cy="series-probe-limit"
								/>
							</div>
						</div>
						<div class="setting-row setting-row-stacked">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("client-settings.room-settings") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("room-settings.auto-skip-text") }}
								</div>
							</div>
							<AutoSkipSegmentSettings v-model="autoSkipCategories" />
						</div>
					</div>
				</section>

				<div class="submit" :class="{ 'is-dirty': hasChanges }">
					<span class="submit-status">
						{{
							hasChanges
								? $t("room-settings.unsaved-badge")
								: $t("room-settings.all-saved")
						}}
					</span>
					<div class="submit-actions">
						<v-btn v-if="hasChanges" size="small" variant="text" @click="resetDraft">
							{{ $t("common.discard") }}
						</v-btn>
						<v-btn
							size="small"
							variant="flat"
							color="primary"
							:disabled="!hasChanges"
							data-cy="client-settings-save"
							@click="applySettings"
						>
							{{ $t("common.save") }}
						</v-btn>
					</div>
				</div>
			</div>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { mdiBellOutline, mdiPaletteOutline, mdiTune, mdiVolumeHigh } from "@mdi/js";
import cloneDeep from "lodash/cloneDeep";
import omit from "lodash/omit";
import { ALL_SKIP_CATEGORIES } from "ott-common";
import { computed, type Ref, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { MediaPlayer, MediaPlayerWithAudioBoost } from "@/components/composables";
import { useMediaPlayer } from "@/components/composables";
import { ToastStyle } from "@/models/toast";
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
import { elementAudioRoutingSupported } from "@/util/audio-eq";
import { enumKeys } from "@/util/misc";
import toast from "@/util/toast";
import AutoSkipSegmentSettings from "./AutoSkipSegmentSettings.vue";

const emit = defineEmits<{
	(e: "saved"): void;
}>();

type ExcludedFields = "volume" | "locale" | "upscaleMode" | "upscaleScale";
type ExposedSettings = Omit<SettingsState, ExcludedFields>;
const EXCLUDED: ExcludedFields[] = ["volume", "locale", "upscaleMode", "upscaleScale"];

const store = useStore();
const controls = useMediaPlayer();
const { t } = useI18n();

type PrefsSection = "appearance" | "overlays" | "audio" | "advanced";
const activeSection = ref<PrefsSection>("appearance");

const navSections = computed(() => [
	{
		id: "appearance" as PrefsSection,
		icon: mdiPaletteOutline,
		label: t("client-settings.sections.appearance"),
	},
	{
		id: "overlays" as PrefsSection,
		icon: mdiBellOutline,
		label: t("client-settings.sections.overlays"),
	},
	{
		id: "audio" as PrefsSection,
		icon: mdiVolumeHigh,
		label: t("client-settings.sections.audio-playback"),
	},
	{
		id: "advanced" as PrefsSection,
		icon: mdiTune,
		label: t("client-settings.sections.advanced"),
	},
]);

function loadSettings(): ExposedSettings {
	return omit(cloneDeep(store.state.settings), EXCLUDED);
}

const settings: Ref<ExposedSettings> = ref(loadSettings());
const openedSnapshot: Ref<ExposedSettings> = ref(cloneDeep(settings.value));
const autoSkipCategories = ref(
	settings.value.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES,
);

watch(autoSkipCategories, categories => {
	settings.value.defaultRoomSettings = {
		...settings.value.defaultRoomSettings,
		autoSkipSegmentCategories: categories,
	};
});

const hasChanges = computed(() => {
	for (const key of Object.keys(settings.value) as (keyof ExposedSettings)[]) {
		if (JSON.stringify(settings.value[key]) !== JSON.stringify(openedSnapshot.value[key])) {
			return true;
		}
	}
	return false;
});

function reload() {
	const fresh = loadSettings();
	openedSnapshot.value = cloneDeep(fresh);
	settings.value = fresh;
	autoSkipCategories.value =
		fresh.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES;
}

function resetDraft() {
	settings.value = cloneDeep(openedSnapshot.value);
	autoSkipCategories.value =
		openedSnapshot.value.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES;
}

function applySettings() {
	const changed: Partial<ExposedSettings> = {};
	for (const key of Object.keys(settings.value) as (keyof ExposedSettings)[]) {
		if (JSON.stringify(settings.value[key]) !== JSON.stringify(openedSnapshot.value[key])) {
			(changed as Record<string, unknown>)[key] = settings.value[key];
		}
	}
	if (Object.keys(changed).length > 0) {
		store.commit("settings/UPDATE", changed);
		openedSnapshot.value = cloneDeep(settings.value);
		toast.add({
			style: ToastStyle.Success,
			content: t("room-settings.settings-applied"),
			duration: 3000,
		});
	}
	emit("saved");
}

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
const layouts = computed(() =>
	enumKeys(RoomLayoutMode).map(value => ({
		title: t(`client-settings.layouts.${value}`),
		value,
	})),
);
const themes = computed(() =>
	enumKeys(Theme).map(value => ({
		title: t(`client-settings.themes.${value}`),
		value,
	})),
);

function implementsAudioBoost(player: MediaPlayer | null): player is MediaPlayerWithAudioBoost {
	return !!player && "setAudioBoost" in player;
}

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

defineExpose({
	reload,
});
</script>

<style scoped>
.client-settings-panel {
	display: flex;
	flex-direction: column;
	min-height: 100%;
}

.settings-shell {
	display: grid;
	grid-template-columns: 184px minmax(0, 1fr);
	flex: 1;
	min-height: 460px;
}

.settings-nav {
	position: sticky;
	top: 0;
	align-self: start;
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 16px 12px;
	border-right: 1px solid var(--line);
}

.settings-nav-item {
	display: flex;
	align-items: center;
	gap: 9px;
	width: 100%;
	padding: 8px 10px;
	border: 1px solid transparent;
	border-radius: 8px;
	background: transparent;
	color: var(--muted-foreground);
	font-size: 0.84rem;
	font-weight: 500;
	text-align: left;
	cursor: pointer;
}

.settings-nav-item:hover {
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
	color: var(--foreground);
}

.settings-nav-item.is-active {
	border-color: color-mix(in srgb, var(--primary) 34%, transparent);
	background: color-mix(in srgb, var(--primary) 12%, transparent);
	color: var(--primary);
	font-weight: 600;
}

.settings-main {
	display: flex;
	flex-direction: column;
	min-width: 0;
	padding: 18px 20px 16px;
}

.settings-intro {
	margin: 0 0 16px;
	font-size: 0.82rem;
	line-height: 1.55;
	color: var(--muted-foreground);
}

.settings-group {
	margin-bottom: 22px;
	scroll-margin-top: 16px;
}

.settings-group-head {
	margin-bottom: 10px;
}

.settings-group-title {
	margin: 0;
	font-size: 0.92rem;
	font-weight: 700;
	color: var(--foreground);
}

.settings-card {
	border: 1px solid var(--line);
	border-radius: 12px;
	background: var(--card);
	overflow: hidden;
}

.setting-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
	padding: 13px 16px;
	border-top: 1px solid var(--line);
}

.settings-card > .setting-row:first-child {
	border-top: 0;
}

.setting-row-stacked {
	flex-direction: column;
	align-items: stretch;
	gap: 8px;
}

.setting-row-copy {
	min-width: 0;
	flex: 1;
}

.setting-row-title {
	font-size: 0.875rem;
	font-weight: 600;
	line-height: 1.35;
}

.setting-row-hint {
	margin-top: 2px;
	font-size: 0.76rem;
	line-height: 1.48;
	color: var(--muted-foreground);
}

.setting-row-control {
	width: 200px;
	flex-shrink: 0;
}

.setting-row-control-switch {
	width: auto;
	display: flex;
	justify-content: flex-end;
}

.slider-readout {
	min-width: 3.2rem;
	text-align: right;
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.8rem;
}

.submit {
	position: sticky;
	bottom: 12px;
	z-index: 3;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-top: auto;
	padding: 10px 14px;
	border: 1px solid var(--line);
	border-radius: 11px;
	background: var(--card);
	box-shadow: var(--shadow-panel);
}

.submit.is-dirty {
	border-color: color-mix(in srgb, var(--primary) 48%, var(--line-strong));
}

.submit-status {
	font-size: 0.8rem;
	color: var(--muted-foreground);
}

.submit.is-dirty .submit-status {
	color: var(--foreground);
	font-weight: 500;
}

.submit-actions {
	display: flex;
	align-items: center;
	gap: 8px;
}

@media (max-width: 720px) {
	.settings-shell {
		grid-template-columns: minmax(0, 1fr);
	}

	.settings-nav {
		position: static;
		flex-direction: row;
		overflow-x: auto;
		padding: 10px 14px;
		border-right: 0;
		border-bottom: 1px solid var(--line);
	}

	.settings-nav-item {
		width: auto;
		white-space: nowrap;
	}

	.settings-main {
		padding: 14px;
	}

	.setting-row {
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
	}

	.setting-row-control {
		width: 100%;
	}

	.setting-row-control-switch {
		justify-content: flex-start;
	}
}
</style>
