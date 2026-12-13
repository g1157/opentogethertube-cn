<template>
	<div class="auth-page">
		<PageHeader :title="$t('login-form.change-password.title')" />
		<v-card class="auth-card">
			<v-form ref="form" @submit.prevent="submitPasswordReset">
				<v-card-text class="auth-fields">
					<PasswordField
						v-model="password"
						:label="$t('login-form.password')"
						autocomplete="new-password"
						required
						:rules="passwordRules"
						:loading="isLoading"
						variant="outlined"
						density="comfortable"
					/>
					<PasswordField
						v-model="passwordConfirm"
						:label="$t('login-form.retype-password')"
						autocomplete="new-password"
						required
						:rules="passwordConfirmRules"
						:loading="isLoading"
						variant="outlined"
						density="comfortable"
					/>
				</v-card-text>
				<v-card-actions class="auth-actions">
					<v-spacer />
					<v-btn type="submit" color="primary" variant="flat" :loading="isLoading">
						{{ $t("common.save") }}
					</v-btn>
				</v-card-actions>
			</v-form>
		</v-card>
	</div>
</template>

<script lang="ts" setup>
import { onMounted, ref } from "vue";
import { API } from "@/common-http";
import { useRoute, useRouter } from "vue-router";
import type { OttResponseBody } from "ott-common/models/rest-api";
import { useI18n } from "vue-i18n";
import { useStore } from "@/store";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { serverErrorMessage } from "@/util/server-error";
import PageHeader from "@/components/PageHeader.vue";
import PasswordField from "@/components/PasswordField.vue";

const router = useRouter();
const route = useRoute();
const i18n = useI18n();
const store = useStore();

const form = ref<{ validate(): Promise<{ valid: boolean }> } | null>(null);
const verifyKey = ref(route.query.verifyKey);
const password = ref("");
const passwordConfirm = ref("");

const passwordRules = [
	(v: string) => !!v || i18n.t("login-form.rules.password-required"),
	(v: string) => meetsPasswordPolicy(v || "") || i18n.t("login-form.rules.password-length"),
];

const passwordConfirmRules = [
	(v: string) => !!v || i18n.t("login-form.rules.password-required"),
	(v: string) => (v && v === password.value) || i18n.t("login-form.rules.passwords-match"),
];

onMounted(() => {
	if (!verifyKey.value) {
		console.error("No verify key provided");
		router.push("/");
	}
});

const isLoading = ref(false);

async function submitPasswordReset() {
	if (isLoading.value) {
		return;
	}
	if (
		!password.value ||
		!meetsPasswordPolicy(password.value) ||
		password.value !== passwordConfirm.value
	) {
		void form.value?.validate();
		return;
	}

	isLoading.value = true;
	try {
		const resp = await API.post<OttResponseBody<{ token?: string }>>("/user/recover/verify", {
			verifyKey: verifyKey.value,
			newPassword: password.value,
		});

		if (resp.data.success) {
			toast.add({
				style: ToastStyle.Success,
				content: i18n.t("login-form.change-password.success"),
				duration: 4000,
			});
			// The server rotates the token when the reset grants a login, so the client has
			// to adopt the new one before asking for the user.
			if (resp.data.token) {
				store.commit("users/SET_AUTH_TOKEN", resp.data.token);
			}
			const userResponse = await API.get("/user");
			if (userResponse.data.loggedIn) {
				const user = userResponse.data;
				delete user.loggedIn;
				store.commit("LOGIN", user);
			} else {
				console.warn("Didn't get logged in user after password reset.");
			}
			router.push("/");
		} else {
			toast.add({
				style: ToastStyle.Error,
				content: i18n.t("login-form.change-password.failed"),
				duration: 4000,
			});
		}
	} catch (error) {
		console.error(error);
		const respData = (
			error as {
				response?: {
					data?: {
						error?: { name?: unknown; message?: unknown };
						name?: string;
					};
				};
			}
		)?.response?.data;
		const apiError = respData?.error;
		const legacyName = respData?.name;
		const msg = apiError
			? serverErrorMessage(apiError)
			: legacyName
				? i18n.t(`errors.${legacyName}`)
				: i18n.t("login-form.change-password.failed");
		toast.add({
			style: ToastStyle.Error,
			content: msg,
			duration: 4000,
		});
	} finally {
		isLoading.value = false;
	}
}
</script>

<style lang="scss" scoped>
.auth-page {
	max-width: 560px;
	margin: 0 auto;
	padding: 2.5rem 1.25rem 3.5rem;
}

.auth-card {
	background: var(--card);
}

.auth-fields {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding-top: 20px;
}

.auth-actions {
	padding: 0 16px 16px;
}
</style>
