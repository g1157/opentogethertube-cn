<template>
	<div class="debug-player" v-if="!appStore.production">
		<span>Debug</span>
		<span v-for="(value, key, index) in data" :key="JSON.stringify(value) + index">
			{{ key }}={{ JSON.stringify(value) }}
		</span>
	</div>
</template>

<script lang="ts" setup>
import { useAppStore } from "@/store";

/** A component to help watch values from video players. */
defineProps<{
	data?: Record<string, unknown>;
}>();

const appStore = useAppStore();
</script>

<style lang="scss" scoped>
.debug-player {
	display: block;
	width: 100%;
	padding: 0 4px;
	position: absolute;
	top: 0;
	left: 0;
	background: #04f;
	font-size: 12px;
	z-index: 1000;
}
</style>
