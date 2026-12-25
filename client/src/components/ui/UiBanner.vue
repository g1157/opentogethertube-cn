<template>
	<div
		:class="
			cn(
				'ott-banner flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--card)] px-4 py-3 text-sm text-[var(--card-foreground)]',
				sticky && 'sticky top-0 z-20',
			)
		"
		:style="bannerStyle"
	>
		<div class="flex min-w-0 flex-1 items-center gap-2.5">
			<UiIcon v-if="icon" :icon="icon" size="20" class="shrink-0" />
			<slot name="text">
				<slot></slot>
			</slot>
		</div>
		<div v-if="$slots.actions" class="flex shrink-0 items-center gap-2">
			<slot name="actions"></slot>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import UiIcon from "./UiIcon.vue";
import { cn, resolveColorVar } from "./ui-context";

const props = defineProps<{
	color?: string;
	icon?: string;
	lines?: string;
	sticky?: boolean;
	density?: string;
	bgColor?: string;
}>();

const bannerStyle = computed(() => {
	const col = resolveColorVar(props.color);
	if (!col) {
		return {};
	}
	return {
		borderColor: `color-mix(in srgb, ${col} 40%, transparent)`,
		backgroundColor: `color-mix(in srgb, ${col} 10%, var(--card))`,
	};
});
</script>
