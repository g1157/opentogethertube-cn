<template>
	<div class="ott-table w-full overflow-x-auto rounded-[var(--r-md)] border border-[var(--line)]">
		<table
			:class="
				cn(
					'w-full border-collapse text-left text-sm [&_th]:border-b [&_th]:border-[var(--line)] [&_th]:font-semibold [&_th]:text-[var(--muted-foreground)] [&_td]:border-b [&_td]:border-[var(--line)]/60',
					density === 'compact'
						? '[&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2'
						: '[&_th]:px-4 [&_th]:py-2.5 [&_td]:px-4 [&_td]:py-2.5',
				)
			"
		>
			<slot></slot>
		</table>
	</div>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineProps<{
	density?: "compact" | "comfortable" | "default";
	fixedHeader?: boolean;
	height?: string | number;
}>();
</script>
