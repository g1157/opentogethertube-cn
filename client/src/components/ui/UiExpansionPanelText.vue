<template>
	<div
		v-if="panel?.isOpen.value"
		class="ott-expansion-panel-text border-t border-[var(--line)] px-4 py-3 text-sm"
	>
		<slot></slot>
	</div>
</template>

<script lang="ts" setup>
import { inject, type ComputedRef } from "vue";

const panel = inject<{ isOpen: ComputedRef<boolean>; toggle: () => void } | null>(
	"ott-expansion-panel",
	null,
);
</script>
