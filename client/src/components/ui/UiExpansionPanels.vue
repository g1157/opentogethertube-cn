<template>
	<div class="ott-expansion-panels flex flex-col gap-2">
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed, provide, ref } from "vue";
import { UiExpansionKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: unknown;
		multiple?: boolean;
		variant?: string;
	}>(),
	{
		multiple: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();
const internalOpen = ref<unknown[]>([]);

const openValues = computed(() => {
	if (props.modelValue === undefined) {
		return internalOpen.value;
	}
	return Array.isArray(props.modelValue)
		? props.modelValue
		: props.modelValue !== null
			? [props.modelValue]
			: [];
});

provide(UiExpansionKey, {
	openValues,
	multiple: computed(() => props.multiple),
	toggle(val: unknown) {
		const cur = [...openValues.value];
		const idx = cur.indexOf(val);
		let next: unknown[];
		if (idx !== -1) {
			cur.splice(idx, 1);
			next = cur;
		} else if (props.multiple) {
			next = [...cur, val];
		} else {
			next = [val];
		}
		internalOpen.value = next;
		emit("update:modelValue", props.multiple ? next : next[0]);
	},
});
</script>
