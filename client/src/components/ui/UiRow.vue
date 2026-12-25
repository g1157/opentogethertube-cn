<template>
	<div
		:class="
			cn(
				'ott-row flex flex-wrap',
				noGutters ? 'gap-0' : dense ? 'gap-2' : 'gap-4',
				align === 'center' && 'items-center',
				align === 'start' && 'items-start',
				align === 'end' && 'items-end',
				justify === 'center' && 'justify-center',
				justify === 'space-between' && 'justify-between',
				justify === 'end' && 'justify-end',
			)
		"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	noGutters?: boolean;
	dense?: boolean;
	align?: string;
	justify?: string;
}>();
</script>
