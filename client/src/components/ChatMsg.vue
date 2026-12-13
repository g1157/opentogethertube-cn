<template>
	<div
		:class="{
			message: true,
			recent,
		}"
	>
		<div class="from">{{ msg.from.name }}</div>
		<div class="text">
			<ProcessedText :text="msg.text" @link-click="emit('link-click', $event)" />
		</div>
	</div>
</template>

<script lang="ts" setup>
import ProcessedText from "@/components/ProcessedText.vue";
import type { ChatMessage } from "ott-common";

defineProps<{
	msg: ChatMessage;
	recent?: boolean;
}>();

const emit = defineEmits<{
	"link-click": [e: string];
}>();
</script>

<style lang="scss" scoped>
@use "../variables.scss";

.message {
	margin: 2px 0;
	padding: 3px 6px;
	border-radius: 6px;
	line-height: 1.4;
	opacity: 0;
	transition:
		opacity 0.8s ease,
		background-color 0.3s ease;

	&:first-child {
		margin-top: auto;
	}

	&.recent {
		opacity: 1;
		background: rgb(12 10 8 / 62%);
		color: #fff;
		text-shadow: 0 1px 2px rgb(0 0 0 / 70%);
	}

	.from,
	.text {
		display: inline;
		word-wrap: break-word;
		overflow-wrap: anywhere;
	}

	.from {
		font-weight: 700;
		color: var(--primary);
		margin-right: 6px;
	}

	@media screen and (max-width: variables.$sm-max) {
		font-size: 0.85em;
	}

	@media (prefers-reduced-motion: reduce) {
		transition: none;
	}
}
</style>
