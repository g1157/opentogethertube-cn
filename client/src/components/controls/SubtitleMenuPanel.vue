<template>
	<div
		class="caption-tracks"
		:class="{
			'caption-pair':
				captions.isCaptionsEnabled.value && captions.captionsTracks.value.length === 1,
		}"
	>
		<v-list-item
			v-for="(track, idx) in captions.captionsTracks.value"
			:key="idx"
			link
			class="caption-choice"
			:active="isTrackActive(idx)"
			:aria-current="isTrackActive(idx) ? 'true' : undefined"
			:append-icon="isTrackActive(idx) ? mdiCheck : undefined"
			@click="select(idx)"
			:data-cy="`subtitle-${idx}`"
		>
			{{ captionLabel(track, t("room.caption-track", { number: idx + 1 })) }}
		</v-list-item>
		<v-list-item
			v-if="captions.isCaptionsEnabled.value"
			link
			class="caption-choice"
			@click="disable"
			data-cy="subtitle-off"
		>
			{{ $t("room.subtitle-off") }}
		</v-list-item>
	</div>
	<div v-if="statusLabel || canStyle || canSimplify" class="caption-preferences" @click.stop>
		<div class="caption-status" role="status">
			{{ $t(statusLabel ?? "room.caption-local") }}
		</div>
		<div v-if="canStyle" class="caption-options">
			<div v-for="option in styleOptions" :key="option.key" :data-cy="option.key">
				<label class="caption-option">
					<input
						type="checkbox"
						:checked="store.state.settings[option.key]"
						@change="toggle(option.key)"
					/>
					<span>{{ $t(option.label) }}</span>
				</label>
			</div>
		</div>
		<div v-if="canSimplify" data-cy="simpleCaptions">
			<label class="caption-option">
				<input
					type="checkbox"
					:checked="store.state.settings.simpleCaptions"
					@change="toggle('simpleCaptions')"
				/>
				<span>{{ $t("room.caption-simple") }}</span>
			</label>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { mdiCheck } from "@mdi/js";
import { useI18n } from "vue-i18n";
import { useStore } from "@/store";
import { useCaptions } from "../composables";
import { captionLabel } from "@/models/media-tracks";

const emit = defineEmits<{ select: [] }>();

const { t } = useI18n();
const captions = useCaptions();
const store = useStore();
const styleOptions = [
	{ key: "largeCaptions", label: "room.caption-large" },
	{ key: "boxedCaptions", label: "room.caption-box" },
] as const;
const format = computed(() =>
	captions.isCaptionsEnabled.value
		? captions.captionsTracks.value[captions.currentTrack.value ?? -1]?.format
		: undefined,
);
const presentation = computed(() =>
	format.value === "ass" ? captions.assPresentation.value : null,
);
const canSimplify = computed(
	() =>
		format.value === "ass" &&
		captions.canSimplifyAss.value &&
		presentation.value !== "fallback",
);
const nativeStyle = computed(() => !!window.CSS?.supports?.("selector(video::cue)"));
const canStyle = computed(() => {
	if (
		format.value === "vtt" ||
		presentation.value === "preview" ||
		presentation.value === "simple" ||
		presentation.value === "fallback"
	) {
		return nativeStyle.value;
	}
	return format.value === "ass" && captions.canStyleAss.value;
});
const statusLabel = computed(() => {
	switch (presentation.value) {
		case "loading":
			return "room.caption-loading";
		case "preview":
			return "room.caption-preview";
		case "simple":
			return "room.caption-plain";
		case "fallback":
			return "room.caption-fallback";
		case "original":
			if (store.state.settings.simpleCaptions && !canSimplify.value) {
				return "room.caption-complex";
			}
	}
	if (!canStyle.value) {
		return null;
	}
	return format.value === "ass" ? "room.caption-ass-style" : "room.caption-style";
});

function toggle(key: "largeCaptions" | "boxedCaptions" | "simpleCaptions") {
	store.commit("settings/UPDATE", { [key]: !store.state.settings[key] });
}

function isTrackActive(idx: number): boolean {
	return captions.isCaptionsEnabled.value && idx === captions.currentTrack.value;
}

function select(idx: number): void {
	if (!captions.isCaptionsEnabled.value) {
		captions.isCaptionsEnabled.value = true;
	}
	captions.currentTrack.value = idx;
	emit("select");
}

function disable(): void {
	captions.isCaptionsEnabled.value = false;
	emit("select");
}
</script>

<style scoped>
.caption-pair {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
}
.caption-pair .caption-choice {
	padding-inline: 10px;
}
.caption-pair :deep(.v-list-item__append .v-list-item__spacer) {
	width: 6px;
}
.caption-choice.v-list-item {
	min-height: 44px;
	border-radius: 6px;
	font-size: 0.9375rem;
	overflow-wrap: anywhere;
}
.caption-choice.v-list-item--active {
	color: rgb(var(--v-theme-primary));
	font-weight: 600;
}
.caption-preferences {
	border-top: 1px solid rgba(var(--v-theme-on-surface), 0.14);
	padding: 0 6px 6px;
	margin-top: 4px;
}
.caption-status {
	padding: 8px 5px;
	font-size: 0.8125rem;
	line-height: 1.4;
	color: rgba(var(--v-theme-on-surface), 0.78);
}
.caption-options {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 5px;
	margin-bottom: 5px;
}
.caption-options:last-child {
	margin-bottom: 0;
}
.caption-option {
	display: flex;
	align-items: center;
	height: 100%;
	min-height: 44px;
	gap: 8px;
	padding: 6px 9px;
	border-radius: 7px;
	border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
	cursor: pointer;
	font-size: 0.875rem;
	line-height: 1.25;
	overflow-wrap: anywhere;
}
.caption-option:has(:checked) {
	background-color: rgba(var(--v-theme-primary), 0.09);
	border-color: rgba(var(--v-theme-primary), 0.46);
}
.caption-option:focus-within {
	outline: 2px solid rgb(var(--v-theme-primary));
	outline-offset: -2px;
}
.caption-option input {
	width: 17px;
	height: 17px;
	flex-shrink: 0;
	accent-color: rgb(var(--v-theme-primary));
	cursor: pointer;
}
</style>
