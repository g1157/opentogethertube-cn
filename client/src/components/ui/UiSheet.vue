<template>
	<div
		:class="
			cn(
				'ott-sheet bg-[var(--card)] text-[var(--card-foreground)]',
				namedBgClass,
				rounded && 'rounded-[var(--r-md)]',
				border && 'border border-[var(--line)]',
			)
		"
		:style="sheetStyle"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, resolveColorVar, toCssDimension } from "./ui-context";

const NAMED_BG_COLORS = new Set([
	"primary",
	"secondary",
	"success",
	"error",
	"warning",
	"info",
	"surface",
	"background",
]);

const props = defineProps<{
	color?: string;
	rounded?: boolean | string;
	border?: boolean;
	width?: string | number;
	height?: string | number;
	maxWidth?: string | number;
	elevation?: string | number;
}>();

const namedBgClass = computed(() =>
	props.color && NAMED_BG_COLORS.has(props.color) ? `bg-${props.color}` : "",
);

const sheetStyle = computed(() => {
	const style: Record<string, string> = {};
	const col = resolveColorVar(props.color);
	if (col) {
		style.backgroundColor = col;
	}
	if (props.width !== undefined) {
		style.width = toCssDimension(props.width)!;
	}
	if (props.height !== undefined) {
		style.height = toCssDimension(props.height)!;
	}
	if (props.maxWidth !== undefined) {
		style.maxWidth = toCssDimension(props.maxWidth)!;
	}
	return style;
});
</script>
