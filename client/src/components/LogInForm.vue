<template>
	<v-sheet class="login-sheet">
		<div class="login-header">
			<v-tabs v-model="mode" class="login-tabs">
				<v-tab value="login">{{ $t("login-form.login") }}</v-tab>
				<v-tab value="register">{{ $t("login-form.register") }}</v-tab>
			</v-tabs>
			<v-btn
				icon
				variant="text"
				size="small"
				:aria-label="$t('common.close')"
				data-cy="login-close"
				@click="$emit('shouldClose')"
			>
				<v-icon :icon="mdiClose" />
			</v-btn>
		</div>
		<v-window v-model="mode">
			<v-window-item value="login">
				<v-card flat>
					<v-form ref="loginForm" @submit.prevent="login" v-model="loginValid">
						<v-card-title class="login-card-title">
							{{ $t("login-form.login") }}
						</v-card-title>
						<v-card-text class="login-card-text">
							<v-row class="login-row" align="center">
								<v-col cols="12" md="5" class="login-discord-col">
									<v-btn
										size="large"
										block
										@click="goLoginDiscord"
										color="#4752C4"
										class="discord-login-btn"
									>
										{{ $t("login-form.login-discord") }}
									</v-btn>
								</v-col>
								<v-divider vertical class="d-none d-md-block" />
								<v-col cols="12" class="d-md-none py-1">
									<v-divider />
								</v-col>
								<v-col cols="12" md="7" class="login-fields-col">
									<v-text-field
										:loading="isLoading"
										:label="$t('login-form.email-or-username')"
										required
										autocomplete="username"
										v-model="emailOrUsername"
										:rules="loginUserRules"
										data-cy="login-user"
									/>
									<PasswordField
										ref="loginPasswordField"
										v-model="loginPassword"
										:loading="isLoading"
										:label="$t('login-form.password')"
										required
										autocomplete="current-password"
										:rules="loginPasswordRules"
										data-cy="login-password"
										toggle-data-cy="login-password-toggle"
									/>
									<ForgotPassword @password-reset="$emit('shouldClose')" />
									<v-alert
										v-if="logInFailureMessage"
										type="error"
										variant="tonal"
										density="compact"
										role="alert"
										class="mt-2"
									>
										{{ logInFailureMessage }}
									</v-alert>
								</v-col>
							</v-row>
						</v-card-text>
						<v-card-actions class="login-card-actions">
							<v-spacer />
							<v-btn
								type="submit"
								color="primary"
								variant="flat"
								:loading="isLoading"
								:disabled="isLoading || !emailOrUsername.trim() || !loginPassword"
								data-cy="login-button"
								>{{ $t("login-form.login") }}</v-btn
							>
						</v-card-actions>
					</v-form>
				</v-card>
			</v-window-item>
			<v-window-item value="register">
				<v-card flat>
					<v-form ref="registerForm" @submit.prevent="register" v-model="registerValid">
						<v-card-title class="login-card-title">
							{{ $t("login-form.register") }}
						</v-card-title>
						<v-card-text class="login-card-text">
							<v-text-field
								:loading="isLoading"
								:label="$t('login-form.email')"
								type="email"
								inputmode="email"
								autocomplete="email"
								v-model="email"
								:error-messages="registerFieldErrors.email"
								:rules="emailRules"
								:hint="$t('login-form.email-optional')"
							/>
							<v-text-field
								:loading="isLoading"
								:label="$t('login-form.username')"
								autocomplete="username"
								required
								v-model="username"
								:error-messages="registerFieldErrors.username"
								:rules="usernameRules"
							/>
							<PasswordField
								ref="registerPasswordField"
								v-model="registerPassword"
								:loading="isLoading"
								:label="$t('login-form.password')"
								autocomplete="new-password"
								required
								:error-messages="registerFieldErrors.password"
								:rules="passwordRules"
								:hint="$t('login-form.rules.password-length')"
								persistent-hint
								counter
								data-cy="register-password"
								toggle-data-cy="register-password-toggle"
							/>
							<PasswordField
								ref="registerPasswordConfirmField"
								v-model="registerPassword2"
								:loading="isLoading"
								:label="$t('login-form.retype-password')"
								autocomplete="new-password"
								required
								:error-messages="registerFieldErrors.password2"
								:rules="retypePasswordRules"
								data-cy="register-password-confirm"
								toggle-data-cy="register-password-confirm-toggle"
							/>
							<v-alert
								v-if="registerFailureMessage"
								type="error"
								variant="tonal"
								density="compact"
								role="alert"
								class="mt-2"
							>
								{{ registerFailureMessage }}
							</v-alert>
							<div v-if="!store.state.production" class="mt-2">
								<v-btn
									type="button"
									variant="tonal"
									size="small"
									@click="
										() => {
											username = 'alice';
											registerPassword = '12345asdfg';
											registerPassword2 = '12345asdfg';
										}
									"
								>
									Sample User 1
								</v-btn>
							</div>
						</v-card-text>
						<v-card-actions class="login-card-actions">
							<v-spacer />
							<v-btn
								type="submit"
								color="primary"
								variant="flat"
								:loading="isLoading"
								:disabled="isLoading || !registerValid"
								data-cy="register-button"
							>
								{{ $t("login-form.register") }}
							</v-btn>
						</v-card-actions>
					</v-form>
				</v-card>
			</v-window-item>
		</v-window>
	</v-sheet>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import axios from "axios";
import { API } from "@/common-http";
import isEmail from "validator/es/lib/isEmail";
import { USERNAME_LENGTH_MAX } from "ott-common/constants";
import { reactive, ref, watch } from "vue";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { goLoginDiscord } from "@/util/discord";
import { meetsPasswordPolicy } from "@/util/password-policy";
import ForgotPassword from "./ForgotPassword.vue";
import PasswordField from "./PasswordField.vue";
import { serverErrorMessage } from "@/util/server-error";
import { useConnection } from "@/plugins/connection";

const emit = defineEmits(["shouldClose"]);

const store = useStore();
const { t } = useI18n();
const connection = useConnection();

const email = ref("");
const username = ref("");
const emailOrUsername = ref("");
const loginPassword = ref("");
const registerPassword = ref("");
const registerPassword2 = ref("");

const loginPasswordField = ref<InstanceType<typeof PasswordField> | null>(null);
const registerPasswordField = ref<InstanceType<typeof PasswordField> | null>(null);
const registerPasswordConfirmField = ref<InstanceType<typeof PasswordField> | null>(null);

const mode = ref<"login" | "register">("login");
const isLoading = ref(false);
const logInFailureMessage = ref("");
const registerFailureMessage = ref("");

const loginValid = ref(false);
const registerValid = ref(false);
const registerFieldErrors = reactive({
	email: "",
	username: "",
	password: "",
	password2: "",
});

const loginForm = ref<VForm | null>(null);
const registerForm = ref<VForm | null>(null);

const emailRules = [(v: string) => (v && isEmail(v)) || !v || t("login-form.rules.valid-email")];
const usernameRules = [
	(v: string) => !!v || t("login-form.rules.username-required"),
	(v: string) =>
		(!!v && v.length > 0 && v.length <= USERNAME_LENGTH_MAX) ||
		t("login-form.rules.username-length", { length: USERNAME_LENGTH_MAX }),
];

const loginUserRules = [
	(v: string) => !!v?.trim() || t("login-form.rules.email-or-username-required"),
];
const loginPasswordRules = [(v: string) => !!v || t("login-form.rules.password-required")];

const passwordRules = [
	(v: string) => !!v || t("login-form.rules.password-required"),
	(v: string) => meetsPasswordPolicy(v) || t("login-form.rules.password-length"),
];
const retypePasswordRules = [
	(v: string) => !!v || t("login-form.rules.retype-password"),
	(v: string) => registerPassword.value === v || t("login-form.rules.passwords-match"),
];

watch(emailOrUsername, () => {
	logInFailureMessage.value = "";
});
watch(loginPassword, () => {
	logInFailureMessage.value = "";
});
watch(email, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.email = "";
});
watch(registerPassword, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.password = "";
});
watch(registerPassword2, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.password2 = "";
});
watch(username, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.username = "";
});

async function login() {
	if (isLoading.value) {
		return;
	}
	const result = await loginForm.value?.validate();
	if (result && !result.valid) {
		return;
	}

	isLoading.value = true;
	logInFailureMessage.value = "";
	try {
		const resp = await API.post("/user/login", {
			user: emailOrUsername.value,
			password: loginPassword.value,
		});
		if (resp.data.success) {
			store.commit("LOGIN", resp.data.user);
			// The server rotates the token on login; persist the new one so the
			// websocket auth (which reads localStorage) uses the logged-in identity.
			if (resp.data.token) {
				store.commit("users/SET_AUTH_TOKEN", resp.data.token);
			}
			// An open room socket still carries the old (guest) identity. Hand it the
			// new token so the viewer keeps their seat and picks up their new role.
			connection.reauthenticate();
			emit("shouldClose");
			emailOrUsername.value = "";
			loginPassword.value = "";
			loginPasswordField.value?.resetVisibility();
		} else {
			logInFailureMessage.value = t("login-form.errors.something-weird-happened") as string;
		}
	} catch (err) {
		if (axios.isAxiosError(err) && err.response && !err.response.data?.success) {
			if (err.response.data?.error?.name) {
				logInFailureMessage.value = serverErrorMessage(err.response.data.error);
			} else if (err.response.status === 401) {
				logInFailureMessage.value = t("login-form.errors.invalid-credentials") as string;
			} else {
				logInFailureMessage.value = t("login-form.errors.login-failed-noserver") as string;
			}
		} else {
			logInFailureMessage.value = t("login-form.errors.login-failed") as string;
		}
	} finally {
		isLoading.value = false;
	}
}

async function register() {
	if (isLoading.value) {
		return;
	}
	const result = await registerForm.value?.validate();
	if (result && !result.valid) {
		return;
	}

	isLoading.value = true;
	registerFailureMessage.value = "";
	Object.assign(registerFieldErrors, {
		email: "",
		username: "",
		password: "",
		password2: "",
	});
	try {
		const resp = await API.post("/user/register", {
			email: email.value,
			username: username.value,
			password: registerPassword.value,
		});
		if (resp.data.success) {
			store.commit("LOGIN", resp.data.user);
			// Registration also logs the user in; persist the rotated token if provided.
			if (resp.data.token) {
				store.commit("users/SET_AUTH_TOKEN", resp.data.token);
			}
			connection.reauthenticate();
			emit("shouldClose");
			email.value = "";
			username.value = "";
			registerPassword.value = "";
			registerPassword2.value = "";
			registerPasswordField.value?.resetVisibility();
			registerPasswordConfirmField.value?.resetVisibility();
		} else {
			registerFailureMessage.value = t(
				"login-form.errors.something-weird-happened",
			) as string;
		}
	} catch (err) {
		if (axios.isAxiosError(err) && err.response && !err.response.data?.success) {
			const apiError = err.response.data?.error;
			if (apiError) {
				if (apiError.name === "AlreadyInUse" && Array.isArray(apiError.fields)) {
					if (apiError.fields.includes("email")) {
						registerFieldErrors.email = t("login-form.errors.in-use") as string;
					}
					if (apiError.fields.includes("username")) {
						registerFieldErrors.username = t("login-form.errors.in-use") as string;
					}
				}
				registerFailureMessage.value = serverErrorMessage(apiError);
			} else {
				registerFailureMessage.value = t(
					"login-form.errors.register-failed-noserver",
				) as string;
			}
		} else {
			registerFailureMessage.value = t("login-form.errors.register-failed") as string;
		}
	} finally {
		isLoading.value = false;
	}
}
</script>

<style lang="scss" scoped>
.login-sheet {
	display: flex;
	flex-direction: column;
	min-height: 100%;
}

.login-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	padding-right: 8px;
	border-bottom: 1px solid var(--line-strong);
}

.login-tabs {
	flex: 1 1 auto;
}

.discord-login-btn {
	color: #fff !important;
}

@media (min-width: 960px) {
	.login-fields-col {
		margin-left: -1px;
	}
}

@media (max-width: 599px) {
	.login-card-title {
		padding: 12px 16px 4px;
		font-size: 1.1rem;
	}

	.login-card-text {
		padding: 8px 16px;
	}

	.login-card-actions {
		padding: 8px 16px max(12px, env(safe-area-inset-bottom));
	}
}
</style>
