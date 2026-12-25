<template>
	<div
		role="tablist"
		:class="
			cn(
				'ott-tabs flex items-center gap-1 border-b border-[var(--line)] overflow-x-auto',
				grow && '[&>*]:flex-1',
			)
		"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, provide, toRef } from "vue";
import { cn, UiTabsKey } from "./ui-context";

const props = defineProps<{
	modelValue?: unknown;
	grow?: boolean;
	density?: string;
	color?: string;
	bgColor?: string;
	alignTabs?: string;
	sliderColor?: string;
	height?: string | number;
}>();

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();

let nextIndex = 0;
const registeredValues: unknown[] = [];

provide(UiTabsKey, {
	modelValue: toRef(props, "modelValue"),
	setValue(val: unknown) {
		emit("update:modelValue", val);
	},
	register(explicitValue?: unknown) {
		const idx = nextIndex;
		nextIndex += 1;
		const val = explicitValue !== undefined ? explicitValue : idx;
		registeredValues.push(val);
		return val;
	},
});

onMounted(() => {
	if (
		registeredValues.length > 0 &&
		(props.modelValue === undefined || props.modelValue === null || props.modelValue === "")
	) {
		emit("update:modelValue", registeredValues[0]);
	}
});
</script>
