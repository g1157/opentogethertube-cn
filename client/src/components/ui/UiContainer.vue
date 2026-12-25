<template>
	<div :class="cn('ott-container mx-auto w-full px-4', !fluid && 'max-w-[1280px]')">
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	fluid?: boolean;
}>();
</script>
