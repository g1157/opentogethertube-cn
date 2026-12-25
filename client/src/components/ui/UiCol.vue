<template>
	<div :class="cn('ott-col min-w-0 flex-1', cols === 'auto' && 'flex-none')">
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	cols?: string | number;
	sm?: string | number;
	md?: string | number;
	lg?: string | number;
	xl?: string | number;
}>();
</script>
