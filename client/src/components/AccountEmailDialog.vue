<template>
	<v-dialog
		:model-value="modelValue"
		max-width="440"
		@update:model-value="emit('update:modelValue', $event)"
	>
		<v-card data-cy="account-email-dialog">
			<div class="ott-dialog-header">
				<v-card-title>{{ emailFormTitle }}</v-card-title>
				<v-btn
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					:disabled="isSavingEmail"
					@click="emit('update:modelValue', false)"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</div>
			<v-form
				ref="emailForm"
				v-model="emailValid"
				validate-on="blur lazy"
				@submit.prevent="saveEmail"
			>
				<v-card-text class="pt-1 email-fields">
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
					<v-text-field
						v-if="hasPassword"
						v-model="currentPassword"
						data-cy="account-email-current-password"
						:label="$t('account.current-password')"
						:type="showCurrentPassword ? 'text' : 'password'"
						autocomplete="current-password"
						:loading="isSavingEmail"
						:rules="currentPasswordRules"
						variant="outlined"
						density="compact"
						validate-on="blur lazy"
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
						:disabled="isSavingEmail"
					>
						{{ emailSubmitText }}
					</v-btn>
				</v-card-actions>
			</v-form>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { mdiClose, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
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
	hasPassword: boolean;
}>();

const emit = defineEmits<{
	"update:modelValue": [open: boolean];
	"saved": [];
}>();

const { t } = useI18n();

const email = ref("");
const currentPassword = ref("");
const showCurrentPassword = ref(false);
const isSavingEmail = ref(false);
const emailValid = ref(false);
const emailForm = ref<VForm | undefined>(null);

const emailRules = [
	v => !!v || t("login-form.rules.email-required"),
	v => (v && isEmail(v)) || t("login-form.rules.valid-email"),
];
const currentPasswordRules = [v => !!v || t("account.current-password-required")];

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
		currentPassword.value = "";
		showCurrentPassword.value = false;
		emailValid.value = false;
		await nextTick();
		emailForm.value?.resetValidation();
	},
);

async function saveEmail() {
	const valid = await emailForm.value?.validate();
	if (!valid) {
		return;
	}
	isSavingEmail.value = true;
	try {
		const isChangingEmail = email.value !== (props.currentEmail ?? "");
		const payload: { email: string; currentPassword?: string } = {
			email: email.value,
		};
		if (props.hasPassword && isChangingEmail) {
			payload.currentPassword = currentPassword.value;
		}
		const resp = await API.patch<OttResponseBody>("/user/account", payload);
		if (!resp.data.success) {
			throw new Error("Failed to save email");
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("account.email-saved"),
			duration: 4000,
		});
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
		isSavingEmail.value = false;
	}
}
</script>

<style lang="scss" scoped>
.email-fields {
	display: flex;
	flex-direction: column;
	gap: 0.55rem;
}
</style>
