<template>
	<v-sheet class="login-sheet">
		<div class="login-header">
			<v-tabs v-model="mode" class="login-tabs">
				<v-tab key="login">{{ $t("login-form.login") }}</v-tab>
				<v-tab key="register">{{ $t("login-form.register") }}</v-tab>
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
			<v-window-item>
				<v-card flat>
					<v-form
						ref="loginForm"
						@submit.prevent="login"
						v-model="loginValid"
						:lazy-validation="false"
					>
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
									<v-text-field
										:loading="isLoading"
										:label="$t('login-form.password')"
										:type="showLoginPassword ? 'text' : 'password'"
										required
										autocomplete="current-password"
										v-model="password"
										:rules="loginPasswordRules"
										data-cy="login-password"
									>
										<template #append-inner>
											<v-btn
												type="button"
												:icon="
													showLoginPassword
														? mdiEyeOffOutline
														: mdiEyeOutline
												"
												variant="text"
												size="x-small"
												:aria-label="
													$t(
														showLoginPassword
															? 'room-password.hide'
															: 'room-password.show',
													)
												"
												:aria-pressed="showLoginPassword"
												data-cy="login-password-toggle"
												@click="showLoginPassword = !showLoginPassword"
											/>
										</template>
									</v-text-field>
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
								@click.prevent="login"
								:disabled="!loginValid"
								data-cy="login-button"
								>{{ $t("login-form.login") }}</v-btn
							>
						</v-card-actions>
					</v-form>
				</v-card>
			</v-window-item>
			<v-window-item>
				<v-card flat>
					<v-form
						ref="registerForm"
						@submit.prevent="register"
						v-model="registerValid"
						:lazy-validation="false"
					>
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
								required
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
							<v-text-field
								:loading="isLoading"
								:label="$t('login-form.password')"
								:type="showRegisterPassword ? 'text' : 'password'"
								autocomplete="new-password"
								required
								v-model="password"
								:error-messages="registerFieldErrors.password"
								:rules="passwordRules"
								:hint="$t('login-form.rules.password-length')"
								persistent-hint
								counter
								data-cy="register-password"
							>
								<template #append-inner>
									<v-btn
										type="button"
										:icon="
											showRegisterPassword ? mdiEyeOffOutline : mdiEyeOutline
										"
										variant="text"
										size="x-small"
										:aria-label="
											$t(
												showRegisterPassword
													? 'room-password.hide'
													: 'room-password.show',
											)
										"
										:aria-pressed="showRegisterPassword"
										data-cy="register-password-toggle"
										@click="showRegisterPassword = !showRegisterPassword"
									/>
								</template>
							</v-text-field>
							<v-text-field
								:loading="isLoading"
								:label="$t('login-form.retype-password')"
								:type="showRegisterPassword2 ? 'text' : 'password'"
								autocomplete="new-password"
								required
								v-model="password2"
								:error-messages="registerFieldErrors.password2"
								:rules="retypePasswordRules"
								data-cy="register-password-confirm"
							>
								<template #append-inner>
									<v-btn
										type="button"
										:icon="
											showRegisterPassword2 ? mdiEyeOffOutline : mdiEyeOutline
										"
										variant="text"
										size="x-small"
										:aria-label="
											$t(
												showRegisterPassword2
													? 'room-password.hide'
													: 'room-password.show',
											)
										"
										:aria-pressed="showRegisterPassword2"
										data-cy="register-password-confirm-toggle"
										@click="showRegisterPassword2 = !showRegisterPassword2"
									/>
								</template>
							</v-text-field>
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
									@click="
										() => {
											username = 'alice';
											password = '12345asdfg';
											password2 = '12345asdfg';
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
								@click.prevent="register"
								:disabled="!registerValid"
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
import { mdiClose, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { API } from "@/common-http";
import isEmail from "validator/es/lib/isEmail";
import { USERNAME_LENGTH_MAX } from "ott-common/constants";
import { reactive, ref, watch } from "vue";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { goLoginDiscord } from "@/util/discord";
import ForgotPassword from "./ForgotPassword.vue";
import { serverErrorMessage } from "@/util/server-error";
import { useConnection } from "@/plugins/connection";

const emit = defineEmits(["shouldClose"]);

const store = useStore();
const { t } = useI18n();
const connection = useConnection();

const email = ref("");
const username = ref("");
const emailOrUsername = ref("");
const password = ref("");
const password2 = ref("");
const showLoginPassword = ref(false);
const showRegisterPassword = ref(false);
const showRegisterPassword2 = ref(false);

const mode = ref("");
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

// magic line that grabs a static ref to the DOM element/component with ref="loginForm"
const loginForm = ref<VForm | undefined>(null);
const registerForm = ref<VForm | undefined>(null);

const emailRules = [v => (v && isEmail(v)) || !v || t("login-form.rules.valid-email")];
const usernameRules = [
	v => !!v || t("login-form.rules.username-required"),
	v =>
		(!!v && v.length > 0 && v.length <= USERNAME_LENGTH_MAX) ||
		t("login-form.rules.username-length", { length: USERNAME_LENGTH_MAX }),
];

const loginUserRules = [
	(v: string) => !!v?.trim() || t("login-form.rules.email-or-username-required"),
];
const loginPasswordRules = [(v: string) => !!v || t("login-form.rules.password-required")];

const PASSWORD_LOWER_RE = /[a-z]/;
const PASSWORD_UPPER_RE = /[A-Z]/;
const PASSWORD_DIGIT_RE = /\d/;
const PASSWORD_SYMBOL_RE = /[^a-zA-Z0-9]/;

function meetsPasswordPolicy(v: string): boolean {
	if (!v || v.length < 8) {
		return false;
	}
	const classes =
		Number(PASSWORD_LOWER_RE.test(v)) +
		Number(PASSWORD_UPPER_RE.test(v)) +
		Number(PASSWORD_DIGIT_RE.test(v)) +
		Number(PASSWORD_SYMBOL_RE.test(v));
	return classes >= 2;
}

const passwordRules = [
	v => !!v || t("login-form.rules.password-required"),
	v =>
		meetsPasswordPolicy(v) ||
		(import.meta.env.DEV && v === "1") ||
		t("login-form.rules.password-length"),
];
const retypePasswordRules = [
	v => !!v || t("login-form.rules.retype-password"),
	v => comparePassword(v) || t("login-form.rules.passwords-match"),
];

function comparePassword(v: string) {
	// HACK: required because otherwise this.password is undefined for some reason in the validation rule's context
	return password.value === v;
}

watch(emailOrUsername, () => {
	logInFailureMessage.value = "";
});
watch(email, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.email = "";
});
watch(password, () => {
	logInFailureMessage.value = "";
	registerFailureMessage.value = "";
	registerFieldErrors.password = "";
});
watch(username, () => {
	registerFailureMessage.value = "";
	registerFieldErrors.username = "";
});

async function login() {
	loginForm.value.validate();
	if (!loginValid.value) {
		return;
	}

	isLoading.value = true;
	logInFailureMessage.value = "";
	try {
		const resp = await API.post("/user/login", {
			user: emailOrUsername.value,
			password: password.value,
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
			password.value = "";
		} else {
			console.log("Log in failed");
			logInFailureMessage.value = t("login-form.errors.something-weird-happened") as string;
		}
	} catch (err) {
		if (err.response && !err.response.data.success) {
			if (err.response.data.error?.name) {
				logInFailureMessage.value = serverErrorMessage(err.response.data.error);
			} else if (err.response.status === 401) {
				logInFailureMessage.value = t("login-form.errors.invalid-credentials") as string;
			} else {
				logInFailureMessage.value = t("login-form.errors.login-failed-noserver") as string;
			}
		} else {
			console.log("could not log in", err, err.response);
			logInFailureMessage.value = t("login-form.errors.login-failed") as string;
		}
	}
	isLoading.value = false;
}

async function register() {
	registerForm.value.validate();
	if (!registerValid.value) {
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
			password: password.value,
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
			password.value = "";
			password2.value = "";
		} else {
			console.log("Registration failed");
			registerFailureMessage.value = t(
				"login-form.errors.something-weird-happened",
			) as string;
		}
	} catch (err) {
		if (err.response && !err.response.data.success) {
			if (err.response.data.error) {
				if (err.response.data.error.name === "AlreadyInUse") {
					if (err.response.data.error.fields.includes("email")) {
						registerFieldErrors.email = t("login-form.errors.in-use") as string;
					}
					if (err.response.data.error.fields.includes("username")) {
						registerFieldErrors.username = t("login-form.errors.in-use") as string;
					}
				}
				registerFailureMessage.value = serverErrorMessage(err.response.data.error);
			} else {
				registerFailureMessage.value = t(
					"login-form.errors.register-failed-noserver",
				) as string;
			}
		} else {
			console.log("could not register", err);
			registerFailureMessage.value = t("login-form.errors.register-failed") as string;
		}
	}
	isLoading.value = false;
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
