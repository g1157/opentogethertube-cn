<template>
	<div
		:data-theme="theme"
		:class="
			cn(
				'ott-theme-provider',
				withBackground && 'bg-[var(--background)] text-[var(--foreground)]',
			)
		"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	theme?: string;
	withBackground?: boolean;
}>();
</script>
