<template>
	<div
		class="ott-expansion-panel overflow-hidden rounded-[var(--r-md)] border border-[var(--line)] bg-[var(--card)]"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { computed, inject, provide, useId } from "vue";
import { UiExpansionKey } from "./ui-context";

const props = defineProps<{
	value?: unknown;
	title?: string;
}>();

const fallbackId = useId();
const panelKey = computed(() => props.value ?? fallbackId);
const expansion = inject(UiExpansionKey, null);
const isOpen = computed(() => expansion?.openValues.value.includes(panelKey.value) ?? false);

provide("ott-expansion-panel", {
	isOpen,
	toggle: () => expansion?.toggle(panelKey.value),
});
</script>
