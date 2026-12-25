<template>
	<header
		class="ott-app-bar-root sticky top-0 z-[1000] flex w-full shrink-0 items-center border-b border-[var(--line)] bg-[var(--background)]/92 backdrop-blur-md"
		:style="barStyle"
	>
		<slot></slot>
	</header>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { toCssDimension } from "./ui-context";

const props = defineProps<{
	height?: number | string;
	elevation?: number | string;
	flat?: boolean;
}>();

const barStyle = computed(() => ({
	height: toCssDimension(props.height) ?? "52px",
}));
</script>
