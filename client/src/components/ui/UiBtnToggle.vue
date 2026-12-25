<template>
	<div
		role="group"
		:class="
			cn(
				'ott-btn-toggle inline-flex flex-wrap items-center gap-1 rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--surface-2)] p-0.5',
				divided && 'divide-x divide-[var(--line)]',
			)
		"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { provide, toRef } from "vue";
import { cn, UiBtnToggleKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: unknown;
		mandatory?: boolean | "force";
		multiple?: boolean;
		disabled?: boolean;
		divided?: boolean;
		density?: string;
		variant?: string;
		color?: string;
	}>(),
	{
		mandatory: false,
		multiple: false,
		disabled: false,
		divided: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();

const isMandatory = toRef(() => Boolean(props.mandatory));

provide(UiBtnToggleKey, {
	modelValue: toRef(props, "modelValue"),
	mandatory: isMandatory,
	multiple: toRef(props, "multiple"),
	disabled: toRef(props, "disabled"),
	density: toRef(props, "density"),
	variant: toRef(props, "variant"),
	color: toRef(props, "color"),
	toggle(val: unknown) {
		if (props.disabled) {
			return;
		}
		if (props.multiple) {
			const cur = Array.isArray(props.modelValue) ? [...props.modelValue] : [];
			const idx = cur.indexOf(val);
			if (idx === -1) {
				cur.push(val);
			} else if (!isMandatory.value || cur.length > 1) {
				cur.splice(idx, 1);
			}
			emit("update:modelValue", cur);
		} else if (props.modelValue === val) {
			if (!isMandatory.value) {
				emit("update:modelValue", undefined);
			}
		} else {
			emit("update:modelValue", val);
		}
	},
});
</script>
