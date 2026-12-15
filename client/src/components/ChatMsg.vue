<template>
	<div
		:class="{
			message: true,
			recent,
		}"
	>
		<div class="message-meta">
			<div class="from">{{ msg.from.name }}</div>
			<time v-if="timeLabel" class="time" :datetime="dateTime">{{ timeLabel }}</time>
		</div>
		<div class="text">
			<ProcessedText
				:text="msg.text"
				:highlight-mentions="true"
				@link-click="emit('link-click', $event)"
			/>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import ProcessedText from "@/components/ProcessedText.vue";
import type { ChatMessage } from "ott-common";

const props = defineProps<{
	msg: ChatMessage;
	recent?: boolean;
	sentAt?: number;
}>();
const { locale } = useI18n();
const timestamp = computed(() => props.sentAt ?? props.msg.timestamp);
const dateTime = computed(() =>
	timestamp.value ? new Date(timestamp.value).toISOString() : undefined,
);
const timeLabel = computed(() => {
	if (!timestamp.value) {
		return "";
	}
	return new Date(timestamp.value).toLocaleTimeString(locale.value, {
		hour: "2-digit",
		minute: "2-digit",
	});
});

const emit = defineEmits<{
	"link-click": [e: string];
}>();
</script>

<style lang="scss" scoped>
.message {
	margin: 2px 0;
	padding: 3px 6px;
	border-radius: 6px;
	line-height: 1.4;
	opacity: 0;
	transition:
		opacity 0.6s ease,
		background 0.6s ease;

	&:first-child {
		margin-top: auto;
	}

	&.recent {
		opacity: 1;
		background: rgba(var(--v-theme-background), $alpha: 0.6);
	}
}

.message-meta {
	display: flex;
	align-items: baseline;
	gap: 6px;
	margin-bottom: 1px;
}

.from {
	min-width: 0;
	color: color-mix(in srgb, var(--primary) 72%, var(--foreground));
	font-size: 0.9em;
	font-weight: 600;
	overflow-wrap: anywhere;
}

.time {
	margin-left: auto;
	color: var(--muted-foreground);
	font-size: 0.68em;
	font-variant-numeric: tabular-nums;
	opacity: 0.72;
	white-space: nowrap;
}

.text {
	color: var(--foreground);
	overflow-wrap: anywhere;
	word-wrap: break-word;
}
</style>
