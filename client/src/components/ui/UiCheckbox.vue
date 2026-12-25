<template>
	<div :class="cn('ott-checkbox flex flex-col gap-1', !hideDetails && 'pb-1.5')">
		<label
			:class="
				cn(
					'inline-flex items-center gap-2 select-none',
					disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
				)
			"
		>
			<input
				type="checkbox"
				class="peer sr-only"
				:checked="checkedState === true"
				:indeterminate.prop="checkedState === 'indeterminate'"
				:disabled="disabled || readonly"
				@change="onNativeChange"
			/>
			<span
				aria-hidden="true"
				:class="
					cn(
						'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-[var(--line-strong)] bg-[var(--surface-2)] transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--ring)]',
						checkedState === true &&
							'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]',
						checkedState === 'indeterminate' &&
							'border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)]',
					)
				"
			>
				<svg
					v-if="checkedState === 'indeterminate'"
					viewBox="0 0 16 16"
					class="h-3 w-3"
					fill="currentColor"
				>
					<rect x="3" y="7" width="10" height="2" rx="1" />
				</svg>
				<svg
					v-else-if="checkedState === true"
					viewBox="0 0 16 16"
					class="h-3 w-3"
					fill="none"
					stroke="currentColor"
					stroke-width="2.2"
				>
					<path
						d="M3.5 8.5L6.5 11.5L12.5 4.5"
						stroke-linecap="round"
						stroke-linejoin="round"
					/>
				</svg>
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
import { computed } from "vue";
import { cn } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean | unknown[];
		value?: unknown;
		label?: string;
		color?: string;
		disabled?: boolean;
		readonly?: boolean;
		indeterminate?: boolean;
		density?: string;
		hideDetails?: boolean | "auto";
		hint?: string;
	}>(),
	{
		modelValue: false,
		disabled: false,
		readonly: false,
		indeterminate: false,
		hideDetails: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();

const checkedState = computed<boolean | "indeterminate">(() => {
	if (props.indeterminate) {
		return "indeterminate";
	}
	if (Array.isArray(props.modelValue)) {
		return props.modelValue.includes(props.value);
	}
	return Boolean(props.modelValue);
});

function onNativeChange(event: Event) {
	if (props.disabled || props.readonly) {
		return;
	}
	const checked = (event.target as HTMLInputElement).checked;
	if (Array.isArray(props.modelValue)) {
		const copy = [...props.modelValue];
		const idx = copy.indexOf(props.value);
		if (checked && idx === -1) {
			copy.push(props.value);
		} else if (!checked && idx !== -1) {
			copy.splice(idx, 1);
		}
		emit("update:modelValue", copy);
	} else {
		emit("update:modelValue", checked);
	}
}
</script>
