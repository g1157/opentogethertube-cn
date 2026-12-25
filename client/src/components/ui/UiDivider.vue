<template>
	<hr
		:class="
			cn(
				'ott-divider border-0 bg-[var(--line)]',
				vertical ? 'mx-1 inline-block h-auto w-px self-stretch' : 'my-1 h-px w-full',
			)
		"
		:aria-orientation="vertical ? 'vertical' : 'horizontal'"
	/>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	vertical?: boolean;
	inset?: boolean;
	thickness?: number | string;
}>();
</script>
