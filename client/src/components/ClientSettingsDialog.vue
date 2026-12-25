<template>
	<UiDialog
		v-model="show"
		max-width="760"
		scrollable
		content-class="preferences-dialog"
		:aria-label="$t('client-settings.title')"
	>
		<template #activator="{ props: activatorProps }">
			<UiButton
				v-bind="activatorProps"
				variant="tonal"
				size="small"
				class="prefs-trigger-btn"
				:aria-label="$t('client-settings.activator')"
				:title="$t('client-settings.activator')"
				:prepend-icon="mdiTune"
				data-cy="open-preferences"
			>
				{{ $t("client-settings.activator") }}
			</UiButton>
		</template>
		<UiCard
			class="prefs-card"
			:class="{ 'prefs-compact': compact }"
			data-player-shortcuts="off"
		>
			<div class="prefs-header">
				<div class="prefs-header-copy">
					<h2 class="prefs-title">{{ $t("client-settings.title") }}</h2>
					<p class="prefs-subtitle">{{ $t("client-settings.description") }}</p>
				</div>
				<UiButton
					icon
					size="44"
					variant="text"
					:aria-label="$t('common.close')"
					@click="show = false"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</div>

			<UiDivider />

			<div class="prefs-body">
				<nav
					class="prefs-nav"
					role="tablist"
					:aria-label="$t('client-settings.title')"
					:aria-orientation="compact ? 'horizontal' : 'vertical'"
					@keydown="onTabKey"
				>
					<button
						v-for="section in sections"
						:key="section.id"
						type="button"
						role="tab"
						:id="`${sectionId}-${section.id}`"
						:aria-controls="sectionId"
						:aria-label="section.label"
						:tabindex="activeSection === section.id ? 0 : -1"
						class="prefs-nav-item"
						:class="{ 'is-active': activeSection === section.id }"
						:aria-selected="activeSection === section.id"
						:data-cy="`prefs-tab-${section.id}`"
						@click="activeSection = section.id"
					>
						<UiIcon :icon="section.icon" size="18" aria-hidden="true" />
						<span>{{
							compact
								? $t(`client-settings.compact-sections.${section.id}`)
								: section.label
						}}</span>
					</button>
				</nav>

				<div
					class="prefs-panel"
					ref="sectionPanel"
					role="tabpanel"
					:id="sectionId"
					:aria-labelledby="`${sectionId}-${activeSection}`"
					tabindex="0"
				>
					<template v-if="activeSection === 'appearance'">
						<UiSelect
							:menu-props="menuProps"
							:label="$t('client-settings.room-layout')"
							:items="layouts"
							item-title="title"
							item-value="value"
							variant="outlined"
							density="comfortable"
							:model-value="settingsStore.roomLayout"
							@update:model-value="updateSetting('roomLayout', $event)"
						/>
						<UiSelect
							:menu-props="menuProps"
							:label="$t('client-settings.theme')"
							:items="themes"
							item-title="title"
							item-value="value"
							variant="outlined"
							density="comfortable"
							:model-value="settingsStore.theme"
							@update:model-value="updateSetting('theme', $event)"
						>
							<template #item="{ item, props: itemProps }">
								<UiThemeProvider :theme="item.value" with-background>
									<UiListItem v-bind="itemProps" />
								</UiThemeProvider>
							</template>
						</UiSelect>
						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.chatOverlaySeconds"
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
						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.controlsHideSeconds"
							:label="$t('client-settings.controls-hide-delay')"
							:hint="$t('client-settings.controls-hide-hint')"
							:items="controlsHideOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="controls-hide-delay"
							@update:model-value="updateSetting('controlsHideSeconds', $event)"
						/>
						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.hlsBufferSeconds"
							:label="$t('client-settings.hls-buffer-duration')"
							:hint="$t('client-settings.hls-buffer-hint')"
							:items="hlsBufferOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="hls-buffer-duration"
							@update:model-value="updateSetting('hlsBufferSeconds', $event)"
						/>
						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.seriesProbeLimit"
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
							<UiSlider
								:label="$t('client-settings.audio-boost')"
								:aria-label="$t('client-settings.audio-boost')"
								:hint="audioBoostHint"
								:disabled="isAudioBoostUnsupported"
								persistent-hint
								color="primary"
								:model-value="settingsStore.audioBoost"
								min="100"
								max="300"
								step="1"
								@update:model-value="updateSetting('audioBoost', $event)"
							>
								<template #append>
									<span class="audio-boost-value"
										>{{ settingsStore.audioBoost }}%</span
									>
								</template>
							</UiSlider>
						</div>

						<UiSwitch
							:label="$t('client-settings.sfx-enable')"
							:hint="$t('client-settings.sfx-hint')"
							color="primary"
							density="comfortable"
							persistent-hint
							:model-value="settingsStore.sfxEnabled"
							data-cy="chat-sound-enabled"
							@update:model-value="onToggleSfx(Boolean($event))"
						/>

						<div v-if="settingsStore.sfxEnabled" class="prefs-slider-group">
							<UiSlider
								:label="$t('client-settings.sfx-volume')"
								:aria-label="$t('client-settings.sfx-volume')"
								color="primary"
								:model-value="settingsStore.sfxVolume"
								min="0"
								max="1"
								step="0.01"
								@update:model-value="onSfxVolumeChange($event)"
							/>
						</div>

						<UiSwitch
							:label="$t('client-settings.quiet-reactions')"
							:hint="$t('client-settings.quiet-reactions-hint')"
							color="primary"
							density="comfortable"
							persistent-hint
							:model-value="settingsStore.quietReactionsEnabled"
							data-cy="toggle-quiet-reactions"
							@update:model-value="
								updateSetting('quietReactionsEnabled', Boolean($event))
							"
						/>

						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.presenceNoticeSeconds"
							:label="$t('client-settings.presence-notice-duration')"
							:hint="$t('client-settings.room-notice-hint')"
							:items="roomNoticeOptions"
							variant="outlined"
							density="comfortable"
							persistent-hint
							data-cy="presence-notice-duration"
							@update:model-value="updateSetting('presenceNoticeSeconds', $event)"
						/>
						<UiSelect
							:menu-props="menuProps"
							:model-value="settingsStore.seekNoticeSeconds"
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
							<AutoSkipSegmentSettings
								v-model="autoSkipCategories"
								:menu-props="menuProps"
							/>
						</div>

						<UiSwitch
							:label="$t('client-settings.enable-adapter-selector')"
							color="primary"
							density="comfortable"
							hide-details
							:model-value="settingsStore.enableAdapterSelector"
							@update:model-value="
								updateSetting('enableAdapterSelector', Boolean($event))
							"
						/>
					</template>
				</div>
			</div>

			<UiDivider />

			<UiCardActions class="prefs-footer">
				<UiSpacer />
				<UiButton variant="tonal" color="primary" @click="show = false">
					{{ $t("common.close") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
	</UiDialog>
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
import { useMediaQuery } from "@vueuse/core";
import { computed, ref, useId, useTemplateRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { MediaPlayer, MediaPlayerWithAudioBoost } from "@/components/composables";
import { useMediaPlayer } from "@/components/composables";
import { usePlayerMenuProps } from "@/components/composables/room-fullscreen";
import { usePlayerControlsActivity } from "@/util/player-controls";
import { useSfx } from "@/plugins/sfx";
import { useSettingsStore } from "@/store";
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
const menuProps = usePlayerMenuProps();
usePlayerControlsActivity(show);
const compact = useMediaQuery("(max-width: 759px), (max-height: 480px)");
const sectionId = useId();
const sectionPanel = useTemplateRef<HTMLElement>("sectionPanel");
const activeSection = ref<SectionId>("appearance");
const settingsStore = useSettingsStore();
const controls = useMediaPlayer();
const { t } = useI18n();
const sfx = useSfx();

watch(
	() => [settingsStore.sfxEnabled, settingsStore.sfxVolume] as const,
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

watch(activeSection, () => {
	if (sectionPanel.value) {
		sectionPanel.value.scrollTop = 0;
	}
});

function onTabKey(event: KeyboardEvent) {
	if (event.altKey || event.ctrlKey || event.metaKey) {
		return;
	}
	const items = sections.value;
	const index = items.findIndex(section => section.id === activeSection.value);
	let next: number;
	switch (event.key) {
		case "Home":
			next = 0;
			break;
		case "End":
			next = items.length - 1;
			break;
		case compact.value ? "ArrowLeft" : "ArrowUp":
			next = (index + items.length - 1) % items.length;
			break;
		case compact.value ? "ArrowRight" : "ArrowDown":
			next = (index + 1) % items.length;
			break;
		default:
			return;
	}
	event.preventDefault();
	event.stopPropagation();
	activeSection.value = items[next].id;
	const nav = event.currentTarget as HTMLElement;
	nav.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
}

function updateSetting<K extends keyof SettingsState>(key: K, value: SettingsState[K]) {
	settingsStore.update({ [key]: value });
}

function onToggleSfx(enabled: boolean) {
	updateSetting("sfxEnabled", enabled);
	if (enabled) {
		void sfx.play("pop", settingsStore.sfxVolume);
	}
}

function onSfxVolumeChange(volume: number) {
	updateSetting("sfxVolume", volume);
	if (settingsStore.sfxEnabled) {
		void sfx.play("pop", volume);
	}
}

const autoSkipCategories = computed<Category[]>({
	get: () => settingsStore.defaultRoomSettings?.autoSkipSegmentCategories ?? ALL_SKIP_CATEGORIES,
	set: categories => {
		settingsStore.update({
			defaultRoomSettings: {
				...settingsStore.defaultRoomSettings,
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

.preferences-dialog .prefs-card {
	min-height: 0;
	max-height: calc(100dvh - 48px);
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
	font-size: 1.0625rem;
	font-weight: 600;
	letter-spacing: -0.015em;
	line-height: 1.35;
}

.prefs-subtitle {
	margin: 4px 0 0;
	color: var(--muted-foreground);
	font-size: 0.84rem;
	line-height: 1.55;
}

.prefs-body {
	display: grid;
	flex: 1 1 420px;
	min-height: 0;
	grid-template-columns: 216px minmax(0, 1fr);
	grid-template-rows: minmax(0, 1fr);
	max-height: min(68dvh, 520px);
}

.prefs-nav {
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 12px;
	overflow-y: auto;
	border-right: 1px solid var(--line);
	background: color-mix(in srgb, var(--surface) 60%, transparent);
}

.prefs-nav-item {
	min-height: 44px;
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
	line-height: 1.4;
	text-align: left;
	cursor: pointer;
	transition:
		background-color 160ms var(--ease-cinema),
		color 160ms var(--ease-cinema);

	&:hover {
		background: color-mix(in srgb, var(--foreground) 6%, transparent);
		color: var(--foreground);
	}

	&.is-active {
		background: color-mix(in srgb, var(--primary) 12%, transparent);
		color: var(--foreground);
		font-weight: 550;
	}
}

.prefs-panel {
	display: flex;
	flex-direction: column;
	gap: 18px;
	min-width: 0;
	min-height: 0;
	padding: 18px 20px;
	overflow-y: auto;
	overscroll-behavior: contain;

	> * {
		flex: 0 0 auto;
	}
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
	font-weight: 550;
	line-height: 1.4;
}

.prefs-footer {
	padding: 10px 16px;
}

.prefs-compact {
	.prefs-body {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: auto minmax(0, 1fr);
		max-height: none;
	}
	.prefs-header {
		padding: 10px 14px;
		align-items: center;
	}
	.prefs-nav {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 4px;
		border: 0;
		border-bottom: 1px solid var(--line);
		padding: 4px 8px;
	}
	.prefs-nav-item {
		min-width: 0;
		justify-content: center;
		gap: 6px;
		padding: 4px;
		font-size: 0.8125rem;
	}
	.prefs-panel {
		padding: 16px 12px;
		gap: 14px;
	}
}

@media (max-width: 465px) {
	.prefs-nav-item .ott-icon {
		display: none;
	}
}

@media (max-height: 480px) {
	.prefs-compact .prefs-header {
		padding-block: 0;
	}
	.prefs-subtitle,
	.prefs-footer {
		display: none;
	}
}

:global(.player-fullscreen .preferences-dialog .prefs-card) {
	background: color-mix(in srgb, var(--card) 88%, transparent);
}
</style>
