<template>
	<span class="ott-badge relative inline-flex">
		<slot></slot>
		<span
			v-if="modelValue"
			:class="
				cn(
					'pointer-events-none absolute -top-1 -right-1 flex items-center justify-center rounded-full font-semibold leading-none text-[var(--primary-foreground)]',
					dot ? 'h-2 w-2' : 'min-h-[16px] min-w-[16px] px-1 text-[10px]',
				)
			"
			:style="badgeStyle"
		>
			<template v-if="!dot">{{ content }}</template>
		</span>
	</span>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import { cn, resolveColorVar } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		content?: string | number;
		color?: string;
		dot?: boolean;
		inline?: boolean;
		max?: number | string;
	}>(),
	{
		modelValue: true,
		color: "error",
		dot: false,
	},
);

const badgeStyle = computed(() => ({
	backgroundColor: resolveColorVar(props.color) ?? "var(--destructive)",
}));
</script>
