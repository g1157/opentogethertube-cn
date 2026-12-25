<template>
	<TooltipProvider :delay-duration="220">
		<div
			class="ott-app-root flex min-h-dvh flex-col bg-[var(--background)] text-[var(--foreground)]"
		>
			<slot></slot>
		</div>
	</TooltipProvider>
</template>

<script lang="ts" setup>
import { TooltipProvider } from "reka-ui";
</script>
