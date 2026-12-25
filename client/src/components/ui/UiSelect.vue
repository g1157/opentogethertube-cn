<template>
	<div :class="cn('ott-select flex flex-col gap-1', !hideDetailsResolved && 'pb-2')">
		<label
			v-if="label"
			:for="selectId"
			class="text-xs font-medium text-[var(--muted-foreground)]"
		>
			{{ label }}
		</label>
		<PopoverRoot :open="open" @update:open="onOpenChange">
			<PopoverTrigger as-child>
				<button
					:id="selectId"
					type="button"
					role="combobox"
					:aria-expanded="open"
					:aria-label="ariaLabel ?? label"
					:disabled="disabled || readonly"
					:class="
						cn(
							'flex w-full items-center justify-between gap-2 rounded-[var(--r-md)] border bg-[var(--surface-2)] px-3 text-left text-sm text-[var(--foreground)] transition-colors duration-150 focus-visible:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-55',
							hasError
								? 'border-[var(--destructive)]'
								: 'border-[var(--line-strong)]',
							density === 'compact' ? 'min-h-[34px] py-1' : 'min-h-[40px] py-1.5',
						)
					"
				>
					<div class="flex min-w-0 flex-1 flex-wrap items-center gap-1">
						<slot name="prepend-inner">
							<UiIcon
								v-if="prependInnerIcon"
								:icon="prependInnerIcon"
								size="18"
								class="text-[var(--muted-foreground)]"
							/>
						</slot>
						<template v-if="multiple">
							<template v-if="selectedItems.length > 0">
								<span
									v-for="(item, index) in selectedItems"
									:key="String(item.value)"
									class="inline-flex items-center gap-1 rounded-full bg-[var(--surface-3)] px-2 py-0.5 text-xs text-[var(--foreground)]"
								>
									<slot name="selection" :item="item" :index="index">
										{{ item.title }}
									</slot>
								</span>
							</template>
							<span v-else class="truncate text-[var(--muted-foreground)]">
								{{ placeholder ?? "" }}
							</span>
						</template>
						<template v-else>
							<span v-if="selectedSingle" class="truncate">
								<slot name="selection" :item="selectedSingle" :index="0">
									{{ selectedSingle.title }}
								</slot>
							</span>
							<span v-else class="truncate text-[var(--muted-foreground)]">
								{{ placeholder ?? "" }}
							</span>
						</template>
					</div>
					<UiIcon
						:icon="mdiChevronDown"
						size="18"
						:class="
							cn(
								'shrink-0 text-[var(--muted-foreground)] transition-transform',
								open && 'rotate-180',
							)
						"
					/>
				</button>
			</PopoverTrigger>
			<PopoverPortal :to="portalTarget ?? 'body'">
				<PopoverContent
					side="bottom"
					align="start"
					:side-offset="4"
					:collision-padding="8"
					:avoid-collisions="menuLocationStrategy !== 'static'"
					class="ott-select-content z-[2550] max-h-72 min-w-[var(--reka-popover-trigger-width)] overflow-y-auto rounded-[var(--r-md)] border border-[var(--line-strong)] bg-[var(--popover)] p-1 text-[var(--popover-foreground)] shadow-[var(--glass-shadow)] outline-none"
				>
					<div
						role="listbox"
						:aria-multiselectable="multiple ? 'true' : undefined"
						class="flex flex-col gap-0.5"
					>
						<div
							v-for="(item, index) in normalizedItems"
							:key="String(item.value)"
							class="contents"
						>
							<slot
								name="item"
								:item="item"
								:index="index"
								:props="{
									'role': 'option',
									'aria-selected': isSelected(item.value),
									'onClick': () => selectItem(item),
								}"
							>
								<button
									type="button"
									role="option"
									:aria-selected="isSelected(item.value)"
									:disabled="item.disabled"
									:class="
										cn(
											'flex w-full items-center justify-between gap-2 rounded-[var(--r-sm)] px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] disabled:pointer-events-none disabled:opacity-45',
											isSelected(item.value) &&
												'bg-[color-mix(in_srgb,var(--primary)_16%,transparent)] text-[var(--primary)] font-medium',
										)
									"
									@click="selectItem(item)"
								>
									<span class="truncate">{{ item.title }}</span>
									<UiIcon
										v-if="isSelected(item.value)"
										:icon="mdiCheck"
										size="16"
									/>
								</button>
							</slot>
						</div>
					</div>
				</PopoverContent>
			</PopoverPortal>
		</PopoverRoot>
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
import { computed, inject, onMounted, onUnmounted, ref, useId } from "vue";
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
import { mdiCheck, mdiChevronDown } from "@mdi/js";
import UiIcon from "./UiIcon.vue";
import {
	cn,
	resolvePortalTarget,
	UiDefaultsKey,
	UiFormKey,
	type ValidationRule,
} from "./ui-context";

export interface NormalizedSelectItem {
	title: string;
	value: unknown;
	disabled?: boolean;
	raw: unknown;
}

const props = withDefaults(
	defineProps<{
		modelValue?: unknown;
		items?: unknown[];
		itemTitle?: string | ((item: unknown) => string);
		itemValue?: string | ((item: unknown) => unknown);
		returnObject?: boolean;
		label?: string;
		placeholder?: string;
		multiple?: boolean;
		chips?: boolean;
		closableChips?: boolean;
		clearable?: boolean;
		disabled?: boolean;
		readonly?: boolean;
		variant?: string;
		density?: string;
		rules?: ValidationRule[];
		errorMessages?: string | string[];
		hint?: string;
		persistentHint?: boolean;
		hideDetails?: boolean | "auto";
		prependInnerIcon?: string;
		menuProps?: Record<string, unknown>;
		id?: string;
		ariaLabel?: string;
		singleLine?: boolean;
	}>(),
	{
		items: () => [],
		itemTitle: "title",
		itemValue: "value",
		multiple: false,
		hideDetails: false,
	},
);

const emit = defineEmits<{ (e: "update:modelValue", value: unknown): void }>();

const fallbackId = useId();
const selectId = computed(() => props.id ?? fallbackId);
const open = ref(false);
const ruleErrors = ref<string[]>([]);
const defaults = inject(UiDefaultsKey, null);

function resolveField(item: unknown, key: string | ((x: unknown) => unknown)): unknown {
	if (typeof key === "function") {
		return key(item);
	}
	if (item && typeof item === "object") {
		const record = item as Record<string, unknown>;
		if (key in record) {
			return record[key];
		}
		if (key === "title" && "text" in record) {
			return record.text;
		}
	}
	return item;
}

const normalizedItems = computed<NormalizedSelectItem[]>(() =>
	(props.items ?? []).map(raw => {
		if (raw !== null && typeof raw === "object") {
			const record = raw as Record<string, unknown>;
			const title = String(resolveField(raw, props.itemTitle) ?? "");
			const value = props.returnObject ? raw : resolveField(raw, props.itemValue);
			return {
				title,
				value,
				disabled: Boolean(record.disabled),
				raw,
			};
		}
		return {
			title: String(raw),
			value: raw,
			disabled: false,
			raw,
		};
	}),
);

function isSelected(val: unknown): boolean {
	if (props.multiple) {
		return Array.isArray(props.modelValue) && props.modelValue.includes(val);
	}
	return props.modelValue === val;
}

const selectedItems = computed(() => normalizedItems.value.filter(i => isSelected(i.value)));
const selectedSingle = computed(() => normalizedItems.value.find(i => isSelected(i.value)) ?? null);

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
const hideDetailsResolved = computed(() => {
	if (props.hideDetails === true) {
		return true;
	}
	if (props.hideDetails === "auto") {
		return displayedErrors.value.length === 0 && !props.hint;
	}
	return false;
});

const portalTarget = computed(() => {
	const raw =
		props.menuProps?.attach ??
		defaults?.value?.UiMenu?.attach ??
		defaults?.value?.VMenu?.attach ??
		false;
	return resolvePortalTarget(raw);
});

const menuLocationStrategy = computed(
	() =>
		props.menuProps?.locationStrategy ??
		defaults?.value?.UiMenu?.locationStrategy ??
		defaults?.value?.VMenu?.locationStrategy,
);

function onOpenChange(next: boolean) {
	if (props.disabled || props.readonly) {
		open.value = false;
		return;
	}
	open.value = next;
}

function selectItem(item: NormalizedSelectItem) {
	if (item.disabled || props.disabled || props.readonly) {
		return;
	}
	if (props.multiple) {
		const current = Array.isArray(props.modelValue) ? [...props.modelValue] : [];
		const idx = current.indexOf(item.value);
		if (idx === -1) {
			current.push(item.value);
		} else {
			current.splice(idx, 1);
		}
		emit("update:modelValue", current);
	} else {
		emit("update:modelValue", item.value);
		open.value = false;
	}
}

async function validate(): Promise<boolean> {
	const errs: string[] = [];
	for (const rule of props.rules ?? []) {
		const res = rule(props.modelValue);
		if (res !== true) {
			errs.push(typeof res === "string" ? res : "Invalid selection");
		}
	}
	ruleErrors.value = errs;
	return errs.length === 0;
}

function reset() {
	emit("update:modelValue", props.multiple ? [] : null);
	ruleErrors.value = [];
}

function resetValidation() {
	ruleErrors.value = [];
}

const form = inject(UiFormKey, null);
let unregister: (() => void) | null = null;

onMounted(() => {
	if (form) {
		unregister = form.register({ validate, reset, resetValidation });
	}
});

onUnmounted(() => {
	unregister?.();
});

defineExpose({ validate, reset, resetValidation });
</script>
