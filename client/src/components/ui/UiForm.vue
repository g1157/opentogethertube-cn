<template>
	<form class="ott-form" novalidate @submit="onSubmit">
		<slot></slot>
	</form>
</template>

<script lang="ts" setup>
import { provide } from "vue";
import { UiFormKey, type UiFormFieldRegistration } from "./ui-context";

const props = withDefaults(
	defineProps<{
		modelValue?: boolean | null;
		disabled?: boolean;
		readonly?: boolean;
		fastFail?: boolean;
	}>(),
	{
		modelValue: true,
	},
);

const emit = defineEmits<{
	(e: "update:modelValue", valid: boolean): void;
	(e: "submit", event: SubmitEvent): void;
}>();

const fields = new Set<UiFormFieldRegistration>();

async function validate(): Promise<{ valid: boolean }> {
	let allValid = true;
	for (const field of fields) {
		const ok = await field.validate();
		if (!ok) {
			allValid = false;
			if (props.fastFail) {
				break;
			}
		}
	}
	emit("update:modelValue", allValid);
	return { valid: allValid };
}

function reset() {
	for (const field of fields) {
		field.reset();
	}
	emit("update:modelValue", true);
}

function resetValidation() {
	for (const field of fields) {
		field.resetValidation();
	}
	emit("update:modelValue", true);
}

provide(UiFormKey, {
	register(field) {
		fields.add(field);
		return () => {
			fields.delete(field);
		};
	},
	notifyValidity() {
		void validate();
	},
});

function onSubmit(event: SubmitEvent) {
	emit("submit", event);
}

defineExpose({
	validate,
	reset,
	resetValidation,
});
</script>
