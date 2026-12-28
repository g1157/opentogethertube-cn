<template>
	<section class="ms-inspector" data-cy="emby-selected">
		<div class="ms-inspector-hero">
			<img
				v-if="heroImage"
				:src="heroImage"
				alt=""
				class="ms-inspector-hero-img"
				loading="lazy"
			/>
			<div v-else class="ms-inspector-hero-fallback">
				<UiIcon :icon="mdiMovieOpenOutline" size="36" />
			</div>
			<div class="ms-inspector-hero-scrim"></div>
			<UiButton
				icon
				size="small"
				variant="text"
				class="ms-inspector-close"
				:aria-label="t('emby-browser.close')"
				data-cy="media-inspector-close"
				@click="emit('close')"
			>
				<UiIcon :icon="mdiClose" size="18" />
			</UiButton>
			<div class="ms-inspector-hero-content">
				<span v-if="item.SeriesName" class="ms-inspector-series">
					{{ item.SeriesName }}
					<template v-if="episodeCode"> · {{ episodeCode }}</template>
				</span>
				<h3 class="ms-inspector-title">{{ item.Name }}</h3>
				<div class="ms-inspector-meta-row">
					<span v-if="item.ProductionYear" class="ms-meta-pill">
						{{ item.ProductionYear }}
					</span>
					<span v-if="runtime" class="ms-meta-pill">{{ runtime }}</span>
					<span v-if="ratingText" class="ms-meta-pill ms-meta-rating">
						<UiIcon :icon="mdiStar" size="13" />
						{{ ratingText }}
					</span>
				</div>
			</div>
		</div>

		<div class="ms-inspector-body">
			<div class="ms-status-row">
				<span
					v-if="preparing || creatingTranscodeSession"
					class="ms-status-pill ms-status-loading"
				>
					<UiSpinner indeterminate size="13" width="2" />
					{{
						creatingTranscodeSession
							? t("emby-browser.transcoder-preparing")
							: t("emby-browser.preparing")
					}}
				</span>
				<template v-else-if="effectiveBadge">
					<span class="ms-status-pill" :class="`ms-status-${effectiveBadge.tone}`">
						<UiIcon :icon="effectiveBadge.icon" size="14" />
						{{ effectiveBadge.label }}
					</span>
					<span v-if="specsText" class="ms-specs-mono">{{ specsText }}</span>
				</template>
			</div>

			<p
				v-if="item.Overview"
				class="ms-overview"
				:class="{ 'ms-overview-expanded': overviewExpanded }"
			>
				{{ item.Overview }}
			</p>
			<button
				v-if="item.Overview && item.Overview.length > 140"
				type="button"
				class="ms-overview-toggle"
				@click="overviewExpanded = !overviewExpanded"
			>
				{{
					overviewExpanded
						? t("emby-browser.overview-less")
						: t("emby-browser.overview-more")
				}}
			</button>

			<div
				v-if="!preparing && selectedReason && !canUseTranscoder"
				class="ms-alert ms-alert-error"
				data-cy="emby-unsupported"
			>
				<UiIcon :icon="mdiAlertCircleOutline" size="16" />
				<span>
					{{
						t(
							selectedDirectOnly
								? "emby-browser.unsupported-direct-only"
								: "emby-browser.unsupported",
							{ container: selectedReason },
						)
					}}
				</span>
			</div>

			<p
				v-else-if="!preparing && !canUseTranscoder && summary && statusHint !== ''"
				class="ms-status-hint"
			>
				{{ statusHint }}
			</p>

			<div
				v-if="
					!preparing && !canUseTranscoder && hasSource && compatibilityWarnings.length > 0
				"
				class="ms-alert ms-alert-warn"
				data-cy="emby-compat-warnings"
			>
				<div
					v-for="warning in compatibilityWarnings"
					:key="warning.kind"
					class="ms-alert-line"
					:data-cy="`emby-${warning.kind}-warning`"
				>
					<UiIcon :icon="mdiAlertOutline" size="15" />
					<span>{{ warning.text }}</span>
				</div>
			</div>

			<div v-if="!preparing && showOptionsBlock" class="ms-options-card">
				<span class="ms-options-title">{{ t("emby-browser.playback-options") }}</span>

				<UiSelect
					v-if="versionItems.length > 1"
					:model-value="selectedVersionId"
					:items="versionItems"
					item-title="title"
					item-value="value"
					:label="t('emby-browser.version-select')"
					density="compact"
					variant="outlined"
					hide-details
					data-cy="media-version-select"
					@update:model-value="emit('update:selectedVersionId', String($event ?? ''))"
				/>

				<UiSwitch
					v-if="transcoderConfigured && hasRawDirectUrl"
					:model-value="useTranscoder"
					:label="t('emby-browser.transcoder-use-gateway')"
					color="primary"
					density="compact"
					hide-details
					data-cy="emby-use-transcoder"
					@update:model-value="emit('update:useTranscoder', Boolean($event))"
				/>

				<UiSelect
					v-if="transcoderConfigured && hasRawDirectUrl && audioTrackItems.length > 1"
					:model-value="selectedAudioIndex"
					:items="audioTrackItems"
					item-title="title"
					item-value="value"
					:label="t('emby-browser.audio-track')"
					density="compact"
					variant="outlined"
					hide-details
					data-cy="emby-audio-select"
					@update:model-value="emit('update:selectedAudioIndex', Number($event))"
				/>

				<UiSelect
					v-if="showSubtitleSelect && subtitleItems.length > 1"
					:model-value="selectedSubtitleUrl"
					:items="subtitleItems"
					item-title="title"
					item-value="value"
					:label="t('emby-browser.subtitle-track')"
					:prepend-inner-icon="mdiSubtitlesOutline"
					density="compact"
					variant="outlined"
					hide-details
					data-cy="emby-subtitle-select"
					@update:model-value="emit('update:selectedSubtitleUrl', String($event ?? ''))"
				/>
			</div>
		</div>

		<div class="ms-inspector-footer">
			<div class="ms-inspector-actions">
				<UiButton
					variant="tonal"
					size="large"
					:disabled="preparing || !canSubmit || busy"
					:prepend-icon="mdiPlaylistPlus"
					class="ms-action-btn"
					data-cy="emby-add"
					@click="emit('add', false)"
				>
					{{ t("emby-browser.add") }}
				</UiButton>
				<UiButton
					color="primary"
					:variant="canSubmit ? 'flat' : 'outlined'"
					size="large"
					:disabled="preparing || !canSubmit || busy"
					:loading="busy && playNowRequested"
					:prepend-icon="mdiPlay"
					class="ms-action-btn"
					data-cy="emby-play-now"
					@click="emit('add', true)"
				>
					{{ t("emby-browser.play-now") }}
				</UiButton>
			</div>
			<p class="ms-privacy-note">
				{{ canUseTranscoder ? t("emby-browser.transcoder-note") : t("emby-browser.note") }}
			</p>
		</div>
	</section>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiAlertCircleOutline,
	mdiAlertOutline,
	mdiClose,
	mdiMovieOpenOutline,
	mdiPlay,
	mdiPlaylistPlus,
	mdiStar,
	mdiSubtitlesOutline,
	mdiSwapHorizontal,
} from "@mdi/js";
import type { EmbyItem, EmbyMediaSummary } from "@/util/emby";
import { formatEmbyEpisodeCode, formatEmbyRuntime } from "@/util/emby";
import {
	embyPlayabilityHint,
	embyPlayabilityIcon,
	embyPlayabilityLabel,
	type EmbyCompatibilityWarning,
} from "@/util/emby-browser";

const props = defineProps<{
	item: EmbyItem;
	heroImage?: string;
	summary?: EmbyMediaSummary;
	preparing: boolean;
	creatingTranscodeSession: boolean;
	busy: boolean;
	playNowRequested: boolean;
	hasSource: boolean;
	selectedReason: string;
	selectedDirectOnly: boolean;
	compatibilityWarnings: EmbyCompatibilityWarning[];
	transcoderConfigured: boolean;
	hasRawDirectUrl: boolean;
	useTranscoder: boolean;
	canUseTranscoder: boolean;
	canSubmit: boolean;
	versionItems: { title: string; value: string }[];
	selectedVersionId: string;
	audioTrackItems: { title: string; value: number }[];
	selectedAudioIndex?: number;
	showSubtitleSelect: boolean;
	subtitleItems: { title: string; value: string }[];
	selectedSubtitleUrl: string;
}>();

const emit = defineEmits<{
	"close": [];
	"add": [playNow: boolean];
	"update:useTranscoder": [value: boolean];
	"update:selectedVersionId": [value: string];
	"update:selectedAudioIndex": [value: number];
	"update:selectedSubtitleUrl": [value: string];
}>();

const { t } = useI18n();
const overviewExpanded = ref(false);

watch(
	() => props.item.Id,
	() => {
		overviewExpanded.value = false;
	},
);

const episodeCode = computed(() => formatEmbyEpisodeCode(props.item));
const runtime = computed(() => formatEmbyRuntime(props.item.RunTimeTicks));
const ratingText = computed(() =>
	typeof props.item.CommunityRating === "number" && props.item.CommunityRating > 0
		? props.item.CommunityRating.toFixed(1)
		: "",
);

const specsText = computed(() => {
	const summary = props.summary;
	if (!summary) {
		return "";
	}
	return summary.resolution ? `${summary.label} · ${summary.resolution}` : summary.label;
});

const statusHint = computed(() => (props.summary ? embyPlayabilityHint(props.summary, t) : ""));

const effectiveBadge = computed(() => {
	if (props.canUseTranscoder) {
		return {
			label: t("emby-browser.playability-gateway"),
			icon: mdiSwapHorizontal,
			tone: "success",
		};
	}
	if (!props.summary) {
		return undefined;
	}
	const toneMap: Record<EmbyMediaSummary["status"], string> = {
		"direct": "success",
		"direct-limited": "warning",
		"direct-unverified": "neutral",
		"transcode": "info",
		"unknown": "neutral",
		"unsupported": "error",
	};
	return {
		label: embyPlayabilityLabel(props.summary.status, t),
		icon: embyPlayabilityIcon(props.summary.status),
		tone: toneMap[props.summary.status],
	};
});

const showOptionsBlock = computed(
	() =>
		props.versionItems.length > 1 ||
		(props.transcoderConfigured && props.hasRawDirectUrl) ||
		(props.showSubtitleSelect && props.subtitleItems.length > 1),
);
</script>

<style scoped>
.ms-inspector {
	display: flex;
	flex-direction: column;
	height: 100%;
	min-height: 0;
	border: 1px solid var(--line, rgba(255, 255, 255, 0.1));
	border-radius: var(--r-lg, 14px);
	background: color-mix(in srgb, var(--card, #141820) 94%, transparent);
	overflow: hidden;
}

.ms-inspector-hero {
	position: relative;
	flex-shrink: 0;
	height: 168px;
	overflow: hidden;
	background: rgba(var(--v-theme-on-surface), 0.06);
}

.ms-inspector-hero-img {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.ms-inspector-hero-fallback {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	color: rgba(var(--v-theme-on-surface), 0.3);
}

.ms-inspector-hero-scrim {
	position: absolute;
	inset: 0;
	background: linear-gradient(
		to top,
		rgba(10, 13, 18, 0.96) 0%,
		rgba(10, 13, 18, 0.52) 52%,
		rgba(10, 13, 18, 0.25) 100%
	);
}

.ms-inspector-close {
	position: absolute;
	top: 8px;
	right: 8px;
	z-index: 2;
	background: rgba(0, 0, 0, 0.45);
	color: #fff;
	border-radius: 999px;
}

.ms-inspector-hero-content {
	position: absolute;
	inset-inline: 16px;
	bottom: 12px;
	z-index: 1;
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.ms-inspector-series {
	font-size: 0.76rem;
	font-weight: 600;
	letter-spacing: 0.03em;
	color: rgba(255, 255, 255, 0.78);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.ms-inspector-title {
	margin: 0;
	font-size: 1.08rem;
	font-weight: 650;
	line-height: 1.28;
	color: #fff;
	display: -webkit-box;
	-webkit-line-clamp: 2;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.ms-inspector-meta-row {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
	margin-top: 2px;
}

.ms-meta-pill {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	font-size: 0.76rem;
	color: rgba(255, 255, 255, 0.8);
	font-family: var(--font-mono, monospace);
}

.ms-meta-rating {
	color: #f5c451;
	font-weight: 600;
}

.ms-inspector-body {
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
	padding: 14px 16px;
	display: flex;
	flex-direction: column;
	gap: 12px;
}

.ms-status-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	flex-wrap: wrap;
}

.ms-status-pill {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 3px 10px;
	border-radius: 999px;
	font-size: 0.78rem;
	font-weight: 600;
}

.ms-status-success {
	background: rgba(var(--v-theme-success), 0.16);
	color: rgb(var(--v-theme-success));
}

.ms-status-info {
	background: rgba(var(--v-theme-primary), 0.16);
	color: rgb(var(--v-theme-primary));
}

.ms-status-warning {
	background: rgba(var(--v-theme-warning), 0.16);
	color: rgb(var(--v-theme-warning));
}

.ms-status-error {
	background: rgba(var(--v-theme-error), 0.16);
	color: rgb(var(--v-theme-error));
}

.ms-status-neutral,
.ms-status-loading {
	background: rgba(var(--v-theme-on-surface), 0.1);
	color: rgba(var(--v-theme-on-surface), 0.85);
}

.ms-specs-mono {
	font-family: var(--font-mono, monospace);
	font-size: 0.74rem;
	color: rgba(var(--v-theme-on-surface), 0.65);
}

.ms-overview {
	margin: 0;
	font-size: 0.84rem;
	line-height: 1.55;
	color: rgba(var(--v-theme-on-surface), 0.78);
	display: -webkit-box;
	-webkit-line-clamp: 3;
	-webkit-box-orient: vertical;
	overflow: hidden;
}

.ms-overview-expanded {
	display: block;
	-webkit-line-clamp: unset;
}

.ms-overview-toggle {
	align-self: flex-start;
	margin-top: -8px;
	padding: 0;
	border: 0;
	background: transparent;
	color: rgb(var(--v-theme-primary));
	font-size: 0.78rem;
	cursor: pointer;
}

.ms-status-hint {
	margin: 0;
	font-size: 0.8rem;
	line-height: 1.45;
	color: rgba(var(--v-theme-on-surface), 0.66);
}

.ms-alert {
	display: flex;
	flex-direction: column;
	gap: 6px;
	padding: 10px 12px;
	border-radius: var(--r-md, 10px);
	font-size: 0.81rem;
	line-height: 1.45;
}

.ms-alert-error {
	flex-direction: row;
	align-items: flex-start;
	gap: 8px;
	background: rgba(var(--v-theme-error), 0.12);
	border: 1px solid rgba(var(--v-theme-error), 0.3);
	color: rgb(var(--v-theme-error));
}

.ms-alert-warn {
	background: rgba(var(--v-theme-warning), 0.1);
	border: 1px solid rgba(var(--v-theme-warning), 0.28);
	color: rgba(var(--v-theme-on-surface), 0.9);
}

.ms-alert-line {
	display: flex;
	align-items: flex-start;
	gap: 7px;
}

.ms-alert-line .ott-icon {
	flex-shrink: 0;
	margin-top: 2px;
	color: rgb(var(--v-theme-warning));
}

.ms-options-card {
	display: flex;
	flex-direction: column;
	gap: 10px;
	padding: 12px;
	border-radius: var(--r-md, 10px);
	background: rgba(var(--v-theme-on-surface), 0.035);
	border: 1px solid rgba(var(--v-border-color), 0.22);
}

.ms-options-title {
	font-size: 0.73rem;
	font-weight: 700;
	letter-spacing: 0.06em;
	text-transform: uppercase;
	color: rgba(var(--v-theme-on-surface), 0.56);
}

.ms-inspector-footer {
	flex-shrink: 0;
	padding: 12px 16px 14px;
	border-top: 1px solid rgba(var(--v-border-color), 0.2);
	background: rgba(var(--v-theme-on-surface), 0.02);
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.ms-inspector-actions {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 10px;
}

.ms-action-btn {
	width: 100%;
}

.ms-privacy-note {
	margin: 0;
	font-size: 0.74rem;
	line-height: 1.4;
	color: rgba(var(--v-theme-on-surface), 0.55);
}
</style>
