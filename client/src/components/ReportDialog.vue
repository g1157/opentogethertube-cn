<template>
	<UiDialog
		:model-value="modelValue"
		max-width="460"
		@update:model-value="value => emit('update:modelValue', value)"
	>
		<UiCard class="report-dialog">
			<div class="ott-dialog-header">
				<UiCardTitle class="report-title">{{ $t("report.title") }}</UiCardTitle>
				<UiButton
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					:disabled="busy"
					@click="close"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</div>
			<UiCardText>
				<p class="report-target">
					{{ $t("report.target", { name: targetLabel || targetId }) }}
				</p>
				<UiSelect
					v-model="reason"
					:items="reasonOptions"
					item-title="label"
					item-value="value"
					:label="$t('report.reason')"
					variant="outlined"
					density="compact"
					hide-details="auto"
					data-cy="report-reason"
				/>
				<UiTextarea
					v-model="details"
					:label="$t('report.details')"
					:placeholder="$t('report.details-placeholder')"
					maxlength="1000"
					rows="3"
					auto-grow
					variant="outlined"
					density="compact"
					hide-details="auto"
					class="mt-3"
					data-cy="report-details"
				/>
				<UiAlert
					v-if="failed"
					type="error"
					variant="tonal"
					class="mt-3"
					role="alert"
					data-cy="report-error"
				>
					{{ $t("report.failed") }}
				</UiAlert>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton variant="text" :disabled="busy" @click="close">
					{{ $t("common.cancel") }}
				</UiButton>
				<UiButton
					color="error"
					variant="flat"
					:loading="busy"
					:disabled="busy || !reason"
					data-cy="report-submit"
					@click="submit"
				>
					{{ $t("report.submit") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
	</UiDialog>
</template>

<script setup lang="ts">
import { mdiClose } from "@mdi/js";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ReportReason, ReportTargetType } from "ott-common/models/types";
import { API } from "@/common-http";
import { useToastStore } from "@/store";
import { ToastStyle } from "@/models/toast";

const props = withDefaults(
	defineProps<{
		modelValue: boolean;
		targetType: ReportTargetType;
		targetId: string;
		targetLabel?: string;
	}>(),
	{
		targetLabel: "",
	},
);

const emit = defineEmits<{
	"update:modelValue": [value: boolean];
	"submitted": [];
}>();

const toastStore = useToastStore();
const { t } = useI18n();
const reason = ref<ReportReason>("spam");
const details = ref("");
const busy = ref(false);
const failed = ref(false);

const reasonOptions = computed(() => [
	{ value: "spam", label: t("report.reasons.spam") },
	{ value: "harassment", label: t("report.reasons.harassment") },
	{ value: "impersonation", label: t("report.reasons.impersonation") },
	{ value: "content", label: t("report.reasons.content") },
	{ value: "other", label: t("report.reasons.other") },
]);

watch(
	() => props.modelValue,
	open => {
		if (open) {
			reason.value = "spam";
			details.value = "";
			failed.value = false;
		}
	},
);

function close() {
	emit("update:modelValue", false);
}

async function submit() {
	if (busy.value) {
		return;
	}
	busy.value = true;
	failed.value = false;
	try {
		const resp = await API.post("/reports", {
			targetType: props.targetType,
			targetId: props.targetId,
			reason: reason.value,
			details: details.value.trim() || undefined,
		});
		if (!resp.data.success) {
			throw new Error("Report failed");
		}
		emit("submitted");
		close();
		toastStore.addToast({
			style: ToastStyle.Success,
			content: t("report.success"),
			duration: 3000,
		});
	} catch {
		failed.value = true;
	} finally {
		busy.value = false;
	}
}
</script>

<style scoped>
.report-title {
	font-size: 1.05rem;
	font-weight: 600;
}
.report-target {
	margin-bottom: 0.75rem;
	color: var(--muted-foreground);
	font-size: 0.85rem;
	overflow-wrap: anywhere;
}
</style>
