<template>
	<template v-if="modelValue">
		<div
			class="ott-nav-drawer-scrim fixed inset-0 z-[2350] bg-black/55 backdrop-blur-[2px]"
			@click="emit('update:modelValue', false)"
		></div>
		<aside
			v-bind="$attrs"
			:class="
				cn(
					'ott-nav-drawer fixed top-0 bottom-0 z-[2351] flex w-[280px] max-w-[85vw] flex-col overflow-y-auto border-[var(--line)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl outline-none',
					location === 'right' || location === 'end'
						? 'right-0 border-l'
						: 'left-0 border-r',
				)
			"
			data-ott-dialog-active="true"
		>
			<div class="flex-1 overflow-y-auto">
				<slot></slot>
			</div>
			<div v-if="$slots.append" class="shrink-0">
				<slot name="append"></slot>
			</div>
		</aside>
	</template>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineOptions({ inheritAttrs: false });

withDefaults(
	defineProps<{
		modelValue?: boolean;
		temporary?: boolean;
		location?: "left" | "right" | "start" | "end";
		width?: number | string;
	}>(),
	{
		modelValue: false,
		location: "left",
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();
</script>
