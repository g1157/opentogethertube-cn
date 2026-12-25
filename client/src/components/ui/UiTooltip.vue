<template>
	<TooltipRoot v-if="$slots.activator" :disabled="disabled">
		<TooltipTrigger as-child>
			<slot name="activator" :props="{}"></slot>
		</TooltipTrigger>
		<TooltipPortal :to="portalTarget ?? 'body'">
			<TooltipContent
				v-if="!disabled"
				:side="side"
				:side-offset="6"
				class="ott-tooltip z-[2600] max-w-xs rounded-[var(--r-sm)] border border-[var(--line-strong)] bg-[var(--popover)] px-2.5 py-1 text-xs font-medium text-[var(--popover-foreground)] shadow-lg select-none"
			>
				<slot>{{ text }}</slot>
			</TooltipContent>
		</TooltipPortal>
	</TooltipRoot>
	<template v-else>
		<span ref="markerEl" class="hidden" aria-hidden="true"></span>
		<Teleport v-if="isParentVisible" :to="portalTarget ?? 'body'">
			<div role="tooltip" :class="floatingClasses" :style="floatingStyle">
				<slot>{{ text }}</slot>
			</div>
		</Teleport>
	</template>
</template>

<script lang="ts" setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from "reka-ui";
import { cn, resolvePortalTarget, UiDefaultsKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		text?: string;
		location?: string;
		disabled?: boolean;
		activator?: string;
		attach?: string | boolean | Element | null;
		openDelay?: number | string;
	}>(),
	{
		modelValue: undefined,
		attach: undefined,
		location: "top",
		disabled: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();

const defaults = inject(UiDefaultsKey, null);
const markerEl = ref<HTMLElement | null>(null);
const parentHovered = ref(false);
const floatingStyle = ref<Record<string, string>>({});
let attachedParent: HTMLElement | null = null;

const isParentVisible = computed(
	() =>
		!props.disabled &&
		(props.modelValue !== undefined ? Boolean(props.modelValue) : parentHovered.value),
);

const side = computed<"top" | "bottom" | "left" | "right">(() => {
	const loc = (props.location ?? "top").toLowerCase();
	if (loc.startsWith("bottom")) {
		return "bottom";
	}
	if (loc.startsWith("left") || loc.startsWith("start")) {
		return "left";
	}
	if (loc.startsWith("right") || loc.startsWith("end")) {
		return "right";
	}
	return "top";
});

const floatingClasses = computed(() =>
	cn(
		"ott-tooltip pointer-events-none fixed z-[2600] max-w-xs whitespace-nowrap rounded-[var(--r-sm)] border border-[var(--line-strong)] bg-[var(--popover)] px-2.5 py-1 text-xs font-medium text-[var(--popover-foreground)] shadow-lg select-none",
		side.value === "top" && "-translate-x-1/2 -translate-y-full",
		side.value === "bottom" && "-translate-x-1/2",
		side.value === "left" && "-translate-x-full -translate-y-1/2",
		side.value === "right" && "-translate-y-1/2",
	),
);

const portalTarget = computed(() => {
	const raw =
		props.attach !== undefined && props.attach !== false
			? props.attach
			: (defaults?.value?.UiTooltip?.attach ?? defaults?.value?.VTooltip?.attach ?? false);
	return resolvePortalTarget(raw);
});

function setParentOpen(next: boolean) {
	parentHovered.value = next;
	if (props.modelValue !== undefined && props.modelValue !== next) {
		emit("update:modelValue", next);
	}
}

function showParentTooltip() {
	if (props.disabled || !attachedParent) {
		return;
	}
	const rect = attachedParent.getBoundingClientRect();
	const cx = rect.left + rect.width / 2;
	const cy = rect.top + rect.height / 2;
	if (side.value === "bottom") {
		floatingStyle.value = {
			left: `${Math.round(cx)}px`,
			top: `${Math.round(rect.bottom + 6)}px`,
		};
	} else if (side.value === "left") {
		floatingStyle.value = {
			left: `${Math.round(rect.left - 8)}px`,
			top: `${Math.round(cy)}px`,
		};
	} else if (side.value === "right") {
		floatingStyle.value = {
			left: `${Math.round(rect.right + 8)}px`,
			top: `${Math.round(cy)}px`,
		};
	} else {
		floatingStyle.value = {
			left: `${Math.round(cx)}px`,
			top: `${Math.round(Math.max(8, rect.top - 6))}px`,
		};
	}
	setParentOpen(true);
}

function hideParentTooltip() {
	setParentOpen(false);
}

watch(
	() => props.disabled,
	disabled => {
		if (disabled) {
			hideParentTooltip();
		}
	},
);

onMounted(() => {
	if (props.activator === "parent" && markerEl.value?.parentElement) {
		attachedParent = markerEl.value.parentElement;
		attachedParent.addEventListener("mouseenter", showParentTooltip);
		attachedParent.addEventListener("mouseleave", hideParentTooltip);
		attachedParent.addEventListener("focusin", showParentTooltip);
		attachedParent.addEventListener("focusout", hideParentTooltip);
		attachedParent.addEventListener("pointerdown", hideParentTooltip);
	}
});

onBeforeUnmount(() => {
	if (attachedParent) {
		attachedParent.removeEventListener("mouseenter", showParentTooltip);
		attachedParent.removeEventListener("mouseleave", hideParentTooltip);
		attachedParent.removeEventListener("focusin", showParentTooltip);
		attachedParent.removeEventListener("focusout", hideParentTooltip);
		attachedParent.removeEventListener("pointerdown", hideParentTooltip);
		attachedParent = null;
	}
});
</script>
