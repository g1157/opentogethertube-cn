<template>
	<Teleport to="body" :disabled="contained">
		<div
			v-if="modelValue"
			v-bind="$attrs"
			:class="
				cn(
					'ott-overlay z-[2300] flex items-center justify-center bg-black/55 backdrop-blur-[2px]',
					contained ? 'absolute inset-0' : 'fixed inset-0',
				)
			"
		>
			<div :class="cn('ott-overlay-content', contentClass)">
				<slot></slot>
			</div>
		</div>
	</Teleport>
</template>

<script lang="ts" setup>
import { cn } from "./ui-context";

defineOptions({ inheritAttrs: false });

withDefaults(
	defineProps<{
		modelValue?: boolean;
		contained?: boolean;
		persistent?: boolean;
		contentClass?: string;
	}>(),
	{
		modelValue: false,
		contained: false,
	},
);
</script>
