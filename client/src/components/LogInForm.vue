<template>
	<UiSheet class="login-sheet">
		<div class="login-header">
			<UiTabs v-model="mode" class="login-tabs">
				<UiTab key="login">{{ $t("login-form.login") }}</UiTab>
				<UiTab key="register">{{ $t("login-form.register") }}</UiTab>
			</UiTabs>
			<UiButton
				icon
				variant="text"
				size="small"
				:aria-label="$t('common.close')"
				data-cy="login-close"
				@click="$emit('shouldClose')"
			>
				<UiIcon :icon="mdiClose" />
			</UiButton>
		</div>
		<UiWindow v-model="mode">
			<UiWindowItem>
				<UiCard flat class="auth-card">
					<UiForm
						ref="loginForm"
						v-model="loginValid"
						validate-on="blur lazy"
						@submit.prevent="login"
					>
						<UiCardText class="auth-body">
							<template v-if="discordEnabled">
								<UiButton
									size="large"
									block
									color="#4752C4"
									class="discord-login-btn"
									@click="goLoginDiscord"
								>
									{{ $t("login-form.login-discord") }}
								</UiButton>
								<div class="auth-divider" role="separator">
									<span>{{ $t("common.or") }}</span>
								</div>
							</template>

							<UiInput
								v-model="emailOrUsername"
								:loading="isLoading"
								:label="$t('login-form.email-or-username')"
								variant="outlined"
								density="comfortable"
								autocomplete="username"
								required
								:rules="loginUserRules"
								data-cy="login-user"
							/>
							<UiInput
								v-model="password"
								:loading="isLoading"
								:label="$t('login-form.password')"
								:type="showLoginPassword ? 'text' : 'password'"
								variant="outlined"
								density="comfortable"
								autocomplete="current-password"
								required
								:rules="loginPasswordRules"
								data-cy="login-password"
							>
								<template #append-inner>
									<UiButton
										type="button"
										:icon="showLoginPassword ? mdiEyeOffOutline : mdiEyeOutline"
										variant="text"
										size="small"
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
							</UiInput>

							<div class="auth-aux-row">
								<ForgotPassword @password-reset="$emit('shouldClose')" />
							</div>

							<UiAlert
								v-if="logInFailureMessage"
								type="error"
								variant="tonal"
								density="compact"
								role="alert"
							>
								{{ logInFailureMessage }}
							</UiAlert>
						</UiCardText>

						<UiCardActions class="auth-actions">
							<UiButton
								type="submit"
								color="primary"
								variant="flat"
								size="large"
								block
								:loading="isLoading"
								:disabled="isLoading || !emailOrUsername.trim() || !password"
								data-cy="login-button"
							>
								{{ $t("login-form.login") }}
							</UiButton>
						</UiCardActions>
					</UiForm>
				</UiCard>
			</UiWindowItem>
			<UiWindowItem>
				<UiCard flat class="auth-card">
					<UiForm
						ref="registerForm"
						v-model="registerValid"
						validate-on="blur lazy"
						@submit.prevent="register"
					>
						<UiCardText class="auth-body">
							<UiInput
								v-model="email"
								:loading="isLoading"
								:label="$t('login-form.email')"
								type="email"
								inputmode="email"
								autocomplete="email"
								variant="outlined"
								density="comfortable"
								required
								:error-messages="registerFieldErrors.email"
								:rules="emailRules"
								:hint="$t('login-form.email-optional')"
							/>
							<UiInput
								v-model="username"
								:loading="isLoading"
								:label="$t('login-form.username')"
								variant="outlined"
								density="comfortable"
								autocomplete="username"
								required
								:error-messages="registerFieldErrors.username"
								:rules="usernameRules"
							/>
							<UiInput
								v-model="password"
								:loading="isLoading"
								:label="$t('login-form.password')"
								:type="showRegisterPassword ? 'text' : 'password'"
								variant="outlined"
								density="comfortable"
								autocomplete="new-password"
								required
								:error-messages="registerFieldErrors.password"
								:rules="passwordRules"
								:hint="$t('login-form.rules.password-length')"
								persistent-hint
								counter
								data-cy="register-password"
							>
								<template #append-inner>
									<UiButton
										type="button"
										:icon="
											showRegisterPassword ? mdiEyeOffOutline : mdiEyeOutline
										"
										variant="text"
										size="small"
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
							</UiInput>
							<UiInput
								v-model="password2"
								:loading="isLoading"
								:label="$t('login-form.retype-password')"
								:type="showRegisterPassword2 ? 'text' : 'password'"
								variant="outlined"
								density="comfortable"
								autocomplete="new-password"
								required
								:error-messages="registerFieldErrors.password2"
								:rules="retypePasswordRules"
								data-cy="register-password-confirm"
							>
								<template #append-inner>
									<UiButton
										type="button"
										:icon="
											showRegisterPassword2 ? mdiEyeOffOutline : mdiEyeOutline
										"
										variant="text"
										size="small"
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
							</UiInput>
							<UiAlert
								v-if="registerFailureMessage"
								type="error"
								variant="tonal"
								density="compact"
								role="alert"
							>
								{{ registerFailureMessage }}
							</UiAlert>
							<div v-if="!appStore.production">
								<UiButton
									@click="
										() => {
											username = 'alice';
											password = '12345asdfg';
											password2 = '12345asdfg';
										}
									"
								>
									Sample User 1
								</UiButton>
							</div>
						</UiCardText>
						<UiCardActions class="auth-actions">
							<UiButton
								type="submit"
								color="primary"
								variant="flat"
								size="large"
								block
								:loading="isLoading"
								:disabled="isLoading || !username.trim() || !password || !password2"
								data-cy="register-button"
							>
								{{ $t("login-form.register") }}
							</UiButton>
						</UiCardActions>
					</UiForm>
				</UiCard>
			</UiWindowItem>
		</UiWindow>
	</UiSheet>
</template>

<script lang="ts" setup>
import { mdiClose, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { API } from "@/common-http";
import { syncPushSubscriptionOnLogin } from "@/util/push-notifications";
import isEmail from "validator/es/lib/isEmail";
import { USERNAME_LENGTH_MAX } from "ott-common/constants";
import { onMounted, reactive, ref, watch } from "vue";
import { useUsersStore, useAppStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { UiForm } from "@/components/ui";
import { goLoginDiscord } from "@/util/discord";
import ForgotPassword from "./ForgotPassword.vue";
import { serverErrorMessage } from "@/util/server-error";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { useConnection } from "@/plugins/connection";

const emit = defineEmits(["shouldClose"]);

const usersStore = useUsersStore();
const appStore = useAppStore();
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
const discordEnabled = ref(true);

onMounted(async () => {
	try {
		const resp = await API.get<{ discordEnabled?: boolean }>("/status");
		if (typeof resp?.data?.discordEnabled === "boolean") {
			discordEnabled.value = resp.data.discordEnabled;
		}
	} catch {
		// Older servers do not advertise the capability; keep the Discord button.
	}
});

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
const loginForm = ref<InstanceType<typeof UiForm> | null>(null);
const registerForm = ref<InstanceType<typeof UiForm> | null>(null);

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
	const result = await loginForm.value?.validate();
	if (result && !result.valid) {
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
			// Persist the rotated token before appStore.login notifies watchers (the inbox
			// loads synchronously on username change and must already have the new token).
			if (resp.data.token) {
				usersStore.setAuthToken(resp.data.token);
			}
			appStore.login(resp.data.user);
			// An open room socket still carries the old (guest) identity. Hand it the
			// new token so the viewer keeps their seat and picks up their new role.
			connection.reauthenticate();
			void syncPushSubscriptionOnLogin();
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
			password: password.value,
		});
		if (resp.data.success) {
			// Registration also logs the user in; persist the rotated token first so
			// watchers triggered by appStore.login already send the logged-in identity.
			if (resp.data.token) {
				usersStore.setAuthToken(resp.data.token);
			}
			appStore.login(resp.data.user);
			connection.reauthenticate();
			void syncPushSubscriptionOnLogin();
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

.auth-body {
	display: flex;
	flex-direction: column;
	gap: 12px;
	padding: 20px 24px 12px;
}

.auth-divider {
	display: flex;
	align-items: center;
	gap: 12px;
	margin: 4px 0;
	color: var(--muted-foreground);
	font-size: 0.78rem;

	&::before,
	&::after {
		content: "";
		flex: 1 1 auto;
		height: 1px;
		background: var(--line);
	}
}

.auth-aux-row {
	display: flex;
	justify-content: flex-end;
	margin-top: -6px;
}

.auth-actions {
	padding: 8px 24px 20px;
}

@media (max-width: 599px) {
	.auth-body {
		padding: 16px 16px 8px;
	}

	.auth-actions {
		padding: 8px 16px max(16px, env(safe-area-inset-bottom));
	}
}
</style>
