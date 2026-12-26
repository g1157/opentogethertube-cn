<template>
	<DialogRoot :open="isOpen" @update:open="onOpenChange">
		<slot name="activator" :props="activatorProps" :is-active="isOpen"></slot>
		<DialogPortal :to="portalTarget ?? 'body'" :disabled="portalDisabled">
			<DialogOverlay
				v-if="showScrim"
				class="ott-dialog-scrim fixed inset-0 z-[2400] bg-black/60 backdrop-blur-[2px]"
			/>
			<div
				v-if="isOpen"
				class="ott-dialog-wrapper fixed inset-0 z-[2401] flex items-center justify-center p-4"
				:class="[fullscreen && 'p-0', isOpen && 'ott-dialog-active']"
				data-ott-dialog-active="true"
			>
				<DialogContent
					v-bind="$attrs"
					:aria-describedby="undefined"
					:aria-label="ariaLabel"
					:class="
						cn(
							'ott-dialog-content relative flex max-h-[90dvh] w-full flex-col outline-none',
							fullscreen && 'h-full max-h-none max-w-none rounded-none',
							scrollable && 'ott-dialog-scrollable overflow-hidden',
							contentClass,
						)
					"
					:style="contentStyle"
					@pointer-down-outside="onInteractOutside"
					@escape-key-down="onEscapeKeyDown"
					@open-auto-focus.prevent="onAutoFocus"
				>
					<VisuallyHidden as-child>
						<DialogTitle>{{ ariaLabel || "Dialog" }}</DialogTitle>
					</VisuallyHidden>
					<slot></slot>
				</DialogContent>
			</div>
		</DialogPortal>
	</DialogRoot>
</template>

<script lang="ts" setup>
import { computed, inject, nextTick, ref, watch } from "vue";
import {
	DialogContent,
	DialogOverlay,
	DialogPortal,
	DialogRoot,
	DialogTitle,
	VisuallyHidden,
} from "reka-ui";
import { cn, resolvePortalTarget, toCssDimension, UiDefaultsKey } from "./ui-context";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		maxWidth?: string | number;
		width?: string | number;
		fullscreen?: boolean;
		scrollable?: boolean;
		persistent?: boolean;
		scrim?: boolean | string;
		attach?: string | boolean | Element | null;
		contentClass?: string;
		retainFocus?: boolean;
		noClickAnimation?: boolean;
		ariaLabel?: string;
	}>(),
	{
		modelValue: undefined,
		attach: undefined,
		scrim: true,
		fullscreen: false,
		scrollable: false,
		persistent: false,
	},
);

const emit = defineEmits<{
	(e: "update:modelValue", value: boolean): void;
	(e: "after-enter"): void;
	(e: "after-leave"): void;
}>();

const defaults = inject(UiDefaultsKey, null);
const internalOpen = ref(false);

const isOpen = computed(() =>
	props.modelValue !== undefined ? Boolean(props.modelValue) : internalOpen.value,
);

function setOpen(next: boolean) {
	internalOpen.value = next;
	emit("update:modelValue", next);
}

const activatorProps = computed(() => ({
	onClick: () => setOpen(true),
}));

const effectiveAttach = computed(() => {
	if (props.attach !== undefined && props.attach !== false) {
		return props.attach;
	}
	return defaults?.value?.UiDialog?.attach ?? defaults?.value?.VDialog?.attach ?? false;
});

const portalTarget = computed(() => resolvePortalTarget(effectiveAttach.value));
const portalDisabled = computed(() => false);

const showScrim = computed(() => {
	const defaultScrim = defaults?.value?.UiDialog?.scrim ?? defaults?.value?.VDialog?.scrim;
	if (props.scrim === false || defaultScrim === false) {
		return false;
	}
	return true;
});

const contentStyle = computed(() => {
	if (props.fullscreen) {
		return {};
	}
	const style: Record<string, string> = {};
	const mw = toCssDimension(props.maxWidth);
	const w = toCssDimension(props.width);
	if (mw) {
		style.maxWidth = mw;
	} else if (!w) {
		style.maxWidth = "560px";
	}
	if (w) {
		style.width = w;
	}
	return style;
});

function onOpenChange(next: boolean) {
	if (!next && props.persistent) {
		return;
	}
	setOpen(next);
}

function onInteractOutside(event: Event) {
	if (props.persistent) {
		event.preventDefault();
	}
}

function onEscapeKeyDown(event: KeyboardEvent) {
	if (props.persistent) {
		event.preventDefault();
	}
}

function onAutoFocus() {
	// Keep focus deterministic; callers using @after-enter focus their own primary input.
}

watch(isOpen, async open => {
	await nextTick();
	if (open) {
		emit("after-enter");
	} else {
		emit("after-leave");
	}
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: dialog content teleports outside component scope -->
<style>
.ott-dialog-scrollable > .ott-card {
	display: flex;
	flex-direction: column;
	min-height: 0;
	max-height: 100%;
	overflow: hidden;
}

.ott-dialog-scrollable > .ott-card > .ott-card-title,
.ott-dialog-scrollable > .ott-card > .ott-dialog-header,
.ott-dialog-scrollable > .ott-card > .ott-card-actions {
	flex-shrink: 0;
}

.ott-dialog-scrollable > .ott-card > .ott-card-text {
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
	overscroll-behavior: contain;
	-webkit-overflow-scrolling: touch;
}
</style>
