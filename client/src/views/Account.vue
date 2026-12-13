<template>
	<div class="account-page" :aria-busy="isLoading">
		<div
			v-if="isLoading"
			class="account-state"
			role="status"
			:aria-label="$t('common.loading')"
		>
			<v-progress-circular color="primary" indeterminate />
		</div>

		<div v-else-if="loadFailed" class="account-state" role="alert" data-cy="account-load-error">
			<v-icon :icon="mdiAlertCircleOutline" :size="36" aria-hidden="true" />
			<p>{{ $t("account.load-failed") }}</p>
			<v-btn
				color="primary"
				variant="outlined"
				:prepend-icon="mdiRefresh"
				data-cy="account-retry"
				@click="loadAccount"
			>
				{{ $t("common.retry") }}
			</v-btn>
		</div>

		<template v-else-if="account">
			<PageHeader
				:eyebrow="$t('nav.account')"
				:title="$t('account.title')"
				:description="$t('account.description')"
			/>

			<div class="account-grid">
				<v-card class="account-card">
					<v-card-title>{{ $t("account.details") }}</v-card-title>
					<v-card-text>
						<div class="account-row">
							<strong>{{ $t("account.username") }}</strong>
							<span class="account-value">{{ account.username }}</span>
						</div>
						<div class="account-row">
							<strong>{{ $t("account.email") }}</strong>
							<span class="account-value">{{
								account.email ?? $t("account.no-email")
							}}</span>
						</div>
					</v-card-text>
				</v-card>

				<v-card class="account-card">
					<v-card-title>{{ $t("account.social") }}</v-card-title>
					<v-card-text>
						<div class="account-row">
							<strong>{{ $t("account.discord") }}</strong>
							<span class="account-value">{{
								account.discordLinked
									? $t("account.linked")
									: $t("account.not-linked")
							}}</span>
						</div>
						<p
							v-if="account.discordLinked && !account.hasPassword"
							class="text-muted social-note"
						>
							{{ $t("account.discord-unlink-requires-password") }}
						</p>
					</v-card-text>
					<v-card-actions>
						<v-spacer />
						<v-btn
							v-if="!account.discordLinked"
							color="primary"
							variant="flat"
							data-cy="account-link-discord"
							@click="goLoginDiscord"
						>
							{{ $t("account.link-discord") }}
						</v-btn>
						<v-btn
							v-else
							color="error"
							variant="flat"
							data-cy="account-unlink-discord"
							:disabled="!account.hasPassword"
							:loading="isSavingDiscord"
							@click="unlinkDiscord"
						>
							{{ $t("account.unlink-discord") }}
						</v-btn>
					</v-card-actions>
				</v-card>

				<v-card class="account-card">
					<v-card-title>{{ emailFormTitle }}</v-card-title>
					<v-form ref="emailForm" v-model="emailValid" @submit.prevent="saveEmail">
						<v-card-text>
							<v-text-field
								v-model="email"
								data-cy="account-email"
								:label="$t('account.email')"
								type="email"
								inputmode="email"
								autocomplete="email"
								variant="outlined"
								density="comfortable"
								:loading="isSavingEmail"
								:rules="emailRules"
								required
							/>
						</v-card-text>
						<v-card-actions>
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

				<v-card class="account-card">
					<v-card-title>{{ passwordFormTitle }}</v-card-title>
					<v-form
						ref="passwordForm"
						v-model="passwordValid"
						@submit.prevent="savePassword"
					>
						<v-card-text class="account-password-fields">
							<PasswordField
								v-if="account.hasPassword"
								v-model="currentPassword"
								data-cy="account-current-password"
								:label="$t('account.current-password')"
								autocomplete="current-password"
								variant="outlined"
								density="comfortable"
								:loading="isSavingPassword"
								:rules="currentPasswordRules"
								required
							/>
							<PasswordField
								v-model="newPassword"
								data-cy="account-new-password"
								:label="$t('login-form.password')"
								autocomplete="new-password"
								variant="outlined"
								density="comfortable"
								:loading="isSavingPassword"
								:rules="passwordRules"
								required
							/>
							<PasswordField
								v-model="newPasswordConfirm"
								data-cy="account-new-password-confirm"
								:label="$t('login-form.retype-password')"
								autocomplete="new-password"
								variant="outlined"
								density="comfortable"
								:loading="isSavingPassword"
								:rules="passwordConfirmRules"
								required
							/>
						</v-card-text>
						<v-card-actions>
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
			</div>
		</template>
	</div>
</template>

<script lang="ts" setup>
import { mdiAlertCircleOutline, mdiRefresh } from "@mdi/js";
import { AxiosError } from "axios";
import type { OttApiResponseAccount, OttResponseBody } from "ott-common/models/rest-api";
import isEmail from "validator/es/lib/isEmail";
import { computed, nextTick, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import PasswordField from "@/components/PasswordField.vue";
import { ToastStyle } from "@/models/toast";
import { useStore } from "@/store";
import { goLoginDiscord } from "@/util/discord";
import { meetsPasswordPolicy } from "@/util/password-policy";
import toast from "@/util/toast";

interface FormHandle {
	validate(): Promise<{ valid: boolean }>;
	resetValidation(): void;
}

const { t } = useI18n();
const router = useRouter();
const store = useStore();

const account = ref<OttApiResponseAccount | null>(null);
const isLoading = ref(false);
const loadFailed = ref(false);
const isSavingEmail = ref(false);
const isSavingPassword = ref(false);
const isSavingDiscord = ref(false);

const email = ref("");
const currentPassword = ref("");
const newPassword = ref("");
const newPasswordConfirm = ref("");

const emailValid = ref(false);
const passwordValid = ref(false);

const emailForm = ref<FormHandle | null>(null);
const passwordForm = ref<FormHandle | null>(null);

const emailRules = [
	(v: string) => !!v || t("login-form.rules.email-required"),
	(v: string) => (v && isEmail(v)) || t("login-form.rules.valid-email"),
];
const passwordRules = [
	(v: string) => !!v || t("login-form.rules.password-required"),
	(v: string) => meetsPasswordPolicy(v || "") || t("login-form.rules.password-length"),
];
const currentPasswordRules = [(v: string) => !!v || t("account.current-password-required")];
const passwordConfirmRules = [
	(v: string) => !!v || t("login-form.rules.retype-password"),
	(v: string) => (v && v === newPassword.value) || t("login-form.rules.passwords-match"),
];

const emailFormTitle = computed(() =>
	account.value?.email ? t("account.change-email") : t("account.add-email"),
);
const emailSubmitText = computed(() =>
	account.value?.email ? t("account.save-email") : t("account.add-email"),
);
const passwordFormTitle = computed(() =>
	account.value?.hasPassword ? t("account.change-password") : t("account.add-password"),
);
const passwordSubmitText = computed(() =>
	account.value?.hasPassword ? t("account.save-password") : t("account.add-password"),
);

type OttApiErrorPayload = {
	error?: {
		message?: string;
	};
};

function getErrorMessage(err: unknown) {
	if (err instanceof AxiosError) {
		return (err.response?.data as OttApiErrorPayload | undefined)?.error?.message;
	}
	return undefined;
}

function isUnauthorized(err: unknown) {
	return err instanceof AxiosError && err.response?.status === 401;
}

async function fetchAccount(): Promise<OttApiResponseAccount> {
	const resp = await API.get<OttResponseBody<OttApiResponseAccount>>("/user/account");
	const body = resp.data;
	if (!body.success) {
		throw new Error("Failed to load account");
	}
	return body;
}

function applyAccount(data: OttApiResponseAccount) {
	account.value = data;
	email.value = data.email ?? "";
	if (store.state.user) {
		store.commit("LOGIN", {
			...store.state.user,
			username: data.username,
			loggedIn: true,
			discordLinked: data.discordLinked,
		});
	}
}

async function loadAccount() {
	if (isLoading.value) {
		return;
	}
	isLoading.value = true;
	loadFailed.value = false;
	try {
		applyAccount(await fetchAccount());
	} catch (err) {
		if (isUnauthorized(err)) {
			router.push("/");
			return;
		}
		loadFailed.value = true;
		account.value = null;
	} finally {
		isLoading.value = false;
	}
}

/**
 * Picks up the account details a save changed. The save already reported its own outcome, so a
 * failed refresh must not replace the page with the error panel.
 */
async function refreshAccount() {
	try {
		applyAccount(await fetchAccount());
	} catch {
		// Stale details are harmless; the next page load fetches them again.
	}
}

async function saveEmail() {
	if (isSavingEmail.value) {
		return;
	}
	const result = await emailForm.value?.validate();
	if (result ? !result.valid : !emailValid.value) {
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
		await refreshAccount();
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

async function savePassword() {
	if (isSavingPassword.value) {
		return;
	}
	const result = await passwordForm.value?.validate();
	if (result ? !result.valid : !passwordValid.value) {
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
		await nextTick();
		passwordForm.value?.resetValidation();
		await refreshAccount();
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

async function unlinkDiscord() {
	if (isSavingDiscord.value) {
		return;
	}
	isSavingDiscord.value = true;
	try {
		const resp = await API.delete<OttResponseBody>("/user/account/discord");
		if (!resp.data.success) {
			throw new Error("Failed to unlink Discord");
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("account.discord-unlinked"),
			duration: 4000,
		});
		await refreshAccount();
	} catch (err) {
		toast.add({
			style: ToastStyle.Error,
			content: getErrorMessage(err) ?? t("account.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingDiscord.value = false;
	}
}

onMounted(loadAccount);
</script>

<style lang="scss" scoped>
.account-page {
	max-width: 920px;
	margin: 0 auto;
	padding: 2.5rem 1.25rem 3.5rem;
}

.account-grid {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 1.25rem;
}

.account-card {
	background: var(--card);
}

.account-password-fields {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.account-state {
	display: flex;
	min-height: 45vh;
	align-items: center;
	justify-content: center;
	flex-direction: column;
	gap: 1.25rem;
	padding: 2rem 1rem;
	color: var(--muted-foreground);
	text-align: center;
}

.account-row {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	gap: 6px 16px;
	padding: 6px 0;
}

.account-value {
	overflow-wrap: anywhere;
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.9rem;
}

.social-note {
	margin: 8px 0 0;
}

@media (max-width: 760px) {
	.account-grid {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
