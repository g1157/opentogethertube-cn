<template>
	<v-dialog
		:model-value="modelValue"
		max-width="420"
		:persistent="submitting"
		:aria-label="$t('room-password.enter-title')"
		@update:model-value="$emit('update:modelValue', $event)"
	>
		<v-card>
			<v-form @submit.prevent="submit">
				<v-card-title>{{ $t("room-password.enter-title") }}</v-card-title>
				<v-card-text>
					<p class="room-password-hint">{{ $t("room-password.enter-hint") }}</p>
					<PasswordField
						ref="passwordField"
						v-model="password"
						:label="$t('room-password.field-label')"
						autocomplete="current-password"
						variant="outlined"
						density="comfortable"
						autofocus
						:error-messages="error"
						toggle-data-cy="btn-toggle-join-room-password"
						data-cy="input-join-room-password"
					/>
				</v-card-text>
				<v-card-actions>
					<v-spacer />
					<v-btn
						variant="text"
						:disabled="submitting"
						@click="$emit('update:modelValue', false)"
						data-cy="btn-cancel-join-room-password"
					>
						{{ $t("common.cancel") }}
					</v-btn>
					<v-btn
						type="submit"
						variant="flat"
						color="primary"
						:loading="submitting"
						:disabled="password.length < 1"
						data-cy="btn-submit-join-room-password"
					>
						{{ $t("room-password.enter-action") }}
					</v-btn>
				</v-card-actions>
			</v-form>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { ref, watch } from "vue";
import { API } from "@/common-http";
import { useI18n } from "vue-i18n";
import { serverErrorMessage } from "@/util/server-error";
import PasswordField from "@/components/PasswordField.vue";

const props = defineProps<{ modelValue: boolean; roomName: string }>();
const emit = defineEmits<{
	"update:modelValue": [value: boolean];
	"verified": [];
}>();

const { t } = useI18n();
const passwordField = ref<{ resetVisibility(): void } | null>(null);
const password = ref("");
const error = ref("");
const submitting = ref(false);

watch(
	() => props.modelValue,
	open => {
		if (!open) {
			password.value = "";
			error.value = "";
			passwordField.value?.resetVisibility();
		}
	},
);

watch(password, () => {
	if (error.value) {
		error.value = "";
	}
});

async function submit() {
	if (submitting.value || password.value.length === 0) {
		return;
	}
	submitting.value = true;
	error.value = "";
	try {
		await API.post(`/room/${encodeURIComponent(props.roomName)}/password`, {
			password: password.value,
		});
		password.value = "";
		emit("verified");
	} catch (err) {
		const apiError = (
			err as { response?: { data?: { error?: { name?: unknown; message?: unknown } } } }
		)?.response?.data?.error;
		error.value = apiError ? serverErrorMessage(apiError) : t("errors.network").toString();
	} finally {
		submitting.value = false;
	}
}
</script>

<style lang="scss" scoped>
.room-password-hint {
	margin: 0 0 12px;
	color: var(--muted-foreground);
	font-size: 0.9rem;
	line-height: 1.5;
}
</style>
