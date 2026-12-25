<template>
	<div
		:class="
			cn(
				'ott-card rounded-[var(--r-lg)] border border-[var(--line)] bg-[var(--card)] text-[var(--card-foreground)] shadow-[var(--surface-highlight),var(--shadow-panel)]',
				variant === 'outlined' && 'shadow-none',
				variant === 'flat' && 'shadow-none',
				disabled && 'pointer-events-none opacity-50',
			)
		"
		:style="cardStyle"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, toCssDimension } from "./ui-context";

const props = defineProps<{
	variant?: "elevated" | "flat" | "tonal" | "outlined" | "text" | "plain";
	color?: string;
	width?: string | number;
	maxWidth?: string | number;
	minWidth?: string | number;
	maxHeight?: string | number;
	height?: string | number;
	disabled?: boolean;
	loading?: boolean;
	elevation?: string | number;
	rounded?: string | number | boolean;
}>();

const cardStyle = computed(() => {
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
	if (props.maxHeight !== undefined) {
		style.maxHeight = toCssDimension(props.maxHeight)!;
	}
	if (props.height !== undefined) {
		style.height = toCssDimension(props.height)!;
	}
	return style;
});
</script>
