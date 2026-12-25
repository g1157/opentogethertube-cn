<template>
	<UiDialog
		:model-value="modelValue"
		max-width="420"
		@update:model-value="$emit('update:modelValue', $event)"
	>
		<UiCard>
			<div class="ott-dialog-header">
				<UiCardTitle>{{ $t("room-password.enter-title") }}</UiCardTitle>
				<UiButton
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					@click="$emit('update:modelValue', false)"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</div>
			<UiCardText>
				<p class="text-body-2 mb-3">{{ $t("room-password.enter-hint") }}</p>
				<UiInput
					v-model="password"
					:type="showPassword ? 'text' : 'password'"
					:label="$t('room-password.field-label')"
					autocomplete="current-password"
					:error-messages="error"
					@keydown.enter="submit"
					data-cy="input-join-room-password"
				>
					<template #append-inner>
						<UiButton
							type="button"
							:icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline"
							variant="text"
							size="x-small"
							:aria-label="
								$t(showPassword ? 'room-password.hide' : 'room-password.show')
							"
							:aria-pressed="showPassword"
							data-cy="btn-toggle-join-room-password"
							@click="showPassword = !showPassword"
						/>
					</template>
				</UiInput>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton
					variant="text"
					@click="$emit('update:modelValue', false)"
					data-cy="btn-cancel-join-room-password"
				>
					{{ $t("common.cancel") }}
				</UiButton>
				<UiButton
					variant="text"
					color="primary"
					:loading="submitting"
					:disabled="password.length < 1"
					@click="submit"
					data-cy="btn-submit-join-room-password"
				>
					{{ $t("room-password.enter-action") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { mdiClose, mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { ref } from "vue";
import { API } from "@/common-http";
import { useI18n } from "vue-i18n";
import { serverErrorMessage } from "@/util/server-error";

const props = defineProps<{ modelValue: boolean; roomName: string }>();
const emit = defineEmits(["update:modelValue", "verified"]);

const { t } = useI18n();
const password = ref("");
const showPassword = ref(false);
const error = ref("");
const submitting = ref(false);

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
		const apiError = err?.response?.data?.error;
		error.value = apiError ? serverErrorMessage(apiError) : t("errors.network").toString();
	} finally {
		submitting.value = false;
	}
}
</script>
