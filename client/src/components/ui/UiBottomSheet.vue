<template>
	<DialogRoot :open="isOpen" @update:open="onOpenChange">
		<DialogPortal :to="portalTarget ?? 'body'">
			<DialogOverlay
				v-if="scrim !== false"
				class="ott-dialog-scrim fixed inset-0 z-[2400] bg-black/60 backdrop-blur-[2px]"
			/>
			<div
				v-if="isOpen"
				class="ott-bottom-sheet-wrapper fixed inset-0 z-[2401] flex items-end justify-center"
				data-ott-dialog-active="true"
			>
				<DialogContent
					:aria-describedby="undefined"
					:class="
						cn(
							'ott-bottom-sheet-content max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-t-[var(--r-lg)] border-t border-[var(--line)] bg-[var(--card)] text-[var(--card-foreground)] shadow-2xl outline-none',
							contentClass,
						)
					"
				>
					<VisuallyHidden as-child>
						<DialogTitle>Sheet</DialogTitle>
					</VisuallyHidden>
					<slot></slot>
				</DialogContent>
			</div>
		</DialogPortal>
	</DialogRoot>
</template>

<script lang="ts" setup>
import { computed, inject } from "vue";
import {
	DialogContent,
	DialogOverlay,
	DialogPortal,
	DialogRoot,
	DialogTitle,
	VisuallyHidden,
} from "reka-ui";
import { cn, resolvePortalTarget, UiDefaultsKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		scrim?: boolean | string;
		attach?: string | boolean | Element | null;
		contentClass?: string;
		inset?: boolean;
	}>(),
	{
		modelValue: false,
		attach: undefined,
		scrim: true,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();
const defaults = inject(UiDefaultsKey, null);
const isOpen = computed(() => Boolean(props.modelValue));

const portalTarget = computed(() => {
	const raw =
		props.attach !== undefined && props.attach !== false
			? props.attach
			: (defaults?.value?.UiDialog?.attach ?? defaults?.value?.VDialog?.attach ?? false);
	return resolvePortalTarget(raw);
});

function onOpenChange(next: boolean) {
	emit("update:modelValue", next);
}
</script>
