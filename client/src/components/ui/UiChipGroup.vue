<template>
	<div :class="cn('ott-chip-group flex items-center gap-1.5', column && 'flex-wrap')">
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { provide, toRef } from "vue";
import { cn, UiChipGroupKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: unknown;
		multiple?: boolean;
		mandatory?: boolean;
		column?: boolean;
	}>(),
	{
		multiple: false,
		mandatory: false,
		column: true,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();

provide(UiChipGroupKey, {
	modelValue: toRef(props, "modelValue"),
	multiple: toRef(props, "multiple"),
	mandatory: toRef(props, "mandatory"),
	toggle(val: unknown) {
		if (props.multiple) {
			const cur = Array.isArray(props.modelValue) ? [...props.modelValue] : [];
			const idx = cur.indexOf(val);
			if (idx === -1) {
				cur.push(val);
			} else if (!props.mandatory || cur.length > 1) {
				cur.splice(idx, 1);
			}
			emit("update:modelValue", cur);
		} else if (props.modelValue === val) {
			if (!props.mandatory) {
				emit("update:modelValue", undefined);
			}
		} else {
			emit("update:modelValue", val);
		}
	},
});
</script>
