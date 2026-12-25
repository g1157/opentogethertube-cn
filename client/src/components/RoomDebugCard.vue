<template>
	<div class="debug-container">
		<UiCard>
			<UiCardTitle> Debug (prod: {{ production }}) </UiCardTitle>
			<UiListItem> Player status: {{ appStore.playerStatus }} </UiListItem>
			<UiListItem v-if="appStore.playerBufferPercent">
				Buffered:
				{{ Math.round(appStore.playerBufferPercent * 10000) / 100 }}%
			</UiListItem>
			<UiListItem v-if="appStore.playerBufferSpans && appStore.playerBufferSpans.length > 0">
				Buffered spans:
				{{ appStore.playerBufferSpans.length }}
				{{ bufferedSpansText }}
			</UiListItem>
			<UiListItem>
				<span>Is Mobile: {{ isMobile }}</span>
			</UiListItem>
			<UiListItem>
				<span>Device Orientation: {{ orientation }}</span>
			</UiListItem>
			<UiListItem>
				<span>
					Video controls: timeoutId:
					{{ videoControlsHideTimeout }} visible:
					{{ controlsVisible }}
				</span>
			</UiListItem>
			<UiListItem>
				<UiButton @click="kickMe()" :disabled="!isConnected">
					{{ $t("room.kick-me") }}
				</UiButton>
				<UiButton @click="kickMe(1000)" :disabled="!isConnected"> Disconnect Me </UiButton>
			</UiListItem>
		</UiCard>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useAppStore } from "@/store";
import { secondsToTimestamp } from "@/util/timestamp";

defineProps<{
	production: boolean;
	isMobile: boolean;
	orientation?: string | null;
	videoControlsHideTimeout: unknown;
	controlsVisible: boolean;
	isConnected: boolean;
	kickMe: (code?: number) => void;
}>();

const appStore = useAppStore();

const bufferedSpansText = computed(() => {
	const spans = appStore.playerBufferSpans;
	if (!spans || spans.length === 0) {
		return "";
	}
	return Array.from({ length: spans.length }, (_, i) => i)
		.map(
			i =>
				`${i}: [${secondsToTimestamp(spans.start(i) ?? 0)} => ${secondsToTimestamp(
					spans.end(i) ?? 0,
				)}]`,
		)
		.join(" ");
});
</script>
