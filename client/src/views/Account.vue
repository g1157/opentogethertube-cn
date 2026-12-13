<template>
	<v-container :aria-busy="isLoading">
		<v-row v-if="isLoading" justify="center">
			<v-col cols="12" class="text-center">
				<v-progress-circular indeterminate />
			</v-col>
		</v-row>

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
			<PageHeader :eyebrow="$t('nav.account')" :title="$t('account.title')">
				<template #subtitle>
					<p class="account-subtitle">{{ $t("account.description") }}</p>
				</template>
			</PageHeader>

			<v-row>
				<v-col cols="12" md="8" lg="6">
					<v-card>
						<v-card-title>{{ $t("account.details") }}</v-card-title>
						<v-card-text>
							<div class="account-row">
								<strong>{{ $t("account.username") }}</strong>
								<span>{{ account.username }}</span>
							</div>
							<div class="account-row">
								<strong>{{ $t("account.email") }}</strong>
								<span>{{ account.email ?? $t("account.no-email") }}</span>
							</div>
						</v-card-text>
					</v-card>
				</v-col>
			</v-row>

			<v-row>
				<v-col cols="12" md="8" lg="6">
					<v-card>
						<v-card-title>{{ $t("account.social") }}</v-card-title>
						<v-card-text>
							<div class="account-row">
								<strong>{{ $t("account.discord") }}</strong>
								<span>{{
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
				</v-col>
			</v-row>

			<v-row>
				<v-col cols="12" md="8" lg="6">
					<v-card>
						<v-card-title>{{ emailFormTitle }}</v-card-title>
						<v-form ref="emailForm" v-model="emailValid" @submit.prevent="saveEmail">
							<v-card-text>
								<v-text-field
									v-model="email"
									data-cy="account-email"
									:label="$t('account.email')"
									:loading="isSavingEmail"
									:rules="emailRules"
									required
								/>
							</v-card-text>
							<v-card-actions>
								<v-spacer />
								<v-btn
									color="primary"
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
				</v-col>
			</v-row>

			<v-row>
				<v-col cols="12" md="8" lg="6">
					<v-card>
						<v-card-title>{{ passwordFormTitle }}</v-card-title>
						<v-form
							ref="passwordForm"
							v-model="passwordValid"
							@submit.prevent="savePassword"
						>
							<v-card-text>
								<v-text-field
									v-if="account.hasPassword"
									v-model="currentPassword"
									data-cy="account-current-password"
									:label="$t('account.current-password')"
									:type="showCurrentPassword ? 'text' : 'password'"
									autocomplete="current-password"
									:loading="isSavingPassword"
									:rules="currentPasswordRules"
									required
								>
									<template #append-inner>
										<v-btn
											type="button"
											:icon="
												showCurrentPassword
													? mdiEyeOffOutline
													: mdiEyeOutline
											"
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
									required
								>
									<template #append-inner>
										<v-btn
											type="button"
											:icon="
												showNewPassword ? mdiEyeOffOutline : mdiEyeOutline
											"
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
									required
								>
									<template #append-inner>
										<v-btn
											type="button"
											:icon="
												showNewPasswordConfirm
													? mdiEyeOffOutline
													: mdiEyeOutline
											"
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
											@click="
												showNewPasswordConfirm = !showNewPasswordConfirm
											"
										/>
									</template>
								</v-text-field>
							</v-card-text>
							<v-card-actions>
								<v-spacer />
								<v-btn
									color="primary"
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
				</v-col>
			</v-row>
		</template>
	</v-container>
</template>

<script lang="ts" setup>
import { mdiAlertCircleOutline, mdiEyeOffOutline, mdiEyeOutline, mdiRefresh } from "@mdi/js";
import { AxiosError } from "axios";
import type { OttApiResponseAccount, OttResponseBody } from "ott-common/models/rest-api";
import isEmail from "validator/es/lib/isEmail";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { ToastStyle } from "@/models/toast";
import { useStore } from "@/store";
import { goLoginDiscord } from "@/util/discord";
import toast from "@/util/toast";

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
const showCurrentPassword = ref(false);
const showNewPassword = ref(false);
const showNewPasswordConfirm = ref(false);

const emailValid = ref(false);
const passwordValid = ref(false);

const emailForm = ref<VForm | undefined>(null);
const passwordForm = ref<VForm | undefined>(null);

const emailRules = [
	v => !!v || t("login-form.rules.email-required"),
	v => (v && isEmail(v)) || t("login-form.rules.valid-email"),
];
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
	emailForm.value?.validate();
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
	passwordForm.value?.validate();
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
	justify-content: space-between;
	gap: 16px;
	padding: 6px 0;
}

.social-note {
	margin: 8px 0 0;
}
</style>
