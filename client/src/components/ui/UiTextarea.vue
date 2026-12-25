<template>
	<div :class="cn('ott-field flex flex-col gap-1', !hideDetailsResolved && 'pb-2')">
		<label
			v-if="label"
			:for="inputId"
			class="text-xs font-medium text-[var(--muted-foreground)]"
		>
			{{ label }}
		</label>
		<div
			:class="
				cn(
					'ott-field-box relative flex items-start gap-1.5 rounded-[var(--r-md)] border bg-[var(--surface-2)] px-3 py-2 transition-colors duration-150 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--ring)]/30',
					hasError ? 'border-[var(--destructive)]' : 'border-[var(--line-strong)]',
					disabled && 'cursor-not-allowed opacity-55',
				)
			"
		>
			<slot name="prepend-inner">
				<UiIcon
					v-if="prependInnerIcon"
					:icon="prependInnerIcon"
					size="18"
					class="mt-0.5 text-[var(--muted-foreground)]"
				/>
			</slot>
			<textarea
				:id="inputId"
				ref="textareaEl"
				:value="modelValue ?? ''"
				:placeholder="placeholder"
				:rows="rows"
				:disabled="disabled"
				:readonly="readonly"
				:maxlength="maxlength"
				:aria-label="ariaLabel ?? label"
				:aria-invalid="hasError ? 'true' : undefined"
				:class="
					cn(
						'w-full min-w-0 bg-transparent text-sm leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none disabled:cursor-not-allowed',
						noResize && 'resize-none',
					)
				"
				@input="onInput"
				@blur="onBlur"
				@focus="emit('focus', $event)"
				@keydown="emit('keydown', $event)"
				@compositionstart="emit('compositionstart', $event)"
				@compositionend="emit('compositionend', $event)"
			></textarea>
			<button
				v-if="clearable && hasValue && !disabled && !readonly"
				type="button"
				class="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--surface-3)] hover:text-[var(--foreground)]"
				aria-label="Clear"
				@click="onClear"
			>
				<UiIcon :icon="mdiCloseCircle" size="16" />
			</button>
			<slot name="append-inner"></slot>
		</div>
		<div
			v-if="
				!hideDetailsResolved &&
				(displayedErrors.length > 0 || (hint && (persistentHint || hasError)))
			"
			class="min-h-[16px] text-xs"
		>
			<p v-if="displayedErrors.length > 0" class="m-0 text-[var(--destructive)]" role="alert">
				{{ displayedErrors[0] }}
			</p>
			<p v-else-if="hint" class="m-0 text-[var(--muted-foreground)]">
				{{ hint }}
			</p>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { computed, inject, onMounted, onUnmounted, ref, useId, watch } from "vue";
import { mdiCloseCircle } from "@mdi/js";
import UiIcon from "./UiIcon.vue";
import { cn, UiFormKey, type ValidationRule } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: string | null;
		label?: string;
		placeholder?: string;
		rows?: number | string;
		maxRows?: number | string;
		autoGrow?: boolean;
		noResize?: boolean;
		variant?: string;
		density?: string;
		rules?: ValidationRule[];
		errorMessages?: string | string[];
		hint?: string;
		persistentHint?: boolean;
		hideDetails?: boolean | "auto";
		clearable?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		autofocus?: boolean;
		prependInnerIcon?: string;
		maxlength?: number | string;
		counter?: boolean | number | string;
		id?: string;
		ariaLabel?: string;
		singleLine?: boolean;
	}>(),
	{
		rows: 3,
		hideDetails: false,
	},
);

const emit = defineEmits<{
	(e: "update:modelValue", value: string): void;
	(e: "blur", event: FocusEvent): void;
	(e: "focus", event: FocusEvent): void;
	(e: "keydown", event: KeyboardEvent): void;
	(e: "compositionstart", event: CompositionEvent): void;
	(e: "compositionend", event: CompositionEvent): void;
	(e: "click:clear"): void;
}>();

const fallbackId = useId();
const inputId = computed(() => props.id ?? fallbackId);
const textareaEl = ref<HTMLTextAreaElement | null>(null);
const ruleErrors = ref<string[]>([]);
const touched = ref(false);

const externalErrors = computed(() => {
	if (!props.errorMessages) {
		return [];
	}
	return Array.isArray(props.errorMessages)
		? props.errorMessages.filter(Boolean)
		: [props.errorMessages].filter(Boolean);
});

const displayedErrors = computed(() => [...externalErrors.value, ...ruleErrors.value]);
const hasError = computed(() => displayedErrors.value.length > 0);
const hasValue = computed(() => Boolean(props.modelValue && props.modelValue.length > 0));
const hideDetailsResolved = computed(() => {
	if (props.hideDetails === true) {
		return true;
	}
	if (props.hideDetails === "auto") {
		return displayedErrors.value.length === 0 && !props.hint;
	}
	return false;
});

async function validate(): Promise<boolean> {
	const errs: string[] = [];
	for (const rule of props.rules ?? []) {
		const res = rule(props.modelValue ?? "");
		if (res !== true) {
			errs.push(typeof res === "string" ? res : "Invalid value");
		}
	}
	ruleErrors.value = errs;
	return errs.length === 0;
}

function reset() {
	emit("update:modelValue", "");
	ruleErrors.value = [];
	touched.value = false;
}

function resetValidation() {
	ruleErrors.value = [];
	touched.value = false;
}

const form = inject(UiFormKey, null);
let unregister: (() => void) | null = null;

onMounted(() => {
	if (form) {
		unregister = form.register({ validate, reset, resetValidation });
	}
	if (props.autofocus) {
		textareaEl.value?.focus();
	}
});

onUnmounted(() => {
	unregister?.();
});

watch(
	() => props.modelValue,
	() => {
		if (touched.value || ruleErrors.value.length > 0) {
			void validate();
		}
	},
);

function onInput(event: Event) {
	emit("update:modelValue", (event.target as HTMLTextAreaElement).value);
}

function onBlur(event: FocusEvent) {
	touched.value = true;
	void validate();
	emit("blur", event);
}

function onClear() {
	emit("update:modelValue", "");
	emit("click:clear");
}

defineExpose({
	focus: () => textareaEl.value?.focus(),
	blur: () => textareaEl.value?.blur(),
	validate,
	reset,
	resetValidation,
});
</script>
