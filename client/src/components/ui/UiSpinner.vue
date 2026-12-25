<template>
	<span
		role="progressbar"
		:aria-valuenow="indeterminate ? undefined : Number(modelValue ?? 0)"
		aria-valuemin="0"
		aria-valuemax="100"
		class="ott-spinner inline-flex items-center justify-center align-middle"
		:style="wrapperStyle"
	>
		<svg :class="cn('h-full w-full', indeterminate && 'animate-spin')" viewBox="0 0 36 36">
			<circle
				cx="18"
				cy="18"
				r="15"
				fill="none"
				stroke="currentColor"
				stroke-opacity="0.2"
				:stroke-width="strokeWidth"
			/>
			<circle
				cx="18"
				cy="18"
				r="15"
				fill="none"
				stroke="currentColor"
				:stroke-width="strokeWidth"
				stroke-linecap="round"
				:stroke-dasharray="indeterminate ? '62 94' : `${progressDash} 94.25`"
				transform="rotate(-90 18 18)"
			/>
		</svg>
		<span v-if="$slots.default" class="absolute text-xs">
			<slot></slot>
		</span>
	</span>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, resolveColorVar, toCssDimension } from "./ui-context";

const props = withDefaults(
	defineProps<{
		indeterminate?: boolean;
		modelValue?: number | string;
		size?: number | string;
		width?: number | string;
		color?: string;
	}>(),
	{
		indeterminate: false,
		size: 28,
		width: 3,
	},
);

const strokeWidth = computed(() => Number(props.width) || 3);
const progressDash = computed(() => {
	const pct = Math.max(0, Math.min(100, Number(props.modelValue ?? 0)));
	return (pct / 100) * 94.25;
});

const wrapperStyle = computed(() => {
	const dim = toCssDimension(props.size) ?? "28px";
	const col = resolveColorVar(props.color);
	return {
		width: dim,
		height: dim,
		...(col ? { color: col } : {}),
	};
});
</script>
