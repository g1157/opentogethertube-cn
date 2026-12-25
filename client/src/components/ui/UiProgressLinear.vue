<template>
	<div
		role="progressbar"
		:aria-valuenow="indeterminate ? undefined : numericValue"
		aria-valuemin="0"
		:aria-valuemax="numericMax"
		class="ott-progress-linear relative w-full overflow-hidden rounded-full bg-[var(--surface-3)]"
		:style="{ height: toCssDimension(height) ?? '4px' }"
	>
		<div
			:class="
				cn(
					'h-full rounded-full transition-all duration-200',
					indeterminate && 'w-1/2 animate-pulse',
				)
			"
			:style="{
				width: indeterminate ? undefined : `${percent}%`,
				backgroundColor: resolveColorVar(color) ?? 'var(--primary)',
			}"
		></div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, resolveColorVar, toCssDimension } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: number | string;
		max?: number | string;
		indeterminate?: boolean;
		color?: string;
		height?: number | string;
		rounded?: boolean;
	}>(),
	{
		modelValue: 0,
		max: 100,
		indeterminate: false,
		height: 4,
	},
);

const numericMax = computed(() => {
	const n = Number(props.max);
	return Number.isFinite(n) && n > 0 ? n : 100;
});
const numericValue = computed(() =>
	Math.max(0, Math.min(numericMax.value, Number(props.modelValue ?? 0))),
);
const percent = computed(() => (numericValue.value / numericMax.value) * 100);
</script>
