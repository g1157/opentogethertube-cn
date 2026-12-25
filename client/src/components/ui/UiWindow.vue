<template>
	<div class="ott-window">
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { provide, toRef } from "vue";
import { UiWindowKey } from "./ui-context";

const props = defineProps<{
	modelValue?: unknown;
	touch?: boolean;
}>();

let nextIndex = 0;

provide(UiWindowKey, {
	modelValue: toRef(props, "modelValue"),
	register() {
		const idx = nextIndex;
		nextIndex += 1;
		return idx;
	},
});
</script>
