<template>
	<TooltipRoot v-if="$slots.activator" :disabled="disabled">
		<TooltipTrigger as-child>
			<slot name="activator" :props="{}"></slot>
		</TooltipTrigger>
		<TooltipPortal :to="portalTarget">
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
		<Teleport v-if="parentHovered && !disabled" :to="portalTarget">
			<div
				role="tooltip"
				class="ott-tooltip pointer-events-none fixed z-[2600] max-w-xs -translate-x-1/2 rounded-[var(--r-sm)] border border-[var(--line-strong)] bg-[var(--popover)] px-2.5 py-1 text-xs font-medium text-[var(--popover-foreground)] shadow-lg select-none"
				:style="floatingStyle"
			>
				<slot>{{ text }}</slot>
			</div>
		</Teleport>
	</template>
</template>

<script lang="ts" setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from "reka-ui";
import { resolvePortalTarget, UiDefaultsKey } from "./ui-context";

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

const defaults = inject(UiDefaultsKey, null);
const markerEl = ref<HTMLElement | null>(null);
const parentHovered = ref(false);
const floatingStyle = ref<Record<string, string>>({});
let attachedParent: HTMLElement | null = null;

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

const portalTarget = computed(() => {
	const raw =
		props.attach !== undefined && props.attach !== false
			? props.attach
			: (defaults?.value?.UiTooltip?.attach ?? defaults?.value?.VTooltip?.attach ?? false);
	return resolvePortalTarget(raw);
});

function showParentTooltip() {
	if (props.disabled || !attachedParent) {
		return;
	}
	const rect = attachedParent.getBoundingClientRect();
	const cx = rect.left + rect.width / 2;
	if (side.value === "bottom") {
		floatingStyle.value = { left: `${cx}px`, top: `${rect.bottom + 6}px` };
	} else {
		floatingStyle.value = { left: `${cx}px`, top: `${Math.max(4, rect.top - 30)}px` };
	}
	parentHovered.value = true;
}

function hideParentTooltip() {
	parentHovered.value = false;
}

onMounted(() => {
	if (props.activator === "parent" && markerEl.value?.parentElement) {
		attachedParent = markerEl.value.parentElement;
		attachedParent.addEventListener("mouseenter", showParentTooltip);
		attachedParent.addEventListener("mouseleave", hideParentTooltip);
		attachedParent.addEventListener("focusin", showParentTooltip);
		attachedParent.addEventListener("focusout", hideParentTooltip);
	}
});

onBeforeUnmount(() => {
	if (attachedParent) {
		attachedParent.removeEventListener("mouseenter", showParentTooltip);
		attachedParent.removeEventListener("mouseleave", hideParentTooltip);
		attachedParent.removeEventListener("focusin", showParentTooltip);
		attachedParent.removeEventListener("focusout", hideParentTooltip);
		attachedParent = null;
	}
});
</script>
