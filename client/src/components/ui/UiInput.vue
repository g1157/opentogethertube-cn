<template>
	<div
		:class="cn('ott-field flex flex-col gap-1', !hideDetailsResolved && 'pb-2')"
		@keydown="emit('keydown', $event)"
		@keyup="emit('keyup', $event)"
	>
		<label
			v-if="label"
			:for="inputId"
			class="text-xs font-medium text-[var(--muted-foreground)]"
		>
			{{ label }}
		</label>
		<div class="flex items-center gap-1.5">
			<div
				:class="
					cn(
						'ott-field-box flex min-w-0 flex-1 items-center gap-1.5 rounded-[var(--r-md)] border bg-[var(--surface-2)] px-3 transition-colors duration-150 focus-within:border-[var(--primary)] focus-within:ring-2 focus-within:ring-[var(--ring)]/30',
						hasError ? 'border-[var(--destructive)]' : 'border-[var(--line-strong)]',
						density === 'compact' ? 'min-h-[34px] py-1' : 'min-h-[40px] py-1.5',
						disabled && 'cursor-not-allowed opacity-55',
					)
				"
				@click="emit('click:control', $event)"
			>
				<slot name="prepend-inner">
					<UiIcon
						v-if="prependInnerIcon"
						:icon="prependInnerIcon"
						size="18"
						class="text-[var(--muted-foreground)]"
					/>
				</slot>
				<input
					:id="inputId"
					ref="inputEl"
					:type="type"
					:value="currentValue"
					:placeholder="placeholder"
					:disabled="disabled"
					:readonly="readonly"
					:required="required"
					:autocomplete="autocomplete"
					:autofocus="autofocus"
					:maxlength="maxlength"
					:min="min"
					:max="max"
					:step="step"
					:name="name"
					:title="title"
					:aria-label="ariaLabel ?? label"
					:aria-invalid="hasError ? 'true' : undefined"
					class="w-full min-w-0 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]/70 focus:outline-none disabled:cursor-not-allowed"
					@input="onInput"
					@blur="onBlur"
					@focus="emit('focus', $event)"
					@change="emit('change', $event)"
					@compositionstart="emit('compositionstart', $event)"
					@compositionend="emit('compositionend', $event)"
				/>
				<button
					v-if="clearable && hasValue && !disabled && !readonly"
					type="button"
					class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--surface-3)] hover:text-[var(--foreground)]"
					aria-label="Clear"
					@click="onClear"
				>
					<UiIcon :icon="mdiCloseCircle" size="16" />
				</button>
				<slot name="append-inner">
					<button
						v-if="appendInnerIcon"
						type="button"
						role="button"
						class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
						@click="emit('click:append-inner', $event)"
					>
						<UiIcon :icon="appendInnerIcon" size="18" />
					</button>
				</slot>
			</div>
			<div
				v-if="appendIcon || $slots.append"
				class="ott-input-append flex shrink-0 items-center"
			>
				<slot name="append">
					<button
						v-if="appendIcon"
						type="button"
						role="button"
						class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--r-md)] text-[var(--muted-foreground)] hover:bg-[var(--surface-2)] hover:text-[var(--foreground)]"
						@click="emit('click:append', $event)"
					>
						<UiIcon :icon="appendIcon" size="20" />
					</button>
				</slot>
			</div>
		</div>
		<div
			v-if="
				!hideDetailsResolved &&
				(displayedErrors.length > 0 ||
					displayedMessages.length > 0 ||
					(hint && (persistentHint || hasError)))
			"
			class="min-h-[16px] text-xs"
		>
			<p v-if="displayedErrors.length > 0" class="m-0 text-[var(--destructive)]" role="alert">
				{{ displayedErrors[0] }}
			</p>
			<p v-else-if="displayedMessages.length > 0" class="m-0 text-[var(--muted-foreground)]">
				{{ displayedMessages[0] }}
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
		modelValue?: string | number | null;
		value?: string | number | null;
		label?: string;
		placeholder?: string;
		type?: string;
		variant?: string;
		density?: "compact" | "comfortable" | "default";
		rules?: ValidationRule[];
		errorMessages?: string | string[];
		messages?: string | string[];
		hint?: string;
		persistentHint?: boolean;
		hideDetails?: boolean | "auto";
		clearable?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		required?: boolean;
		autofocus?: boolean;
		autocomplete?: string;
		prependInnerIcon?: string;
		appendInnerIcon?: string;
		appendIcon?: string;
		counter?: boolean | number | string;
		maxlength?: number | string;
		min?: number | string;
		max?: number | string;
		step?: number | string;
		name?: string;
		id?: string;
		title?: string;
		ariaLabel?: string;
		singleLine?: boolean;
		flat?: boolean;
		color?: string;
	}>(),
	{
		type: "text",
		hideDetails: false,
	},
);

const emit = defineEmits<{
	(e: "update:modelValue", value: string): void;
	(e: "blur", event: FocusEvent): void;
	(e: "focus", event: FocusEvent): void;
	(e: "keydown", event: KeyboardEvent): void;
	(e: "keyup", event: KeyboardEvent): void;
	(e: "change", event: Event): void;
	(e: "compositionstart", event: CompositionEvent): void;
	(e: "compositionend", event: CompositionEvent): void;
	(e: "click:clear"): void;
	(e: "click:control", event: MouseEvent): void;
	(e: "click:append-inner", event: MouseEvent): void;
	(e: "click:append", event: MouseEvent): void;
}>();

const fallbackId = useId();
const inputId = computed(() => props.id ?? fallbackId);
const inputEl = ref<HTMLInputElement | null>(null);
const ruleErrors = ref<string[]>([]);
const touched = ref(false);

const currentValue = computed(() =>
	props.modelValue !== undefined && props.modelValue !== null
		? props.modelValue
		: props.value !== undefined && props.value !== null
			? props.value
			: "",
);

const externalErrors = computed(() => {
	if (!props.errorMessages) {
		return [];
	}
	return Array.isArray(props.errorMessages)
		? props.errorMessages.filter(Boolean)
		: [props.errorMessages].filter(Boolean);
});

const displayedMessages = computed(() => {
	if (!props.messages) {
		return [];
	}
	return Array.isArray(props.messages)
		? props.messages.filter(Boolean)
		: [props.messages].filter(Boolean);
});

const displayedErrors = computed(() => [...externalErrors.value, ...ruleErrors.value]);
const hasError = computed(() => displayedErrors.value.length > 0);
const hasValue = computed(() => String(currentValue.value).length > 0);
const hideDetailsResolved = computed(() => {
	if (props.hideDetails === true) {
		return true;
	}
	if (props.hideDetails === "auto") {
		return (
			displayedErrors.value.length === 0 &&
			displayedMessages.value.length === 0 &&
			!props.hint
		);
	}
	return false;
});

async function validate(): Promise<boolean> {
	const errs: string[] = [];
	for (const rule of props.rules ?? []) {
		const res = rule(currentValue.value);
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
		inputEl.value?.focus();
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
	const value = (event.target as HTMLInputElement).value;
	emit("update:modelValue", value);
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
	focus: () => inputEl.value?.focus(),
	blur: () => inputEl.value?.blur(),
	select: () => inputEl.value?.select(),
	validate,
	reset,
	resetValidation,
});
</script>
