<template>
	<div v-show="isActive" role="tabpanel" class="ott-window-item">
		<slot v-if="hasActivated || eager"></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed, inject, ref, watch } from "vue";
import { UiWindowKey } from "./ui-context";

const props = defineProps<{
	value?: unknown;
	eager?: boolean;
}>();

const win = inject(UiWindowKey, null);
const fallbackIndex = win ? win.register() : 0;
const itemValue = computed(() => (props.value !== undefined ? props.value : fallbackIndex));
const isActive = computed(() => {
	if (!win) {
		return true;
	}
	const cur = win.modelValue.value;
	if (cur === undefined || cur === null || cur === "") {
		return itemValue.value === 0;
	}
	return cur === itemValue.value;
});

const hasActivated = ref(isActive.value);
watch(isActive, active => {
	if (active) {
		hasActivated.value = true;
	}
});
</script>
