<template>
	<div :class="cn('ott-switch flex flex-col gap-1', !hideDetails && 'pb-2')">
		<label
			:class="
				cn(
					'inline-flex items-center gap-2.5 select-none',
					disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
				)
			"
		>
			<input
				:id="inputId"
				type="checkbox"
				role="switch"
				class="peer sr-only"
				:checked="Boolean(modelValue)"
				:aria-checked="String(Boolean(modelValue))"
				:disabled="disabled || readonly"
				@change="onNativeChange"
			/>
			<span
				aria-hidden="true"
				:class="
					cn(
						'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-[var(--line-strong)] transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ring)]',
						modelValue
							? 'bg-[var(--primary)] border-[var(--primary)]'
							: 'bg-[var(--surface-3)]',
					)
				"
				:style="trackStyle"
			>
				<span
					:class="
						cn(
							'pointer-events-none block h-3.5 w-3.5 rounded-full bg-[var(--foreground)] shadow transition-transform duration-150',
							modelValue
								? 'translate-x-[18px] bg-[var(--primary-foreground)]'
								: 'translate-x-[2px]',
						)
					"
				></span>
			</span>
			<span v-if="label || $slots.label" class="text-sm text-[var(--foreground)]">
				<slot name="label">{{ label }}</slot>
			</span>
		</label>
		<p v-if="!hideDetails && hint" class="m-0 text-xs text-[var(--muted-foreground)]">
			{{ hint }}
		</p>
	</div>
</template>

<script lang="ts" setup>
import { computed, useId } from "vue";
import { cn, resolveColorVar } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		label?: string;
		color?: string;
		disabled?: boolean;
		readonly?: boolean;
		inset?: boolean;
		density?: string;
		hideDetails?: boolean | "auto";
		hint?: string;
		persistentHint?: boolean;
		id?: string;
	}>(),
	{
		modelValue: false,
		disabled: false,
		readonly: false,
		hideDetails: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();
const fallbackId = useId();
const inputId = computed(() => props.id ?? fallbackId);

const trackStyle = computed(() => {
	if (!props.modelValue || !props.color) {
		return {};
	}
	const col = resolveColorVar(props.color);
	return col ? { backgroundColor: col, borderColor: col } : {};
});

function onNativeChange(event: Event) {
	if (props.disabled || props.readonly) {
		return;
	}
	emit("update:modelValue", (event.target as HTMLInputElement).checked);
}
</script>
