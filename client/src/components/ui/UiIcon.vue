<template>
	<span
		:class="
			cn(
				'ott-icon inline-flex shrink-0 items-center justify-center align-middle select-none leading-none',
				start && 'mr-1.5',
				end && 'ml-1.5',
			)
		"
		:style="iconStyle"
		aria-hidden="true"
	>
		<svg
			v-if="svgPath"
			viewBox="0 0 24 24"
			fill="currentColor"
			class="h-[1em] w-[1em]"
			aria-hidden="true"
		>
			<path :d="svgPath" />
		</svg>
		<slot v-else></slot>
	</span>
</template>

<script lang="ts" setup>
import { computed, useSlots } from "vue";
import { cn, resolveColorVar, toCssDimension } from "./ui-context";

const props = defineProps<{
	icon?: string;
	size?: string | number;
	color?: string;
	start?: boolean;
	end?: boolean;
}>();

const slots = useSlots();

const SIZE_MAP: Record<string, string> = {
	"x-small": "14px",
	"small": "18px",
	"default": "20px",
	"large": "24px",
	"x-large": "28px",
};

const svgPath = computed(() => {
	if (props.icon && typeof props.icon === "string") {
		return props.icon;
	}
	const defaultNodes = slots.default?.();
	if (defaultNodes && defaultNodes.length === 1 && typeof defaultNodes[0].children === "string") {
		const text = defaultNodes[0].children.trim();
		if (text.startsWith("M") && text.includes(" ")) {
			return text;
		}
	}
	return null;
});

const iconStyle = computed(() => {
	const resolvedSize =
		props.size === undefined
			? "20px"
			: typeof props.size === "string" && props.size in SIZE_MAP
				? SIZE_MAP[props.size]
				: toCssDimension(props.size);
	const resolvedColor = resolveColorVar(props.color);
	return {
		fontSize: resolvedSize,
		...(resolvedColor ? { color: resolvedColor } : {}),
	};
});
</script>
