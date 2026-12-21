<template>
	<div class="debug-container">
		<v-card>
			<v-card-title> Debug (prod: {{ production }}) </v-card-title>
			<v-list-item> Player status: {{ appStore.playerStatus }} </v-list-item>
			<v-list-item v-if="appStore.playerBufferPercent">
				Buffered:
				{{ Math.round(appStore.playerBufferPercent * 10000) / 100 }}%
			</v-list-item>
			<v-list-item v-if="appStore.playerBufferSpans && appStore.playerBufferSpans.length > 0">
				Buffered spans:
				{{ appStore.playerBufferSpans.length }}
				{{ bufferedSpansText }}
			</v-list-item>
			<v-list-item>
				<span>Is Mobile: {{ isMobile }}</span>
			</v-list-item>
			<v-list-item>
				<span>Device Orientation: {{ orientation }}</span>
			</v-list-item>
			<v-list-item>
				<span>
					Video controls: timeoutId:
					{{ videoControlsHideTimeout }} visible:
					{{ controlsVisible }}
				</span>
			</v-list-item>
			<v-list-item>
				<v-btn @click="kickMe()" :disabled="!isConnected">
					{{ $t("room.kick-me") }}
				</v-btn>
				<v-btn @click="kickMe(1000)" :disabled="!isConnected"> Disconnect Me </v-btn>
			</v-list-item>
		</v-card>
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
