<template>
	<component
		:is="tag"
		v-bind="linkBindings"
		:type="tag === 'button' ? type : undefined"
		:disabled="tag === 'button' ? isDisabled : undefined"
		:aria-disabled="tag !== 'button' && isDisabled ? 'true' : undefined"
		:aria-pressed="btnToggle ? String(isToggleActive) : undefined"
		:aria-busy="loading ? 'true' : undefined"
		:class="buttonClasses"
		:style="buttonStyle"
		@click="onClick"
	>
		<span
			v-if="loading"
			class="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
			aria-hidden="true"
		></span>
		<template v-else>
			<slot name="prepend">
				<UiIcon v-if="prependIcon" :icon="prependIcon" :size="iconPixelSize" />
			</slot>
			<UiIcon
				v-if="typeof icon === 'string' && icon.length > 0"
				:icon="icon"
				:size="iconPixelSize"
			/>
			<slot></slot>
			<slot name="append">
				<UiIcon v-if="appendIcon" :icon="appendIcon" :size="iconPixelSize" />
			</slot>
		</template>
	</component>
</template>

<script lang="ts" setup>
import { computed, inject } from "vue";
import { RouterLink, type RouteLocationRaw } from "vue-router";
import UiIcon from "./UiIcon.vue";
import {
	cn,
	resolveColorVar,
	resolveForegroundVar,
	toCssDimension,
	UiBtnToggleKey,
} from "./ui-context";

const props = withDefaults(
	defineProps<{
		variant?: "flat" | "elevated" | "tonal" | "outlined" | "text" | "plain";
		color?: string;
		size?: "x-small" | "small" | "default" | "large" | "x-large" | string | number;
		density?: "compact" | "comfortable" | "default";
		icon?: boolean | string;
		prependIcon?: string;
		appendIcon?: string;
		loading?: boolean;
		disabled?: boolean;
		block?: boolean;
		rounded?: boolean | string | number;
		active?: boolean;
		value?: unknown;
		to?: RouteLocationRaw;
		href?: string;
		target?: string;
		rel?: string;
		type?: "button" | "submit" | "reset";
		minWidth?: string | number;
		minHeight?: string | number;
		width?: string | number;
		height?: string | number;
		elevation?: string | number;
		stacked?: boolean;
	}>(),
	{
		type: "button",
		icon: false,
	},
);

const emit = defineEmits<{ (e: "click", event: MouseEvent): void }>();

const btnToggle = inject(UiBtnToggleKey, null);

const isIconOnly = computed(
	() => props.icon === true || (typeof props.icon === "string" && props.icon.length > 0),
);
const isDisabled = computed(() =>
	Boolean(props.disabled || props.loading || btnToggle?.disabled.value),
);

const isToggleActive = computed(() => {
	if (!btnToggle || props.value === undefined) {
		return false;
	}
	const current = btnToggle.modelValue.value;
	if (Array.isArray(current)) {
		return current.includes(props.value);
	}
	return current === props.value;
});

const isActive = computed(() => Boolean(props.active || isToggleActive.value));

const effectiveVariant = computed(() => props.variant ?? btnToggle?.variant.value ?? "elevated");
const effectiveColor = computed(
	() => props.color ?? (isToggleActive.value ? (btnToggle?.color.value ?? "primary") : undefined),
);
const effectiveDensity = computed(() => props.density ?? btnToggle?.density.value ?? "default");

const tag = computed(() => {
	if (props.to) {
		return RouterLink;
	}
	if (props.href) {
		return "a";
	}
	return "button";
});

const linkBindings = computed(() => {
	if (props.to) {
		return { to: props.to, activeClass: "ott-btn-active" };
	}
	if (props.href) {
		return { href: props.href, target: props.target, rel: props.rel };
	}
	return {};
});

const iconPixelSize = computed(() => {
	if (props.size === "x-small") {
		return 15;
	}
	if (props.size === "small") {
		return 18;
	}
	if (props.size === "large") {
		return 22;
	}
	if (props.size === "x-large") {
		return 24;
	}
	return 20;
});

const sizeClass = computed(() => {
	if (isIconOnly.value) {
		if (props.size === "x-small") {
			return "h-7 w-7 p-0";
		}
		if (props.size === "small" || effectiveDensity.value === "compact") {
			return "h-8 w-8 p-0";
		}
		if (props.size === "large") {
			return "h-11 w-11 p-0";
		}
		return "h-9 w-9 p-0";
	}
	if (props.size === "x-small") {
		return "h-7 px-2 text-xs gap-1";
	}
	if (props.size === "small" || effectiveDensity.value === "compact") {
		return "h-8 px-3 text-[0.8125rem] gap-1.5";
	}
	if (props.size === "large") {
		return "h-11 px-5 text-sm gap-2";
	}
	if (props.size === "x-large") {
		return "h-12 px-6 text-base gap-2";
	}
	return "h-9 px-3.5 text-sm gap-1.5";
});

const buttonClasses = computed(() => {
	const v = effectiveVariant.value;
	return cn(
		"ott-btn inline-flex items-center justify-center whitespace-nowrap font-medium select-none cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-45",
		props.stacked && "flex-col",
		isIconOnly.value
			? "rounded-full"
			: props.rounded === "pill"
				? "rounded-full"
				: "rounded-[var(--r-md)]",
		props.block && "w-full",
		sizeClass.value,
		v === "outlined" &&
			"border border-[var(--line-strong)] bg-transparent hover:bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)]",
		v === "text" &&
			"bg-transparent hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]",
		v === "plain" && "bg-transparent opacity-80 hover:opacity-100",
		v === "tonal" &&
			"bg-[color-mix(in_srgb,var(--foreground)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--foreground)_15%,transparent)]",
		(v === "flat" || v === "elevated") &&
			!effectiveColor.value &&
			"bg-[var(--surface-2)] text-[var(--foreground)] border border-[var(--line)] hover:bg-[var(--surface-3)]",
		v === "elevated" && "shadow-[var(--surface-highlight),var(--shadow-panel)]",
		isActive.value && "ott-btn-active",
	);
});

const buttonStyle = computed(() => {
	const style: Record<string, string> = {};
	const v = effectiveVariant.value;
	const col = resolveColorVar(effectiveColor.value);
	if (col) {
		if (v === "flat" || v === "elevated") {
			style.backgroundColor = col;
			style.color = resolveForegroundVar(effectiveColor.value);
		} else if (v === "tonal") {
			style.backgroundColor = `color-mix(in srgb, ${col} 18%, transparent)`;
			style.color = col;
		} else if (v === "outlined") {
			style.borderColor = `color-mix(in srgb, ${col} 55%, transparent)`;
			style.color = col;
		} else {
			style.color = col;
		}
	} else if (isActive.value && (v === "text" || v === "outlined" || v === "tonal")) {
		style.backgroundColor = "color-mix(in srgb, var(--primary) 16%, transparent)";
		style.color = "var(--primary)";
	}
	if (props.minWidth !== undefined) {
		style.minWidth = toCssDimension(props.minWidth)!;
	}
	if (props.minHeight !== undefined) {
		style.minHeight = toCssDimension(props.minHeight)!;
	}
	if (props.width !== undefined) {
		style.width = toCssDimension(props.width)!;
	}
	if (props.height !== undefined) {
		style.height = toCssDimension(props.height)!;
	}
	return style;
});

function onClick(event: MouseEvent) {
	if (isDisabled.value) {
		event.preventDefault();
		return;
	}
	if (btnToggle && props.value !== undefined) {
		btnToggle.toggle(props.value);
	}
	emit("click", event);
}
</script>
