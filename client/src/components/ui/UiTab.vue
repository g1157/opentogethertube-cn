<template>
	<button
		type="button"
		role="tab"
		:aria-selected="isSelected"
		:disabled="disabled"
		:class="
			cn(
				'ott-tab relative inline-flex h-10 shrink-0 items-center justify-center gap-1.5 px-3.5 text-sm font-medium transition-colors duration-150 select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-45',
				isSelected
					? 'text-[var(--primary)] after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-[var(--primary)]'
					: 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]',
			)
		"
		@click="onClick"
	>
		<UiIcon v-if="prependIcon" :icon="prependIcon" size="18" />
		<slot></slot>
	</button>
</template>

<script lang="ts" setup>
import { computed, inject } from "vue";
import UiIcon from "./UiIcon.vue";
import { cn, UiTabsKey } from "./ui-context";

const props = defineProps<{
	value?: unknown;
	prependIcon?: string;
	disabled?: boolean;
}>();

const emit = defineEmits<{ (e: "click", event: MouseEvent): void }>();
const tabs = inject(UiTabsKey, null);
const registeredValue = tabs ? tabs.register(props.value) : props.value;
const tabValue = computed(() => (props.value !== undefined ? props.value : registeredValue));

const isSelected = computed(() => (tabs ? tabs.modelValue.value === tabValue.value : false));

function onClick(event: MouseEvent) {
	if (props.disabled) {
		return;
	}
	if (tabs && tabValue.value !== undefined) {
		tabs.setValue(tabValue.value);
	}
	emit("click", event);
}
</script>
