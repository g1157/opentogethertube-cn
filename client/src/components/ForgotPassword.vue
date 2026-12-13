<template>
	<v-btn variant="text" size="small" color="primary" class="px-0">
		{{ $t("login-form.change-password.forgot") }}

		<v-dialog
			activator="parent"
			v-model="showForgotPassword"
			max-width="420"
			:aria-label="$t('login-form.change-password.forgot')"
		>
			<v-card>
				<v-card-title class="forgot-header">
					<span>{{ $t("login-form.change-password.forgot") }}</span>
					<v-btn
						icon
						variant="text"
						size="small"
						:aria-label="$t('common.close')"
						@click="showForgotPassword = false"
					>
						<v-icon :icon="mdiClose" />
					</v-btn>
				</v-card-title>
				<v-form @submit.prevent="startPasswordReset">
					<v-card-text class="forgot-body">
						<p class="forgot-prompt">{{ $t("login-form.change-password.prompt") }}</p>
						<v-text-field
							:loading="isLoading"
							:label="$t('login-form.email')"
							type="email"
							inputmode="email"
							autocomplete="email"
							variant="outlined"
							density="comfortable"
							v-model="email"
						/>
						<v-text-field
							:loading="isLoading"
							:label="$t('login-form.username')"
							autocomplete="username"
							variant="outlined"
							density="comfortable"
							v-model="username"
						/>
					</v-card-text>
					<v-card-actions>
						<v-spacer />
						<v-btn variant="text" @click="showForgotPassword = false">
							{{ $t("common.cancel") }}
						</v-btn>
						<v-btn
							type="submit"
							color="primary"
							variant="flat"
							:disabled="!canSubmit"
							:loading="isLoading"
						>
							{{ $t("login-form.change-password.reset") }}
						</v-btn>
					</v-card-actions>
				</v-form>
			</v-card>
		</v-dialog>
	</v-btn>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import { computed, ref } from "vue";
import type { OttResponseBody } from "ott-common/models/rest-api";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { API } from "@/common-http";
import { useI18n } from "vue-i18n";

const i18n = useI18n();

const email = ref("");
const username = ref("");

const showForgotPassword = ref(false);
const isLoading = ref(false);

const emit = defineEmits<{ "password-reset": [] }>();
const canSubmit = computed(() => Boolean(email.value.trim() || username.value.trim()));

async function startPasswordReset() {
	if (isLoading.value || !canSubmit.value) {
		return;
	}
	isLoading.value = true;
	try {
		const trimmedEmail = email.value.trim();
		const trimmedUsername = username.value.trim();
		const resp = await API.post<OttResponseBody>("/user/recover/start", {
			email: trimmedEmail || undefined,
			username: trimmedUsername || undefined,
		});

		if (resp.data.success) {
			showForgotPassword.value = false;

			email.value = "";
			username.value = "";
			toast.add({
				style: ToastStyle.Success,
				content: i18n.t("login-form.change-password.sent"),
				duration: 5000,
			});
			emit("password-reset");
		} else {
			toast.add({
				style: ToastStyle.Error,
				content: i18n.t("login-form.change-password.failed"),
				duration: 5000,
			});
		}
	} catch {
		toast.add({
			style: ToastStyle.Error,
			content: i18n.t("login-form.change-password.failed"),
			duration: 5000,
		});
	} finally {
		isLoading.value = false;
	}
}
</script>

<style lang="scss" scoped>
.forgot-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
}

.forgot-body {
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.forgot-prompt {
	margin: 0 0 8px;
	color: var(--muted-foreground);
	font-size: 0.9rem;
	line-height: 1.5;
}
</style>
