<template>
	<section class="emby-transcoder-box" data-cy="emby-transcoder-box">
		<div class="emby-transcoder-head">
			<span class="emby-section-label">
				{{ t("emby-browser.transcoder-title") }}
			</span>
			<UiChip v-if="configured" size="x-small" color="success" variant="tonal">
				{{ t("emby-browser.transcoder-configured-badge") }}
			</UiChip>
		</div>
		<p class="emby-transcoder-help">{{ t("emby-browser.transcoder-help") }}</p>
		<div class="emby-transcoder-fields">
			<UiInput
				v-model="urlInput"
				:label="t('emby-browser.transcoder-url')"
				:placeholder="t('emby-browser.transcoder-url-placeholder')"
				inputmode="url"
				variant="outlined"
				density="compact"
				hide-details
				data-cy="emby-transcoder-url"
				@update:model-value="persistTranscoderConfig"
			/>
			<UiInput
				v-model="tokenInput"
				:label="t('emby-browser.transcoder-token')"
				:type="showToken ? 'text' : 'password'"
				variant="outlined"
				density="compact"
				hide-details
				data-cy="emby-transcoder-token"
				@update:model-value="persistTranscoderConfig"
			>
				<template #append-inner>
					<UiButton
						icon
						variant="text"
						size="x-small"
						tabindex="-1"
						@click="showToken = !showToken"
					>
						<UiIcon :icon="showToken ? mdiEyeOffOutline : mdiEyeOutline" size="18" />
					</UiButton>
				</template>
			</UiInput>
			<UiSelect
				v-model="modeInput"
				:items="modeOptions"
				item-title="title"
				item-value="value"
				:label="t('emby-browser.transcoder-mode')"
				variant="outlined"
				density="compact"
				hide-details
				data-cy="emby-transcoder-mode"
				@update:model-value="persistTranscoderConfig"
			/>
		</div>
		<div class="emby-transcoder-actions">
			<UiButton
				size="small"
				variant="tonal"
				color="primary"
				:loading="testingTranscoder"
				:disabled="urlInput.trim() === ''"
				data-cy="emby-transcoder-test"
				@click="testTranscoder"
			>
				{{ t("emby-browser.transcoder-test") }}
			</UiButton>
			<UiButton
				v-if="urlInput.trim() !== '' || tokenInput.trim() !== ''"
				size="small"
				variant="text"
				data-cy="emby-transcoder-clear"
				@click="clearTranscoder"
			>
				{{ t("emby-browser.transcoder-clear") }}
			</UiButton>
			<span
				v-if="statusText"
				class="emby-transcoder-status"
				:class="`emby-transcoder-status-${statusKind}`"
				data-cy="emby-transcoder-status"
			>
				{{ statusText }}
			</span>
		</div>
	</section>
</template>

<script lang="ts" setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
import { describeEmbyError } from "@/util/emby-browser";
import {
	checkTranscoderHealth,
	loadTranscoderConfig,
	normalizeTranscoderUrl,
	saveTranscoderConfig,
	type TranscoderConfig,
	type TranscoderMode,
} from "@/util/transcoder";

const props = defineProps<{
	configured: boolean;
	initial?: TranscoderConfig;
}>();

const emit = defineEmits<{
	"update:config": [config: TranscoderConfig];
}>();

const { t } = useI18n();
const initial = props.initial ?? loadTranscoderConfig();
const urlInput = ref(initial.url);
const tokenInput = ref(initial.token);
const modeInput = ref<TranscoderMode>(initial.mode);
const showToken = ref(false);
const testingTranscoder = ref(false);
const statusText = ref("");
const statusKind = ref<"ok" | "warn" | "error">("ok");

const modeOptions = computed(() => [
	{ value: "auto" as TranscoderMode, title: t("emby-browser.transcoder-mode-auto") },
	{ value: "remux" as TranscoderMode, title: t("emby-browser.transcoder-mode-remux") },
	{ value: "transcode" as TranscoderMode, title: t("emby-browser.transcoder-mode-transcode") },
]);

function persistTranscoderConfig(): void {
	statusText.value = "";
	const config: TranscoderConfig = {
		url: urlInput.value,
		token: tokenInput.value,
		mode: modeInput.value,
	};
	saveTranscoderConfig(config);
	emit("update:config", config);
}

function clearTranscoder(): void {
	urlInput.value = "";
	tokenInput.value = "";
	modeInput.value = "auto";
	statusText.value = "";
	persistTranscoderConfig();
}

async function testTranscoder(): Promise<void> {
	if (testingTranscoder.value) {
		return;
	}
	testingTranscoder.value = true;
	statusText.value = "";
	try {
		const normalized = normalizeTranscoderUrl(urlInput.value);
		urlInput.value = normalized;
		persistTranscoderConfig();
		const health = await checkTranscoderHealth(normalized, tokenInput.value);
		if (health.authRequired && !health.authorized) {
			statusKind.value = "warn";
			statusText.value = t("emby-browser.transcoder-status-unauthorized");
		} else {
			statusKind.value = "ok";
			statusText.value = t("emby-browser.transcoder-status-ok");
		}
	} catch (value) {
		statusKind.value = "error";
		statusText.value = describeEmbyError(value, t);
	} finally {
		testingTranscoder.value = false;
	}
}
</script>

<style scoped>
.emby-section-label {
	text-transform: uppercase;
	letter-spacing: 0.06em;
	font-size: 0.78rem;
	font-weight: 700;
	color: rgba(var(--v-theme-on-surface), 0.72);
}

.emby-transcoder-box {
	display: flex;
	flex-direction: column;
	gap: 10px;
	margin-bottom: 14px;
	padding: 14px;
	border-radius: 10px;
	border: 1px solid rgba(var(--v-border-color), 0.28);
	background: rgba(var(--v-theme-on-surface), 0.03);
}

.emby-transcoder-head {
	display: flex;
	align-items: center;
	gap: 8px;
}

.emby-transcoder-help {
	margin: 0;
	font-size: 0.85rem;
	line-height: 1.45;
	color: rgba(var(--v-theme-on-surface), 0.72);
}

.emby-transcoder-fields {
	display: grid;
	grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr);
	gap: 10px;
}

.emby-transcoder-actions {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-wrap: wrap;
}

.emby-transcoder-status {
	font-size: 0.85rem;
}

.emby-transcoder-status-ok {
	color: rgb(var(--v-theme-success));
}

.emby-transcoder-status-warn {
	color: rgb(var(--v-theme-warning));
}

.emby-transcoder-status-error {
	color: rgb(var(--v-theme-error));
}

@media (max-width: 640px) {
	.emby-transcoder-fields {
		grid-template-columns: 1fr;
	}
}
</style>
