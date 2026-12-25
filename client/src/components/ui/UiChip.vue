<template>
	<component
		:is="isClickable ? 'button' : 'span'"
		:type="isClickable ? 'button' : undefined"
		:disabled="isClickable ? disabled : undefined"
		:class="
			cn(
				'ott-chip inline-flex items-center gap-1 rounded-full border font-medium transition-colors duration-150 select-none',
				size === 'x-small' && 'h-5 px-2 text-[11px]',
				size === 'small' && 'h-6 px-2.5 text-xs',
				(!size || size === 'default') && 'h-7 px-3 text-xs',
				size === 'large' && 'h-8 px-3.5 text-sm',
				label && 'rounded-[var(--r-sm)]',
				isClickable && 'cursor-pointer hover:brightness-110',
				disabled && 'pointer-events-none opacity-45',
			)
		"
		:style="chipStyle"
		@click="onClick"
	>
		<UiIcon v-if="prependIcon" :icon="prependIcon" size="14" />
		<slot></slot>
		<UiIcon v-if="appendIcon" :icon="appendIcon" size="14" />
		<button
			v-if="closable"
			type="button"
			class="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full opacity-75 hover:opacity-100"
			aria-label="Remove"
			@click.stop="emit('click:close')"
		>
			<UiIcon :icon="mdiClose" size="12" />
		</button>
	</component>
</template>

<script lang="ts" setup>
import { computed, inject, useAttrs } from "vue";
import { mdiClose } from "@mdi/js";
import UiIcon from "./UiIcon.vue";
import { cn, resolveColorVar, resolveForegroundVar, UiChipGroupKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		color?: string;
		variant?: "flat" | "elevated" | "tonal" | "outlined" | "text" | "plain";
		size?: "x-small" | "small" | "default" | "large";
		prependIcon?: string;
		appendIcon?: string;
		closable?: boolean;
		disabled?: boolean;
		label?: boolean;
		value?: unknown;
		filter?: boolean;
		pill?: boolean;
		density?: string;
	}>(),
	{
		variant: "tonal",
	},
);

const emit = defineEmits<{
	(e: "click", event: MouseEvent): void;
	(e: "click:close"): void;
}>();

const attrs = useAttrs();
const group = inject(UiChipGroupKey, null);

const isSelected = computed(() => {
	if (!group || props.value === undefined) {
		return false;
	}
	const cur = group.modelValue.value;
	return Array.isArray(cur) ? cur.includes(props.value) : cur === props.value;
});

const isClickable = computed(() => Boolean(group || typeof attrs.onClick === "function"));

const chipStyle = computed(() => {
	const col = resolveColorVar(props.color ?? (isSelected.value ? "primary" : undefined));
	if (!col) {
		return {
			borderColor: "var(--line)",
			backgroundColor: "var(--surface-2)",
			color: "var(--foreground)",
		};
	}
	if (props.variant === "outlined") {
		return {
			borderColor: `color-mix(in srgb, ${col} 55%, transparent)`,
			backgroundColor: "transparent",
			color: col,
		};
	}
	if (props.variant === "flat" || props.variant === "elevated") {
		return {
			borderColor: col,
			backgroundColor: col,
			color: resolveForegroundVar(props.color),
		};
	}
	return {
		borderColor: `color-mix(in srgb, ${col} 35%, transparent)`,
		backgroundColor: `color-mix(in srgb, ${col} 16%, transparent)`,
		color: col,
	};
});

function onClick(event: MouseEvent) {
	if (props.disabled) {
		return;
	}
	if (group && props.value !== undefined) {
		group.toggle(props.value);
	}
	emit("click", event);
}
</script>
