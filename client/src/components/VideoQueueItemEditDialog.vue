<template>
	<UiDialog
		:model-value="modelValue"
		max-width="480"
		data-cy="edit-preview-dialog"
		@update:model-value="emit('update:modelValue', $event)"
	>
		<UiCard>
			<div class="ott-dialog-header">
				<UiCardTitle>{{ $t("video-queue-item.edit.title") }}</UiCardTitle>
				<UiButton
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					@click="emit('update:modelValue', false)"
				>
					<UiIcon :icon="mdiClose" />
				</UiButton>
			</div>
			<UiCardText>
				<UiInput
					v-if="isUrlEditable"
					v-model="editedVideoUrl"
					:label="$t('video-queue-item.edit.video-url')"
					variant="underlined"
					:hint="$t('video-queue-item.edit.video-url-hint')"
					:persistent-hint="true"
					:readonly="isEdgePreview"
					data-cy="edit-video-url"
				/>
				<UiInput
					v-else
					:model-value="item.id"
					:label="$t('video-queue-item.edit.video-id')"
					variant="underlined"
					readonly
					data-cy="edit-video-id"
				/>
				<UiInput
					v-model="editedSubtitleUrl"
					:label="$t('video-queue-item.edit.subtitle-url')"
					variant="underlined"
					clearable
					:disabled="!supportsSubtitleUrl"
					:hint="$t('video-queue-item.edit.subtitle-url-supported-services')"
					:persistent-hint="true"
					data-cy="edit-subtitle-url"
				/>
				<div v-if="canUploadSubtitle" class="subtitle-upload-row">
					<input
						ref="subtitleFileInput"
						type="file"
						accept=".vtt,.ass,.ssa,.srt,text/vtt"
						class="d-none"
						@change="onSubtitleFileSelected"
						data-cy="edit-subtitle-file"
					/>
					<UiButton
						variant="tonal"
						size="small"
						:loading="isUploadingSubtitle"
						@click="subtitleFileInput?.click()"
						data-cy="edit-subtitle-upload"
					>
						{{ $t("video-queue-item.edit.upload-subtitle") }}
					</UiButton>
					<span class="text-caption">{{
						$t(
							isCurrent
								? "video-queue-item.edit.upload-subtitle-hint-current"
								: "video-queue-item.edit.upload-subtitle-hint",
						)
					}}</span>
				</div>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton @click="emit('update:modelValue', false)" data-cy="edit-cancel">{{
					$t("common.cancel")
				}}</UiButton>
				<UiButton
					color="primary"
					:loading="isLoadingEdit"
					@click="saveEdit"
					data-cy="edit-save"
					>{{ $t("common.save") }}</UiButton
				>
			</UiCardActions>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import axios from "axios";
import { API } from "@/common-http";
import { getAuthToken } from "@/util/token";
import { ToastStyle } from "@/models/toast";
import type { ClientVideoMetadata, QueueItem } from "ott-common/models/video";
import { MAX_SUBTITLE_UPLOAD_BYTES } from "ott-common/constants";
import { useRoomStore } from "@/store";
import toast from "@/util/toast";
import { serverErrorMessage } from "@/util/server-error";
import { decodeSubtitleFile } from "@/util/subtitle-encoding";
import { isEdgePreview } from "@/edge-preview";

const HTTP_URL_PREFIX = /^https?:\/\//i;

const props = defineProps<{
	modelValue: boolean;
	item: QueueItem;
	isPreview: boolean;
	canEditItem: boolean;
	isCurrent?: boolean;
}>();

const emit = defineEmits<{
	"update:modelValue": [open: boolean];
	"result": [success: boolean];
	"preview-update": [patch: { subtitleUrl?: string; id?: string }];
}>();

const { t } = useI18n();
const roomStore = useRoomStore();

const isLoadingEdit = ref(false);
const editedSubtitleUrl = ref(props.isPreview ? "" : (props.item.subtitleUrl ?? ""));
const editedVideoUrl = ref(props.item.id);
const subtitleFileInput = ref<HTMLInputElement | null>(null);
const isUploadingSubtitle = ref(false);

const isUrlEditable = computed(() => ["direct", "hls", "dash"].includes(props.item.service));
const supportsSubtitleUrl = computed(() =>
	["direct", "hls", "dash", "googledrive"].includes(props.item.service),
);
const canUploadSubtitle = computed(
	() => !isEdgePreview && !props.isPreview && supportsSubtitleUrl.value && props.canEditItem,
);

// Ensure that the edited fields reflect the current item after a failed update request.
watch(
	() => props.modelValue,
	open => {
		if (!open) {
			return;
		}
		editedVideoUrl.value = props.item.id;
		if (!props.isPreview) {
			editedSubtitleUrl.value = props.item.subtitleUrl ?? "";
		}
	},
);

function buildSourceMetadata(source: QueueItem): ClientVideoMetadata | undefined {
	if (!source.title || !source.mime) {
		return undefined;
	}
	const metadata: ClientVideoMetadata = {
		title: source.title,
		mime: source.mime,
	};
	if (source.description) {
		metadata.description = source.description;
	}
	if (typeof source.length === "number" && source.length > 0) {
		metadata.length = source.length;
	}
	if (source.isLive) {
		metadata.isLive = true;
	}
	if (source.width) {
		metadata.width = source.width;
	}
	if (source.height) {
		metadata.height = source.height;
	}
	if (source.cors !== undefined) {
		metadata.cors = source.cors;
	}
	if (source.mediaAccess) {
		metadata.mediaAccess = source.mediaAccess;
	}
	if (source.thumbnail && HTTP_URL_PREFIX.test(source.thumbnail)) {
		metadata.thumbnail = source.thumbnail;
	}
	return metadata;
}

function getEditPostData() {
	const subtitleUrl = (editedSubtitleUrl.value ?? "").trim();
	return {
		service: props.item.service,
		id: props.item.id,
		// Updating an item treats an emptied field as an explicit clear (null).
		subtitleUrl: subtitleUrl === "" ? null : subtitleUrl,
	};
}

async function onSubtitleFileSelected(event: Event) {
	const input = event.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = "";
	if (!file) {
		return;
	}
	if (file.size > MAX_SUBTITLE_UPLOAD_BYTES) {
		toast.add({
			style: ToastStyle.Error,
			content: t("video-queue-item.messages.subtitle-too-large").toString(),
			duration: 6000,
		});
		return;
	}
	isUploadingSubtitle.value = true;
	try {
		const content = await decodeSubtitleFile(file);
		const resp = await API.post(`/room/${roomStore.name}/subtitle`, content, {
			params: { filename: file.name },
			headers: { "Content-Type": "text/plain" },
			transformRequest: [
				(data, headers) => {
					const token = getAuthToken();
					if (token) {
						headers.Authorization = `Bearer ${token}`;
					}
					return data;
				},
			],
		});
		const url = resp.data?.url;
		if (!resp.data?.success || typeof url !== "string") {
			throw new Error("Subtitle upload did not return a URL");
		}
		editedSubtitleUrl.value = url;
		if (props.isCurrent) {
			await applyCurrentSubtitle(url);
		} else {
			toast.add({
				style: ToastStyle.Success,
				content: t("video-queue-item.messages.subtitle-uploaded").toString(),
				duration: 5000,
			});
		}
	} catch (e) {
		if (axios.isAxiosError(e)) {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(e.response?.data?.error),
				duration: 6000,
			});
		} else {
			console.error("Failed to upload subtitle", e);
			toast.add({
				style: ToastStyle.Error,
				content: t("video-queue-item.messages.subtitle-upload-failed").toString(),
				duration: 6000,
			});
		}
	} finally {
		isUploadingSubtitle.value = false;
	}
}

async function applyCurrentSubtitle(url: string) {
	try {
		const resp = await API.patch(`/room/${roomStore.name}/queue`, {
			service: props.item.service,
			id: props.item.id,
			subtitleUrl: url,
		});
		const success = Boolean(resp.data?.success);
		emit("result", success);
		if (!success) {
			throw new Error("Failed to update current subtitle");
		}
		if (
			roomStore.currentSource?.service === props.item.service &&
			roomStore.currentSource?.id === props.item.id
		) {
			roomStore.currentSource.subtitleUrl = url;
		}
		toast.add({
			style: ToastStyle.Success,
			content: t("video-queue-item.messages.subtitle-uploaded-applied").toString(),
			duration: 5000,
		});
	} catch (e) {
		emit("result", false);
		if (axios.isAxiosError(e)) {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(e.response?.data?.error),
				duration: 6000,
			});
		} else {
			console.error("Failed to apply uploaded subtitle", e);
			toast.add({
				style: ToastStyle.Error,
				content: t("video-queue-item.messages.subtitle-upload-failed").toString(),
				duration: 6000,
			});
		}
	}
}

async function saveEdit() {
	if (props.isPreview) {
		// Update the subtitle URL for playNow(); an emptied field means "no subtitle".
		emit("preview-update", {
			subtitleUrl: editedSubtitleUrl.value.trim() || undefined,
			id:
				isUrlEditable.value && !isEdgePreview
					? editedVideoUrl.value.trim() || undefined
					: undefined,
		});
		emit("update:modelValue", false);
		return;
	}
	const nextUrl = isEdgePreview ? props.item.id : editedVideoUrl.value.trim();
	if (!isEdgePreview && isUrlEditable.value && nextUrl.length === 0) {
		toast.add({
			style: ToastStyle.Error,
			content: t("video-queue-item.edit.video-url-required").toString(),
			duration: 6000,
		});
		return;
	}
	isLoadingEdit.value = true;
	try {
		const body: Record<string, unknown> = { ...getEditPostData() };
		if (!isEdgePreview && isUrlEditable.value && nextUrl !== props.item.id) {
			const source: Record<string, unknown> = {
				service: props.item.service,
				id: nextUrl,
			};
			const metadata = buildSourceMetadata(props.item);
			if (metadata) {
				source.metadata = metadata;
			}
			body.source = source;
		}
		const resp = await API.patch(`/room/${roomStore.name}/queue`, body);
		emit("result", Boolean(resp.data.success));
		emit("update:modelValue", false);
		toast.add({
			style: ToastStyle.Success,
			content: t("video-queue-item.messages.video-updated").toString(),
			duration: 5000,
		});
	} catch (e) {
		emit("result", false);
		if (axios.isAxiosError(e)) {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(e.response?.data?.error),
				duration: 6000,
			});
		} else {
			console.error("Failed to update the queue item", e);
		}
	}
	isLoadingEdit.value = false;
}
</script>

<style lang="scss" scoped>
.subtitle-upload-row {
	display: flex;
	align-items: center;
	gap: 12px;
	flex-wrap: wrap;
	margin-bottom: 12px;
}
</style>
