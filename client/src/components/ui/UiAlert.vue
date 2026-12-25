<template>
	<div
		role="alert"
		:class="
			cn(
				'ott-alert flex items-start gap-2.5 rounded-[var(--r-md)] border px-3.5 py-2.5 text-sm leading-relaxed',
				density === 'compact' && 'px-3 py-2 text-xs',
			)
		"
		:style="alertStyle"
	>
		<UiIcon v-if="resolvedIcon" :icon="resolvedIcon" size="18" class="mt-0.5 shrink-0" />
		<div class="min-w-0 flex-1">
			<div v-if="title" class="font-semibold">{{ title }}</div>
			<slot>{{ text }}</slot>
		</div>
		<button
			v-if="closable"
			type="button"
			class="ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-75 hover:opacity-100"
			aria-label="Close"
			@click="emit('click:close')"
		>
			<UiIcon :icon="mdiClose" size="16" />
		</button>
	</div>
</template>

<script lang="ts" setup>
import { computed } from "vue";
import {
	mdiAlertCircleOutline,
	mdiAlertOutline,
	mdiCheckCircleOutline,
	mdiClose,
	mdiInformationOutline,
} from "@mdi/js";
import UiIcon from "./UiIcon.vue";
import { cn, resolveColorVar } from "./ui-context";

const props = withDefaults(
	defineProps<{
		type?: "success" | "info" | "warning" | "error";
		color?: string;
		variant?: "flat" | "elevated" | "tonal" | "outlined" | "text" | "plain";
		density?: "compact" | "comfortable" | "default";
		title?: string;
		text?: string;
		icon?: string | boolean;
		closable?: boolean;
		border?: string | boolean;
		prominent?: boolean;
	}>(),
	{
		variant: "tonal",
		icon: true,
	},
);

const emit = defineEmits<{ (e: "click:close"): void }>();

const effectiveColorKey = computed(() => props.color ?? props.type ?? "info");

const resolvedIcon = computed(() => {
	if (props.icon === false) {
		return null;
	}
	if (typeof props.icon === "string") {
		return props.icon;
	}
	switch (props.type) {
		case "error":
			return mdiAlertCircleOutline;
		case "warning":
			return mdiAlertOutline;
		case "success":
			return mdiCheckCircleOutline;
		case "info":
			return mdiInformationOutline;
		default:
			return null;
	}
});

const alertStyle = computed(() => {
	const col = resolveColorVar(effectiveColorKey.value) ?? "var(--signal)";
	if (props.variant === "outlined") {
		return {
			borderColor: `color-mix(in srgb, ${col} 55%, transparent)`,
			color: col,
			backgroundColor: "transparent",
		};
	}
	if (props.variant === "flat" || props.variant === "elevated") {
		return {
			borderColor: col,
			backgroundColor: col,
			color: "#0b0c0f",
		};
	}
	return {
		borderColor: `color-mix(in srgb, ${col} 35%, transparent)`,
		backgroundColor: `color-mix(in srgb, ${col} 12%, transparent)`,
		color: "var(--foreground)",
	};
});
</script>
