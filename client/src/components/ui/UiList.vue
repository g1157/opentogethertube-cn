<template>
	<div
		:class="
			cn(
				'ott-list flex flex-col bg-[var(--card)] text-[var(--card-foreground)]',
				density === 'compact' ? 'py-1' : 'py-1.5',
				nav && 'gap-0.5 px-1.5',
			)
		"
		:style="listStyle"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, toCssDimension } from "./ui-context";

const props = defineProps<{
	density?: "compact" | "comfortable" | "default";
	nav?: boolean;
	width?: string | number;
	maxWidth?: string | number;
	minWidth?: string | number;
	lines?: string | number;
	bgColor?: string;
}>();

const listStyle = computed(() => {
	const style: Record<string, string> = {};
	if (props.width !== undefined) {
		style.width = toCssDimension(props.width)!;
	}
	if (props.maxWidth !== undefined) {
		style.maxWidth = toCssDimension(props.maxWidth)!;
	}
	if (props.minWidth !== undefined) {
		style.minWidth = toCssDimension(props.minWidth)!;
	}
	return style;
});
</script>
