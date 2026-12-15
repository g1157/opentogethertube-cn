<template>
	<v-container class="account-page" :aria-busy="isLoading">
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
			<PageHeader
				:eyebrow="$t('nav.account')"
				:title="$t('account.title')"
				:description="$t('account.description')"
			/>

			<div class="account-layout">
				<v-card class="account-card profile-card">
					<div class="card-heading">
						<h2>{{ $t("account.details") }}</h2>
					</div>

					<div class="profile-row">
						<UserAvatar :name="account.username" :src="account.avatarUrl" size="lg" />
						<div class="profile-copy">
							<div class="profile-name">{{ account.username }}</div>
							<div class="avatar-actions">
								<v-btn
									size="small"
									variant="tonal"
									color="primary"
									:prepend-icon="mdiCameraOutline"
									:loading="isSavingAvatar"
									:disabled="isSavingAvatar"
									data-cy="account-avatar-change"
									@click="chooseAvatar"
								>
									{{ $t("account.avatar.change") }}
								</v-btn>
								<v-btn
									v-if="account.avatarUrl"
									size="small"
									variant="text"
									color="error"
									:disabled="isSavingAvatar"
									data-cy="account-avatar-remove"
									@click="removeAvatar"
								>
									{{ $t("account.avatar.remove") }}
								</v-btn>
							</div>
							<p class="avatar-hint">{{ $t("account.avatar.hint") }}</p>
						</div>
					</div>

					<input
						ref="avatarInput"
						class="avatar-input"
						type="file"
						:accept="AVATAR_ACCEPT"
						tabindex="-1"
						aria-hidden="true"
						data-cy="account-avatar-input"
						@change="onAvatarSelected"
					/>

					<div class="bio-editor">
						<v-text-field
							v-model="bio"
							data-cy="account-bio"
							:label="$t('account.bio')"
							:placeholder="$t('account.bio-placeholder')"
							:maxlength="BIO_MAX_LENGTH"
							variant="outlined"
							density="compact"
							hide-details="auto"
							rows="1"
							auto-grow
							max-rows="3"
						/>
						<v-btn
							size="small"
							color="primary"
							variant="tonal"
							data-cy="account-save-bio"
							:loading="isSavingBio"
							:disabled="!bioDirty || isSavingBio"
							@click="saveBio"
						>
							{{ $t("account.save-bio") }}
						</v-btn>
					</div>
				</v-card>

				<v-card class="account-card security-card">
					<div class="card-heading">
						<h2>{{ $t("account.security") }}</h2>
					</div>

					<div class="setting-row">
						<div class="setting-copy">
							<span class="setting-label">{{ $t("account.email") }}</span>
							<span class="setting-value" data-cy="account-email-value">
								{{ account.email ?? $t("account.no-email") }}
							</span>
						</div>
						<v-btn
							size="small"
							variant="tonal"
							color="primary"
							data-cy="account-edit-email"
							@click="openEmailDialog"
						>
							{{
								account.email ? $t("account.change-email") : $t("account.add-email")
							}}
						</v-btn>
					</div>

					<div class="setting-row">
						<div class="setting-copy">
							<span class="setting-label">{{ $t("account.password") }}</span>
							<span class="setting-value">
								{{
									account.hasPassword
										? $t("account.password-set")
										: $t("account.password-not-set")
								}}
							</span>
						</div>
						<v-btn
							size="small"
							variant="tonal"
							color="primary"
							data-cy="account-edit-password"
							@click="openPasswordDialog"
						>
							{{
								account.hasPassword
									? $t("account.change-password")
									: $t("account.add-password")
							}}
						</v-btn>
					</div>

					<div class="setting-row">
						<div class="setting-copy">
							<span class="setting-label">{{ $t("account.discord") }}</span>
							<span class="setting-value">
								{{
									account.discordLinked
										? $t("account.linked")
										: $t("account.not-linked")
								}}
							</span>
							<p
								v-if="account.discordLinked && !account.hasPassword"
								class="setting-hint"
							>
								{{ $t("account.discord-unlink-requires-password") }}
							</p>
						</div>
						<v-btn
							v-if="!account.discordLinked"
							size="small"
							variant="tonal"
							color="primary"
							data-cy="account-link-discord"
							@click="goLoginDiscord"
						>
							{{ $t("account.link-discord") }}
						</v-btn>
						<v-btn
							v-else
							size="small"
							color="error"
							variant="tonal"
							data-cy="account-unlink-discord"
							:disabled="!account.hasPassword"
							:loading="isSavingDiscord"
							@click="unlinkDiscord"
						>
							{{ $t("account.unlink-discord") }}
						</v-btn>
					</div>
				</v-card>
			</div>

			<v-dialog v-model="emailDialogOpen" max-width="440">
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
								@click="emailDialogOpen = false"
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

			<v-dialog v-model="passwordDialogOpen" max-width="460">
				<v-card data-cy="account-password-dialog">
					<v-card-title>{{ passwordFormTitle }}</v-card-title>
					<v-form
						ref="passwordForm"
						v-model="passwordValid"
						@submit.prevent="savePassword"
					>
						<v-card-text class="pt-1 password-fields">
							<v-text-field
								v-if="account.hasPassword"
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
										:icon="
											showCurrentPassword ? mdiEyeOffOutline : mdiEyeOutline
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
										@click="showNewPasswordConfirm = !showNewPasswordConfirm"
									/>
								</template>
							</v-text-field>
						</v-card-text>
						<v-card-actions>
							<v-btn
								variant="text"
								:disabled="isSavingPassword"
								@click="passwordDialogOpen = false"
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
	</v-container>
</template>

<script lang="ts" setup>
import {
	mdiAlertCircleOutline,
	mdiCameraOutline,
	mdiEyeOffOutline,
	mdiEyeOutline,
	mdiRefresh,
} from "@mdi/js";
import { AxiosError } from "axios";
import type { OttApiResponseAccount, OttResponseBody } from "ott-common/models/rest-api";
import isEmail from "validator/es/lib/isEmail";
import { computed, nextTick, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import type { VForm } from "vuetify/lib/components/VForm/VForm.mjs";
import { API } from "@/common-http";
import PageHeader from "@/components/PageHeader.vue";
import UserAvatar from "@/components/UserAvatar.vue";
import { AvatarError, AVATAR_ACCEPT, prepareAvatar } from "@/util/avatar";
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
const isSavingAvatar = ref(false);
const avatarInput = ref<HTMLInputElement | null>(null);
const isSavingBio = ref(false);
const BIO_MAX_LENGTH = 160;

const emailDialogOpen = ref(false);
const passwordDialogOpen = ref(false);
const email = ref("");
const bio = ref("");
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

const bioDirty = computed(() => bio.value.trim() !== (account.value?.bio ?? ""));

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
	bio.value = data.bio ?? "";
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

async function openEmailDialog() {
	email.value = account.value?.email ?? "";
	emailValid.value = false;
	emailDialogOpen.value = true;
	await nextTick();
	await emailForm.value?.validate();
}

async function openPasswordDialog() {
	currentPassword.value = "";
	newPassword.value = "";
	newPasswordConfirm.value = "";
	showCurrentPassword.value = false;
	showNewPassword.value = false;
	showNewPasswordConfirm.value = false;
	passwordValid.value = false;
	passwordDialogOpen.value = true;
	await nextTick();
	await passwordForm.value?.validate();
}

async function saveBio() {
	if (!bioDirty.value || isSavingBio.value) {
		return;
	}
	isSavingBio.value = true;
	try {
		const resp = await API.patch<OttResponseBody>("/user/account", {
			bio: bio.value.trim(),
		});
		if (!resp.data.success) {
			throw new Error("Failed to save bio");
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("account.bio-saved"),
			duration: 3000,
		});
		await refreshAccount();
	} catch (err) {
		toast.add({
			style: ToastStyle.Error,
			content: getErrorMessage(err) ?? t("account.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingBio.value = false;
	}
}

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
		emailDialogOpen.value = false;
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
		passwordDialogOpen.value = false;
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

function chooseAvatar() {
	if (!isSavingAvatar.value) {
		avatarInput.value?.click();
	}
}

async function onAvatarSelected(event: Event) {
	const input = event.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = "";
	if (!file) {
		return;
	}
	isSavingAvatar.value = true;
	try {
		const blob = await prepareAvatar(file);
		const resp = await API.put<OttResponseBody<OttApiResponseAccount>>(
			"/user/account/avatar",
			blob,
			{
				headers: { "Content-Type": blob.type },
				transformRequest: [data => data],
			},
		);
		if (!resp.data.success) {
			throw new Error("Failed to save avatar");
		}
		applyAccount(resp.data);
		toast.add({
			style: ToastStyle.Success,
			content: t("account.avatar.saved"),
			duration: 3000,
		});
	} catch (err) {
		let message = getErrorMessage(err);
		if (!message && err instanceof AvatarError) {
			message = t(`account.avatar.errors.${err.code}`);
		}
		toast.add({
			style: ToastStyle.Error,
			content: message ?? t("account.avatar.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingAvatar.value = false;
	}
}

async function removeAvatar() {
	if (isSavingAvatar.value) {
		return;
	}
	isSavingAvatar.value = true;
	try {
		const resp =
			await API.delete<OttResponseBody<OttApiResponseAccount>>("/user/account/avatar");
		if (!resp.data.success) {
			throw new Error("Failed to remove avatar");
		}
		applyAccount(resp.data);
		toast.add({
			style: ToastStyle.Success,
			content: t("account.avatar.removed"),
			duration: 3000,
		});
	} catch (err) {
		toast.add({
			style: ToastStyle.Error,
			content: getErrorMessage(err) ?? t("account.avatar.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingAvatar.value = false;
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
.account-page {
	max-width: 960px;

	:deep(.page-header) {
		margin-bottom: 1.25rem;
	}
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

.account-layout {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	align-items: start;
	gap: 1rem;
}

.account-card {
	padding: 1rem 1.1rem;
}

.card-heading {
	margin-bottom: 0.85rem;

	h2 {
		margin: 0;
		font-size: 1rem;
		font-weight: 600;
		line-height: 1.4;
	}
}

.profile-row {
	display: flex;
	align-items: center;
	gap: 0.85rem;
}

.profile-copy {
	display: flex;
	min-width: 0;
	flex-direction: column;
	gap: 0.35rem;
}

.profile-name {
	font-size: 1rem;
	font-weight: 600;
	line-height: 1.3;
	overflow-wrap: anywhere;
}

.avatar-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 0.25rem;
}

.avatar-hint {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.72rem;
	line-height: 1.45;
}

.avatar-input {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	white-space: nowrap;
	clip-path: inset(50%);
}

.bio-editor {
	display: flex;
	align-items: flex-start;
	gap: 0.5rem;
	margin-top: 0.85rem;
	padding-top: 0.85rem;
	border-top: 1px solid var(--line);
}

.bio-editor .v-text-field {
	min-width: 0;
	flex: 1;
}

.bio-editor .v-btn {
	flex: 0 0 auto;
}

.setting-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 1rem;
	padding: 0.65rem 0;

	& + & {
		border-top: 1px solid var(--line);
	}
}

.setting-copy {
	display: flex;
	min-width: 0;
	flex-direction: column;
	gap: 0.15rem;
}

.setting-label {
	font-size: 0.85rem;
	font-weight: 600;
	line-height: 1.4;
}

.setting-value {
	color: var(--muted-foreground);
	font-size: 0.78rem;
	line-height: 1.45;
	overflow-wrap: anywhere;
}

.setting-hint {
	margin: 0.15rem 0 0;
	color: var(--muted-foreground);
	font-size: 0.72rem;
	line-height: 1.45;
}

.password-fields {
	display: flex;
	flex-direction: column;
	gap: 0.55rem;
}

@media (max-width: 860px) {
	.account-layout {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
