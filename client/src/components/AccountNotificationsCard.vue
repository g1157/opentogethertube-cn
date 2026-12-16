<template>
	<v-card class="account-card notifications-card">
		<div class="card-heading">
			<h2>{{ $t("account.notifications.title") }}</h2>
		</div>
		<p class="setting-value">{{ $t("account.notifications.description") }}</p>
		<div v-if="pushLoading" class="setting-row">
			<v-progress-circular indeterminate size="18" />
		</div>
		<p
			v-else-if="!pushConfig"
			class="setting-hint"
			role="alert"
			data-cy="account-push-load-failed"
		>
			{{ $t("account.notifications.load-failed") }}
		</p>
		<p v-else-if="!pushConfig.enabled" class="setting-hint" data-cy="account-push-unavailable">
			{{ $t("account.notifications.server-disabled") }}
		</p>
		<p
			v-else-if="pushSupport === 'unsupported'"
			class="setting-hint"
			data-cy="account-push-unavailable"
		>
			{{ $t("account.notifications.unsupported") }}
		</p>
		<template v-else>
			<div class="setting-row">
				<div class="setting-copy">
					<span class="setting-label">{{ $t("account.notifications.toggle") }}</span>
					<span class="setting-value">
						{{
							pushEnabled
								? $t("account.notifications.enabled-hint")
								: $t("account.notifications.disabled-hint")
						}}
					</span>
				</div>
				<v-switch
					:model-value="pushEnabled"
					:disabled="pushBusy || pushSupport === 'denied'"
					:loading="pushBusy"
					color="primary"
					hide-details
					density="compact"
					:aria-label="$t('account.notifications.toggle')"
					data-cy="account-push-toggle"
					@update:model-value="togglePush"
				/>
			</div>
			<p
				v-if="pushSupport === 'denied'"
				class="setting-hint"
				role="alert"
				data-cy="account-push-denied"
			>
				{{ $t("account.notifications.denied") }}
			</p>
		</template>
		<div v-if="preferencesAvailable" class="setting-row">
			<div class="setting-copy">
				<span class="setting-label">
					{{ $t("account.notifications.screening-reminders") }}
				</span>
				<span class="setting-value">
					{{ $t("account.notifications.screening-reminders-hint") }}
				</span>
			</div>
			<v-switch
				:model-value="screeningReminders"
				:disabled="preferencesBusy"
				:loading="preferencesBusy"
				color="primary"
				hide-details
				density="compact"
				:aria-label="$t('account.notifications.screening-reminders')"
				data-cy="account-screening-reminders"
				@update:model-value="toggleScreeningReminders"
			/>
		</div>
	</v-card>
</template>

<script lang="ts" setup>
import { onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import { ToastStyle } from "@/models/toast";
import {
	disablePushNotifications,
	enablePushNotifications,
	getPushConfig,
	getPushSupportState,
	isPushEnabled,
	type PushConfig,
	type PushSupportState,
} from "@/util/push-notifications";
import toast from "@/util/toast";

const { t, locale } = useI18n();

const pushConfig = ref<PushConfig | null>(null);
const pushSupport = ref<PushSupportState>(getPushSupportState());
const pushEnabled = ref(false);
const pushLoading = ref(true);
const pushBusy = ref(false);
const screeningReminders = ref(true);
const preferencesAvailable = ref(false);
const preferencesBusy = ref(false);

async function loadPushState() {
	pushLoading.value = true;
	try {
		pushSupport.value = getPushSupportState();
		try {
			pushConfig.value = await getPushConfig();
			pushEnabled.value = pushConfig.value.enabled ? await isPushEnabled() : false;
		} catch {
			pushConfig.value = null;
			pushEnabled.value = false;
		}
		try {
			const resp = await API.get("/notifications/preferences");
			if (resp.data.success) {
				screeningReminders.value = resp.data.screeningReminders;
				preferencesAvailable.value = true;
			}
		} catch {
			preferencesAvailable.value = false;
		}
	} finally {
		pushLoading.value = false;
	}
}

async function toggleScreeningReminders(value: boolean | null) {
	const next = value === true;
	const previous = screeningReminders.value;
	screeningReminders.value = next;
	preferencesBusy.value = true;
	try {
		const resp = await API.put("/notifications/preferences", {
			screeningReminders: next,
			locale: locale.value,
		});
		if (!resp.data.success) {
			throw new Error("Failed to update notification preferences");
		}
	} catch {
		screeningReminders.value = previous;
		toast.add({
			style: ToastStyle.Error,
			content: t("account.notifications.save-failed"),
			duration: 4000,
		});
	} finally {
		preferencesBusy.value = false;
	}
}

async function togglePush(value: boolean | null) {
	if (pushBusy.value) {
		return;
	}
	pushBusy.value = true;
	try {
		if (value) {
			const result = await enablePushNotifications();
			pushSupport.value = getPushSupportState();
			if (result === "enabled") {
				pushEnabled.value = true;
				toast.add({
					style: ToastStyle.Success,
					content: t("account.notifications.enabled"),
					duration: 3000,
				});
			} else {
				pushEnabled.value = false;
				toast.add({
					style: ToastStyle.Error,
					content:
						result === "denied"
							? t("account.notifications.denied")
							: result === "unsupported"
								? t("account.notifications.unsupported")
								: t("account.notifications.save-failed"),
					duration: 4000,
				});
			}
		} else {
			await disablePushNotifications();
			pushEnabled.value = false;
		}
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: t("account.notifications.save-failed"),
			duration: 4000,
		});
	} finally {
		pushBusy.value = false;
	}
}

onMounted(() => {
	void loadPushState();
});
</script>

<style lang="scss" scoped>
.account-card {
	padding: 1rem 1.1rem;
}

.notifications-card {
	grid-column: 1 / -1;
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
</style>
