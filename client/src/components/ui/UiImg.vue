<template>
	<img
		:src="src"
		:alt="alt"
		:class="cn('ott-img block', cover ? 'object-cover' : 'object-contain')"
		:style="imgStyle"
		@error="emit('error', $event)"
		@load="emit('load', $event)"
	/>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, toCssDimension } from "./ui-context";

const props = withDefaults(
	defineProps<{
		src?: string;
		alt?: string;
		width?: string | number;
		height?: string | number;
		maxWidth?: string | number;
		maxHeight?: string | number;
		aspectRatio?: string | number;
		cover?: boolean;
	}>(),
	{
		alt: "",
		cover: false,
	},
);

const emit = defineEmits<{
	(e: "error", event: Event): void;
	(e: "load", event: Event): void;
}>();

const imgStyle = computed(() => {
	const style: Record<string, string> = {};
	if (props.width !== undefined) {
		style.width = toCssDimension(props.width)!;
	}
	if (props.height !== undefined) {
		style.height = toCssDimension(props.height)!;
	}
	if (props.maxWidth !== undefined) {
		style.maxWidth = toCssDimension(props.maxWidth)!;
	}
	if (props.maxHeight !== undefined) {
		style.maxHeight = toCssDimension(props.maxHeight)!;
	}
	if (props.aspectRatio !== undefined) {
		style.aspectRatio = String(props.aspectRatio);
	}
	return style;
});
</script>
