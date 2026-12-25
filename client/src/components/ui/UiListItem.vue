<template>
	<component
		:is="tag"
		v-bind="linkBindings"
		:type="tag === 'button' ? 'button' : undefined"
		:disabled="tag === 'button' ? disabled : undefined"
		:aria-disabled="disabled ? 'true' : undefined"
		:class="
			cn(
				'ott-list-item flex w-full items-center gap-2.5 px-3 text-left text-sm transition-colors duration-150',
				density === 'compact' ? 'min-h-[34px] py-1' : 'min-h-[40px] py-2',
				isInteractive &&
					'ott-list-item-clickable cursor-pointer hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ring)]',
				active &&
					'ott-list-item-active bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-[var(--primary)] font-medium',
				disabled && 'pointer-events-none opacity-45',
			)
		"
		:style="itemStyle"
		@click="onClick"
	>
		<slot name="prepend">
			<UiIcon v-if="prependIcon" :icon="prependIcon" size="18" class="shrink-0 opacity-85" />
		</slot>
		<div class="min-w-0 flex-1">
			<slot name="title">
				<div v-if="title" class="truncate font-medium leading-snug">{{ title }}</div>
			</slot>
			<slot name="subtitle">
				<div v-if="subtitle" class="truncate text-xs text-[var(--muted-foreground)]">
					{{ subtitle }}
				</div>
			</slot>
			<slot></slot>
		</div>
		<slot name="append">
			<UiIcon v-if="appendIcon" :icon="appendIcon" size="18" class="shrink-0 opacity-80" />
		</slot>
	</component>
</template>

<script lang="ts" setup>
import { computed, getCurrentInstance } from "vue";
import { RouterLink, type RouteLocationRaw } from "vue-router";
import UiIcon from "./UiIcon.vue";
import { cn, resolveColorVar } from "./ui-context";

const props = defineProps<{
	title?: string;
	subtitle?: string;
	prependIcon?: string;
	appendIcon?: string;
	active?: boolean;
	disabled?: boolean;
	link?: boolean;
	to?: RouteLocationRaw;
	href?: string;
	target?: string;
	rel?: string;
	value?: unknown;
	density?: "compact" | "comfortable" | "default";
	color?: string;
	baseColor?: string;
	lines?: string | number;
	rounded?: string | boolean;
}>();

const emit = defineEmits<{ (e: "click", event: MouseEvent): void }>();
const instance = getCurrentInstance();

const hasClickListener = computed(() => typeof instance?.vnode.props?.onClick === "function");
const isInteractive = computed(() =>
	Boolean(props.to || props.href || props.link || hasClickListener.value),
);

const tag = computed(() => {
	if (props.to) {
		return RouterLink;
	}
	if (props.href) {
		return "a";
	}
	if (isInteractive.value) {
		return "button";
	}
	return "div";
});

const linkBindings = computed(() => {
	if (props.to) {
		return { to: props.to, activeClass: "ott-list-item-active" };
	}
	if (props.href) {
		return { href: props.href, target: props.target, rel: props.rel };
	}
	return {};
});

const itemStyle = computed(() => {
	const col = resolveColorVar(props.active ? props.color : props.baseColor);
	return col ? { color: col } : {};
});

function onClick(event: MouseEvent) {
	if (props.disabled) {
		event.preventDefault();
		return;
	}
	emit("click", event);
}
</script>
