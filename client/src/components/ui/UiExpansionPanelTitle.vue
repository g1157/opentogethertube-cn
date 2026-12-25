<template>
	<button
		type="button"
		:aria-expanded="panel?.isOpen.value"
		class="ott-expansion-panel-title flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] cursor-pointer"
		@click="panel?.toggle()"
	>
		<span class="min-w-0 flex-1"><slot></slot></span>
		<UiIcon
			:icon="mdiChevronDown"
			size="18"
			:class="
				cn(
					'shrink-0 text-[var(--muted-foreground)] transition-transform',
					panel?.isOpen.value && 'rotate-180',
				)
			"
		/>
	</button>
</template>

<script lang="ts" setup>
import { inject, type ComputedRef } from "vue";
import { mdiChevronDown } from "@mdi/js";
import UiIcon from "./UiIcon.vue";
import { cn } from "./ui-context";

const panel = inject<{ isOpen: ComputedRef<boolean>; toggle: () => void } | null>(
	"ott-expansion-panel",
	null,
);
</script>
