<template>
	<v-dialog
		:model-value="modelValue"
		max-width="440"
		@update:model-value="emit('update:modelValue', $event)"
	>
		<v-card data-cy="account-email-dialog">
			<v-card-title>{{ emailFormTitle }}</v-card-title>
			<v-form ref="emailForm" v-model="emailValid" @submit.prevent="saveEmail">
				<v-card-text class="pt-1">
					<v-text-field
						v-model="email"
						data-cy="account-email"
						:label="$t('account.email')"
						:loading="isSavingEmail"
						:rules="emailRules"
						autocomplete="email"
						variant="outlined"
						density="compact"
						autofocus
						required
					/>
				</v-card-text>
				<v-card-actions>
					<v-btn
						variant="text"
						:disabled="isSavingEmail"
						@click="emit('update:modelValue', false)"
					>
						{{ $t("common.cancel") }}
					</v-btn>
					<v-spacer />
					<v-btn
						color="primary"
						variant="flat"
						type="submit"
						data-cy="account-save-email"
						:loading="isSavingEmail"
						:disabled="!emailValid"
					>
						{{ emailSubmitText }}
					</v-btn>
				</v-card-actions>
			</v-form>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AxiosError } from "axios";
import isEmail from "validator/es/lib/isEmail";
import type { OttResponseBody } from "ott-common/models/rest-api";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { API } from "@/common-http";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";

const props = defineProps<{
	modelValue: boolean;
	currentEmail?: string;
}>();

const emit = defineEmits<{
	"update:modelValue": [open: boolean];
	"saved": [];
}>();

const { t } = useI18n();

const email = ref("");
const isSavingEmail = ref(false);
const emailValid = ref(false);
const emailForm = ref<VForm | undefined>(null);

const emailRules = [
	v => !!v || t("login-form.rules.email-required"),
	v => (v && isEmail(v)) || t("login-form.rules.valid-email"),
];

const emailFormTitle = computed(() =>
	props.currentEmail ? t("account.change-email") : t("account.add-email"),
);
const emailSubmitText = computed(() =>
	props.currentEmail ? t("account.save-email") : t("account.add-email"),
);

function getErrorMessage(err: unknown) {
	if (err instanceof AxiosError) {
		return (err.response?.data as { error?: { message?: string } } | undefined)?.error?.message;
	}
	return undefined;
}

watch(
	() => props.modelValue,
	async open => {
		if (!open) {
			return;
		}
		email.value = props.currentEmail ?? "";
		emailValid.value = false;
		await Promise.resolve();
		await emailForm.value?.validate();
	},
);

async function saveEmail() {
	await emailForm.value?.validate();
	if (!emailValid.value) {
		return;
	}
	isSavingEmail.value = true;
	try {
		const resp = await API.patch<OttResponseBody>("/user/account", {
			email: email.value,
		});
		if (!resp.data.success) {
			throw new Error("Failed to save email");
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("account.email-saved"),
			duration: 4000,
		});
		emit("update:modelValue", false);
		emit("saved");
	} catch (err) {
		toast.add({
			style: ToastStyle.Error,
			content: getErrorMessage(err) ?? t("account.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingEmail.value = false;
	}
}
</script>
