<template>
	<v-dialog
		:model-value="modelValue"
		max-width="460"
		@update:model-value="emit('update:modelValue', $event)"
	>
		<v-card data-cy="account-password-dialog">
			<div class="ott-dialog-header">
				<v-card-title>{{ passwordFormTitle }}</v-card-title>
				<v-btn
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					:disabled="isSavingPassword"
					@click="emit('update:modelValue', false)"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</div>
			<v-form ref="passwordForm" v-model="passwordValid" @submit.prevent="savePassword">
				<v-card-text class="pt-1 password-fields">
					<v-text-field
						v-if="hasPassword"
						v-model="currentPassword"
						data-cy="account-current-password"
						:label="$t('account.current-password')"
						:type="showCurrentPassword ? 'text' : 'password'"
						autocomplete="current-password"
						:loading="isSavingPassword"
						:rules="currentPasswordRules"
						variant="outlined"
						density="compact"
						required
					>
						<template #append-inner>
							<v-btn
								type="button"
								:icon="showCurrentPassword ? mdiEyeOffOutline : mdiEyeOutline"
								variant="text"
								size="x-small"
								:aria-label="
									$t(
										showCurrentPassword
											? 'room-password.hide'
											: 'room-password.show',
									)
								"
								:aria-pressed="showCurrentPassword"
								@click="showCurrentPassword = !showCurrentPassword"
							/>
						</template>
					</v-text-field>
					<v-text-field
						v-model="newPassword"
						data-cy="account-new-password"
						:label="$t('login-form.password')"
						:type="showNewPassword ? 'text' : 'password'"
						autocomplete="new-password"
						:loading="isSavingPassword"
						:rules="passwordRules"
						variant="outlined"
						density="compact"
						required
					>
						<template #append-inner>
							<v-btn
								type="button"
								:icon="showNewPassword ? mdiEyeOffOutline : mdiEyeOutline"
								variant="text"
								size="x-small"
								:aria-label="
									$t(
										showNewPassword
											? 'room-password.hide'
											: 'room-password.show',
									)
								"
								:aria-pressed="showNewPassword"
								@click="showNewPassword = !showNewPassword"
							/>
						</template>
					</v-text-field>
					<v-text-field
						v-model="newPasswordConfirm"
						data-cy="account-new-password-confirm"
						:label="$t('login-form.retype-password')"
						:type="showNewPasswordConfirm ? 'text' : 'password'"
						autocomplete="new-password"
						:loading="isSavingPassword"
						:rules="passwordConfirmRules"
						variant="outlined"
						density="compact"
						required
					>
						<template #append-inner>
							<v-btn
								type="button"
								:icon="showNewPasswordConfirm ? mdiEyeOffOutline : mdiEyeOutline"
								variant="text"
								size="x-small"
								:aria-label="
									$t(
										showNewPasswordConfirm
											? 'room-password.hide'
											: 'room-password.show',
									)
								"
								:aria-pressed="showNewPasswordConfirm"
								@click="showNewPasswordConfirm = !showNewPasswordConfirm"
							/>
						</template>
					</v-text-field>
				</v-card-text>
				<v-card-actions>
					<v-btn
						variant="text"
						:disabled="isSavingPassword"
						@click="emit('update:modelValue', false)"
					>
						{{ $t("common.cancel") }}
					</v-btn>
					<v-spacer />
					<v-btn
						color="primary"
						variant="flat"
						type="submit"
						data-cy="account-save-password"
						:loading="isSavingPassword"
						:disabled="!passwordValid"
					>
						{{ passwordSubmitText }}
					</v-btn>
				</v-card-actions>
			</v-form>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { mdiClose, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { AxiosError } from "axios";
import type { OttResponseBody } from "ott-common/models/rest-api";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { API } from "@/common-http";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { ToastStyle } from "@/models/toast";
import toast from "@/util/toast";

const props = defineProps<{
	modelValue: boolean;
	hasPassword: boolean;
}>();

const emit = defineEmits<{
	"update:modelValue": [open: boolean];
	"saved": [];
}>();

const { t } = useI18n();

const currentPassword = ref("");
const newPassword = ref("");
const newPasswordConfirm = ref("");
const showCurrentPassword = ref(false);
const showNewPassword = ref(false);
const showNewPasswordConfirm = ref(false);
const isSavingPassword = ref(false);
const passwordValid = ref(false);
const passwordForm = ref<VForm | undefined>(null);

const passwordRules = [
	v => !!v || t("login-form.rules.password-required"),
	v =>
		meetsPasswordPolicy(v) ||
		(import.meta.env.DEV && v === "1") ||
		t("login-form.rules.password-length"),
];
const currentPasswordRules = [v => !!v || t("account.current-password-required")];
const passwordConfirmRules = [
	v => !!v || t("login-form.rules.retype-password"),
	v => (v && v === newPassword.value) || t("login-form.rules.passwords-match"),
];

const passwordFormTitle = computed(() =>
	props.hasPassword ? t("account.change-password") : t("account.add-password"),
);
const passwordSubmitText = computed(() =>
	props.hasPassword ? t("account.save-password") : t("account.add-password"),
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
		currentPassword.value = "";
		newPassword.value = "";
		newPasswordConfirm.value = "";
		showCurrentPassword.value = false;
		showNewPassword.value = false;
		showNewPasswordConfirm.value = false;
		passwordValid.value = false;
		await Promise.resolve();
		await passwordForm.value?.validate();
	},
);

async function savePassword() {
	await passwordForm.value?.validate();
	if (!passwordValid.value) {
		return;
	}
	isSavingPassword.value = true;
	try {
		const resp = await API.patch<OttResponseBody>("/user/account", {
			currentPassword: currentPassword.value || undefined,
			newPassword: newPassword.value,
		});
		if (!resp.data.success) {
			throw new Error("Failed to save password");
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("account.password-saved"),
			duration: 4000,
		});
		newPassword.value = "";
		newPasswordConfirm.value = "";
		currentPassword.value = "";
		emit("update:modelValue", false);
		emit("saved");
	} catch (err) {
		toast.add({
			style: ToastStyle.Error,
			content: getErrorMessage(err) ?? t("account.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingPassword.value = false;
	}
}
</script>

<style lang="scss" scoped>
.password-fields {
	display: flex;
	flex-direction: column;
	gap: 0.55rem;
}
</style>
