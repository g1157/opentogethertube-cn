<template>
	<UiContainer class="account-page" :aria-busy="isLoading">
		<UiRow v-if="isLoading" justify="center">
			<UiCol cols="12" class="text-center">
				<UiSpinner indeterminate />
			</UiCol>
		</UiRow>

		<div v-else-if="loadFailed" class="account-state" role="alert" data-cy="account-load-error">
			<UiIcon :icon="mdiAlertCircleOutline" :size="36" aria-hidden="true" />
			<p>{{ $t("account.load-failed") }}</p>
			<UiButton
				color="primary"
				variant="outlined"
				:prepend-icon="mdiRefresh"
				data-cy="account-retry"
				@click="loadAccount"
			>
				{{ $t("common.retry") }}
			</UiButton>
		</div>

		<template v-else-if="account">
			<PageHeader
				:eyebrow="$t('nav.account')"
				:title="$t('account.title')"
				:description="$t('account.description')"
			/>

			<div class="account-layout">
				<UiCard class="account-card profile-card">
					<div class="card-heading">
						<h2>{{ $t("account.details") }}</h2>
					</div>

					<div class="profile-row">
						<UserAvatar :name="account.username" :src="account.avatarUrl" size="lg" />
						<div class="profile-copy">
							<div class="profile-name">{{ account.username }}</div>
							<div class="avatar-actions">
								<UiButton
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
								</UiButton>
								<UiButton
									v-if="account.avatarUrl"
									size="small"
									variant="text"
									color="error"
									:disabled="isSavingAvatar"
									data-cy="account-avatar-remove"
									@click="removeAvatar"
								>
									{{ $t("account.avatar.remove") }}
								</UiButton>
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
						<UiInput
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
						<UiButton
							size="small"
							color="primary"
							variant="tonal"
							data-cy="account-save-bio"
							:loading="isSavingBio"
							:disabled="!bioDirty || isSavingBio"
							@click="saveBio"
						>
							{{ $t("account.save-bio") }}
						</UiButton>
					</div>

					<div class="setting-row">
						<div class="setting-copy">
							<span class="setting-label">{{ $t("account.public-profile") }}</span>
							<span class="setting-value">{{
								$t("account.public-profile-hint")
							}}</span>
						</div>
						<UiSwitch
							:model-value="!account.profileHidden"
							:loading="isSavingVisibility"
							:disabled="isSavingVisibility"
							color="primary"
							hide-details
							density="compact"
							:aria-label="$t('account.public-profile')"
							data-cy="account-public-profile"
							@update:model-value="toggleProfileVisibility"
						/>
					</div>
				</UiCard>

				<UiCard class="account-card security-card">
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
						<UiButton
							size="small"
							variant="tonal"
							color="primary"
							data-cy="account-edit-email"
							@click="openEmailDialog"
						>
							{{
								account.email ? $t("account.change-email") : $t("account.add-email")
							}}
						</UiButton>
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
						<UiButton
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
						</UiButton>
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
						<UiButton
							v-if="!account.discordLinked"
							size="small"
							variant="tonal"
							color="primary"
							data-cy="account-link-discord"
							@click="goLoginDiscord"
						>
							{{ $t("account.link-discord") }}
						</UiButton>
						<UiButton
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
						</UiButton>
					</div>
				</UiCard>
			</div>

			<AccountCoWatchersCard />
			<AccountBlockedUsersCard />

			<AccountNotificationsCard />

			<AccountEmailDialog
				v-model="emailDialogOpen"
				:current-email="account.email"
				:has-password="account.hasPassword"
				@saved="refreshAccount"
			/>

			<AccountPasswordDialog
				v-model="passwordDialogOpen"
				:has-password="account.hasPassword"
				@saved="refreshAccount"
			/>
		</template>
	</UiContainer>
</template>

<script lang="ts" setup>
import { mdiAlertCircleOutline, mdiCameraOutline, mdiRefresh } from "@mdi/js";
import { AxiosError } from "axios";
import type { OttApiResponseAccount, OttResponseBody } from "ott-common/models/rest-api";
import { computed, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { API } from "@/common-http";
import AccountCoWatchersCard from "@/components/AccountCoWatchersCard.vue";
import AccountBlockedUsersCard from "@/components/AccountBlockedUsersCard.vue";
import AccountEmailDialog from "@/components/AccountEmailDialog.vue";
import AccountNotificationsCard from "@/components/AccountNotificationsCard.vue";
import AccountPasswordDialog from "@/components/AccountPasswordDialog.vue";
import PageHeader from "@/components/PageHeader.vue";
import UserAvatar from "@/components/UserAvatar.vue";
import { AvatarError, AVATAR_ACCEPT, prepareAvatar } from "@/util/avatar";
import { ToastStyle } from "@/models/toast";
import { useAppStore } from "@/store";
import { goLoginDiscord } from "@/util/discord";
import toast from "@/util/toast";

const { t } = useI18n();
const router = useRouter();
const appStore = useAppStore();

const account = ref<OttApiResponseAccount | null>(null);
const isLoading = ref(false);
const loadFailed = ref(false);
const isSavingDiscord = ref(false);
const isSavingAvatar = ref(false);
const avatarInput = ref<HTMLInputElement | null>(null);
const isSavingBio = ref(false);
const isSavingVisibility = ref(false);
const BIO_MAX_LENGTH = 160;

const emailDialogOpen = ref(false);
const passwordDialogOpen = ref(false);
const bio = ref("");

const bioDirty = computed(() => bio.value.trim() !== (account.value?.bio ?? ""));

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
	bio.value = data.bio ?? "";
	if (appStore.user) {
		appStore.login({
			...appStore.user,
			username: data.username,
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

function openEmailDialog() {
	emailDialogOpen.value = true;
}

function openPasswordDialog() {
	passwordDialogOpen.value = true;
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

async function toggleProfileVisibility(value: boolean | null) {
	if (!account.value || isSavingVisibility.value) {
		return;
	}
	const nextHidden = value !== true;
	isSavingVisibility.value = true;
	try {
		const resp = await API.patch("/user/account", { profileHidden: nextHidden });
		if (!resp.data.success) {
			throw new Error("Failed to update profile visibility");
		}
		account.value.profileHidden = nextHidden;
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: t("account.save-failed"),
			duration: 4000,
		});
	} finally {
		isSavingVisibility.value = false;
	}
}

onMounted(() => {
	void loadAccount();
});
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

.bio-editor .ott-field {
	min-width: 0;
	flex: 1;
}

.bio-editor .ott-btn {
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

@media (max-width: 860px) {
	.account-layout {
		grid-template-columns: minmax(0, 1fr);
	}
}
</style>
