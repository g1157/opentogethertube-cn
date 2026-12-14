<template>
	<v-list-item
		v-if="captions.isCaptionsEnabled.value"
		link
		@click="disable"
		data-cy="subtitle-off"
	>
		{{ $t("room.subtitle-off") }}
	</v-list-item>
	<v-list-item
		v-for="(track, idx) in captions.captionsTracks.value"
		:key="idx"
		link
		:active="isTrackActive(idx)"
		@click="select(idx)"
		:data-cy="`subtitle-${idx}`"
	>
		{{ captionLabel(track, t("room.caption-track", { number: idx + 1 })) }}
	</v-list-item>
	<div v-if="styleLabel" class="caption-preferences" @click.stop>
		<v-divider />
		<v-list-subheader>{{ $t(styleLabel) }}</v-list-subheader>
		<v-switch
			v-for="option in styleOptions"
			:key="option.key"
			:label="$t(option.label)"
			:model-value="store.state.settings[option.key]"
			@update:model-value="store.commit('settings/UPDATE', { [option.key]: $event })"
			density="compact"
			inset
			hide-details
			color="primary"
			:data-cy="option.key"
		/>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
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
const styleLabel = computed(() => {
	if (!captions.isCaptionsEnabled.value) {
		return null;
	}
	const format = captions.captionsTracks.value[captions.currentTrack.value ?? -1]?.format;
	if (format === "ass" && captions.canStyleAss.value) {
		return "room.caption-ass-style";
	}
	return format === "vtt" && window.CSS?.supports?.("selector(video::cue)")
		? "room.caption-style"
		: null;
});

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
.caption-preferences .v-switch {
	padding: 0 16px;
	min-height: 44px;
}
</style>
