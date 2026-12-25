<template>
	<slot name="activator" :props="activatorProps" :is-active="openState"></slot>
	<Teleport v-if="openState" :to="portalTarget ?? 'body'">
		<div
			:id="menuId"
			ref="contentEl"
			:class="
				cn(
					'ott-menu-content fixed z-[2500] overflow-y-auto rounded-[var(--r-md)] border border-[var(--line-strong)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-[var(--glass-shadow)] outline-none',
					contentClass,
				)
			"
			:style="mergedContentStyle"
			@click="onContentClick"
			@mouseenter="onContentMouseEnter"
			@mouseleave="onContentMouseLeave"
		>
			<slot></slot>
		</div>
	</Teleport>
</template>

<script lang="ts" setup>
import { computed, inject, nextTick, onBeforeUnmount, provide, ref, useId, watch } from "vue";
import { cn, resolvePortalTarget, toCssDimension, UiDefaultsKey, UiMenuKey } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean;
		location?: string;
		offset?: number | string | [number, number];
		maxWidth?: string | number;
		minWidth?: string | number;
		maxHeight?: string | number;
		width?: string | number;
		closeOnContentClick?: boolean;
		attach?: string | boolean | Element | null;
		locationStrategy?: "connected" | "static";
		scrollStrategy?: string;
		disabled?: boolean;
		contentClass?: string;
		openOnHover?: boolean;
		openOnFocus?: boolean;
		openDelay?: number | string;
		closeDelay?: number | string;
		scrim?: boolean;
		origin?: string;
		transition?: string | boolean;
	}>(),
	{
		modelValue: undefined,
		location: "bottom start",
		offset: 6,
		closeOnContentClick: true,
		attach: undefined,
		disabled: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: boolean): void }>();

const defaults = inject(UiDefaultsKey, null);
const internalOpen = ref(false);
const anchorEl = ref<HTMLElement | null>(null);
const contentEl = ref<HTMLElement | null>(null);
const menuId = useId();
const positionStyle = ref<Record<string, string>>({});
let hoverTimer: ReturnType<typeof setTimeout> | null = null;
let resizeObserver: ResizeObserver | null = null;

const openState = computed(() =>
	props.modelValue !== undefined ? Boolean(props.modelValue) : internalOpen.value,
);

function clearHoverTimer() {
	if (hoverTimer !== null) {
		clearTimeout(hoverTimer);
		hoverTimer = null;
	}
}

function setOpen(next: boolean) {
	if (props.disabled && next) {
		return;
	}
	clearHoverTimer();
	internalOpen.value = next;
	emit("update:modelValue", next);
}

function captureAnchor(event?: Event) {
	const el = event?.currentTarget;
	if (el instanceof HTMLElement) {
		anchorEl.value = el;
	}
}

function scheduleHoverOpen(event?: Event) {
	if (!props.openOnHover || props.disabled) {
		return;
	}
	captureAnchor(event);
	clearHoverTimer();
	const delay = Number(props.openDelay ?? 0);
	if (delay > 0) {
		hoverTimer = setTimeout(() => setOpen(true), delay);
	} else {
		setOpen(true);
	}
}

function scheduleHoverClose() {
	if (!props.openOnHover) {
		return;
	}
	clearHoverTimer();
	const delay = Number(props.closeDelay ?? 120);
	if (delay > 0) {
		hoverTimer = setTimeout(() => setOpen(false), delay);
	} else {
		setOpen(false);
	}
}

function onContentMouseEnter() {
	if (props.openOnHover) {
		clearHoverTimer();
	}
}

function onContentMouseLeave() {
	if (props.openOnHover) {
		scheduleHoverClose();
	}
}

const side = computed<"top" | "bottom" | "left" | "right">(() => {
	const loc = (props.location ?? "bottom").toLowerCase();
	if (loc.startsWith("top")) {
		return "top";
	}
	if (loc.startsWith("left") || loc.startsWith("start")) {
		return "left";
	}
	if (loc.startsWith("right") || loc.startsWith("end")) {
		return "right";
	}
	return "bottom";
});

const align = computed<"start" | "center" | "end">(() => {
	const loc = (props.location ?? "").toLowerCase();
	if (loc.includes("end") || loc.includes("right")) {
		return "end";
	}
	if (loc.includes("center")) {
		return "center";
	}
	return "start";
});

const numericOffset = computed(() => {
	if (Array.isArray(props.offset)) {
		return Number(props.offset[0]) || 6;
	}
	return Number(props.offset) || 6;
});

function updateLocation() {
	if (!openState.value || typeof window === "undefined") {
		return;
	}
	const vv = window.visualViewport;
	const vpLeft = vv?.offsetLeft ?? 0;
	const vpTop = vv?.offsetTop ?? 0;
	const vpWidth = vv?.width ?? window.innerWidth;
	const vpHeight = vv?.height ?? window.innerHeight;
	const pad = 12;

	const anchorRect = anchorEl.value?.getBoundingClientRect();
	const contentRect = contentEl.value?.getBoundingClientRect();
	const w = contentRect?.width || Number(props.width) || 240;
	const h = contentRect?.height || 200;

	if (!anchorRect || props.locationStrategy === "static") {
		const left = Math.max(
			vpLeft + pad,
			Math.min(vpLeft + vpWidth - pad - w, vpLeft + (vpWidth - w) / 2),
		);
		const top = Math.max(
			vpTop + pad,
			Math.min(vpTop + vpHeight - pad - h, vpTop + (vpHeight - h) / 2),
		);
		positionStyle.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
		return;
	}

	const offset = numericOffset.value;
	let top = anchorRect.bottom + offset;
	let left = anchorRect.left;

	if (side.value === "top") {
		top = anchorRect.top - offset - h;
		if (top < vpTop + pad && anchorRect.bottom + offset + h <= vpTop + vpHeight - pad) {
			top = anchorRect.bottom + offset;
		}
	} else if (side.value === "bottom") {
		top = anchorRect.bottom + offset;
		if (top + h > vpTop + vpHeight - pad && anchorRect.top - offset - h >= vpTop + pad) {
			top = anchorRect.top - offset - h;
		}
	} else if (side.value === "left") {
		left = anchorRect.left - offset - w;
		top = anchorRect.top;
	} else if (side.value === "right") {
		left = anchorRect.right + offset;
		top = anchorRect.top;
	}

	if (side.value === "top" || side.value === "bottom") {
		if (align.value === "end") {
			left = anchorRect.right - w;
		} else if (align.value === "center") {
			left = anchorRect.left + (anchorRect.width - w) / 2;
		} else {
			left = anchorRect.left;
		}
	}

	const clampedLeft = Math.max(vpLeft + pad, Math.min(vpLeft + vpWidth - pad - w, left));
	const clampedTop = Math.max(vpTop + pad, Math.min(vpTop + vpHeight - pad - h, top));
	positionStyle.value = {
		left: `${Math.round(clampedLeft)}px`,
		top: `${Math.round(clampedTop)}px`,
	};
}

function onDocumentPointerDown(event: PointerEvent) {
	const target = event.target as Node | null;
	if (!target) {
		return;
	}
	if (contentEl.value?.contains(target) || anchorEl.value?.contains(target)) {
		return;
	}
	setOpen(false);
}

function onDocumentKeyDown(event: KeyboardEvent) {
	if (event.key === "Escape") {
		setOpen(false);
	}
}

function attachListeners() {
	if (typeof window === "undefined") {
		return;
	}
	document.addEventListener("pointerdown", onDocumentPointerDown, true);
	document.addEventListener("keydown", onDocumentKeyDown);
	window.addEventListener("resize", updateLocation);
	window.visualViewport?.addEventListener("resize", updateLocation);
	window.visualViewport?.addEventListener("scroll", updateLocation);
	if (typeof ResizeObserver !== "undefined" && contentEl.value) {
		resizeObserver?.disconnect();
		resizeObserver = new ResizeObserver(() => updateLocation());
		resizeObserver.observe(contentEl.value);
	}
}

function detachListeners() {
	if (typeof window === "undefined") {
		return;
	}
	document.removeEventListener("pointerdown", onDocumentPointerDown, true);
	document.removeEventListener("keydown", onDocumentKeyDown);
	window.removeEventListener("resize", updateLocation);
	window.visualViewport?.removeEventListener("resize", updateLocation);
	window.visualViewport?.removeEventListener("scroll", updateLocation);
	resizeObserver?.disconnect();
	resizeObserver = null;
}

watch(
	openState,
	async open => {
		if (open) {
			await nextTick();
			updateLocation();
			attachListeners();
		} else {
			detachListeners();
		}
	},
	{ immediate: true },
);

onBeforeUnmount(() => {
	clearHoverTimer();
	detachListeners();
});

const activatorProps = computed(() => {
	const base: Record<string, unknown> = {
		"ref": (el: unknown) => {
			const dom =
				el && typeof el === "object" && "$el" in el ? (el as { $el?: unknown }).$el : el;
			if (dom instanceof HTMLElement) {
				anchorEl.value = dom;
			}
		},
		"aria-expanded": String(openState.value),
		"aria-haspopup": "menu" as const,
		"aria-controls": openState.value ? menuId : undefined,
		"onClick": (event?: Event) => {
			if (props.disabled) {
				event?.preventDefault();
				return;
			}
			captureAnchor(event);
			setOpen(!openState.value);
		},
	};
	if (props.openOnHover) {
		base.onMouseenter = (event?: Event) => scheduleHoverOpen(event);
		base.onMouseleave = () => scheduleHoverClose();
	}
	return base;
});

const portalTarget = computed(() => {
	const raw =
		props.attach !== undefined && props.attach !== false
			? props.attach
			: (defaults?.value?.UiMenu?.attach ?? defaults?.value?.VMenu?.attach ?? false);
	return resolvePortalTarget(raw);
});

const mergedContentStyle = computed(() => {
	const style: Record<string, string> = { ...positionStyle.value };
	const mw = toCssDimension(props.maxWidth);
	const minW = toCssDimension(props.minWidth);
	const mh = toCssDimension(props.maxHeight);
	const w = toCssDimension(props.width);
	if (mw) {
		style.maxWidth = mw;
	}
	if (minW) {
		style.minWidth = minW;
	}
	if (mh) {
		style.maxHeight = mh;
	}
	if (w) {
		style.width = w;
	}
	return style;
});

const closeOnContentClickRef = computed(() => props.closeOnContentClick !== false);

provide(UiMenuKey, {
	close: () => setOpen(false),
	closeOnContentClick: closeOnContentClickRef,
});

function onContentClick(event: MouseEvent) {
	if (!closeOnContentClickRef.value) {
		return;
	}
	const target = event.target as HTMLElement | null;
	if (!target) {
		return;
	}
	if (target.closest("input, textarea, select, [role='slider'], [role='switch']")) {
		return;
	}
	if (target.closest("a, button, [role='menuitem'], [role='option'], .ott-list-item-clickable")) {
		setOpen(false);
	}
}

defineExpose({
	updateLocation,
});
</script>
