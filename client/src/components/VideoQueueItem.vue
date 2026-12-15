<template>
	<div class="video" :class="{ preview: isPreview }">
		<div v-if="!isPreview && !hideAllButtons" class="queue-number">
			<span
				class="drag-handle"
				v-if="canReorder"
				role="button"
				tabindex="0"
				:aria-label="
					$t('video-queue-item.reorder', {
						position: (index ?? 0) + 1,
						total: store.state.room.queue.length,
					})
				"
				aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
				@keydown.alt.up.prevent="moveUp"
				@keydown.alt.down.prevent="moveDown"
			>
				<span aria-hidden="true">{{ order }}</span>
				<v-icon :icon="mdiDragVertical" size="20" />
			</span>
			<span v-else>{{ order }}</span>
		</div>
		<v-img
			v-if="item.thumbnail && !thumbnailHasError"
			class="queue-cover"
			:src="item.thumbnail"
			alt=""
			cover
			@error="onThumbnailError"
		/>
		<div class="meta-container">
			<div>
				<div class="video-title" :title="displayTitle">{{ displayTitle }}</div>
				<div class="video-meta">
					<span v-if="localizedDescription" class="description">{{
						localizedDescription
					}}</span>
					<span v-if="item.startAt" class="video-start-at">
						{{ $t("video-queue-item.start-at", { timestamp: videoStartAt }) }}
					</span>
				</div>
				<div v-if="renderedTarget" class="render-target" data-cy="preview-render-target">
					{{
						$t("add-preview.render-target", {
							size: `${renderedTarget.width}×${renderedTarget.height}`,
							scale: renderedTarget.scale.toFixed(1),
						})
					}}
				</div>
				<div v-if="item.service === 'googledrive'" class="experimental">
					{{ $t("video-queue-item.experimental") }}
				</div>
				<div
					v-if="requiresOriginReferer"
					class="media-access-warning"
					data-cy="media-access-warning"
				>
					{{ $t("video-queue-item.media-access-warning") }}
				</div>
			</div>
		</div>
		<span class="video-length">{{ videoLength }}</span>
		<div v-if="!hideAllButtons" class="queue-actions">
			<div class="button-container">
				<v-btn
					class="button-with-icon"
					@click="vote"
					:loading="isLoadingVote"
					variant="text"
					:color="voted ? 'primary' : undefined"
					:aria-label="$t(voted ? 'common.unvote' : 'common.vote')"
					:aria-pressed="voted"
					v-if="!isPreview && store.state.room.queueMode === QueueMode.Vote"
					data-cy="btn-vote"
				>
					<span>{{ votes }}</span>
					<v-icon :icon="mdiThumbUp" />
					<span class="vote-text">
						{{ voted ? $t("common.unvote") : $t("common.vote") }}
					</span>
				</v-btn>
				<v-btn
					icon
					variant="text"
					@click="playNow"
					v-if="store.state.room.queueMode !== QueueMode.Vote"
					:disabled="!granted('manage-queue.play-now')"
					:aria-label="$t('video.playnow')"
					data-cy="btn-play-now"
				>
					<v-icon :icon="mdiPlay" />
					<v-tooltip activator="parent" location="top">
						<span>{{ $t("video.playnow-explanation") }}</span>
					</v-tooltip>
				</v-btn>
				<v-btn
					icon
					variant="text"
					:loading="isLoadingAdd"
					@click="addToQueue"
					v-if="isPreview && store.state.room.queueMode !== QueueMode.Dj"
					:aria-label="$t('common.add')"
					data-cy="btn-add-to-queue"
				>
					<v-icon v-if="hasError" :icon="mdiExclamation" />
					<v-icon v-else-if="hasBeenAdded" :icon="mdiCheckBold" />
					<v-icon v-else :icon="mdiPlus" />
					<v-tooltip activator="parent" location="top">
						<span>{{ $t("video.add-explanation") }}</span>
					</v-tooltip>
				</v-btn>
				<v-tooltip location="top" :disabled="granted('manage-queue.remove')">
					<template #activator="{ props: tipProps }">
						<span v-bind="tipProps" class="queue-action-hint">
							<v-btn
								icon
								variant="text"
								:loading="isLoadingAdd"
								v-if="
									!isPreview &&
									!compact &&
									store.state.room.queueMode !== QueueMode.Dj
								"
								:disabled="!granted('manage-queue.remove')"
								@click="removeFromQueue"
								:aria-label="$t('common.remove')"
								data-cy="btn-remove-from-queue"
							>
								<v-icon v-if="hasError" :icon="mdiExclamation" />
								<v-icon v-else :icon="mdiTrashCan" />
							</v-btn>
						</span>
					</template>
					{{ $t("video-queue-item.remove-needs-account") }}
				</v-tooltip>
				<v-menu
					v-model="menuOpen"
					location="bottom end"
					:offset="6"
					:max-width="320"
					:max-height="360"
					scroll-strategy="reposition"
				>
					<template v-slot:activator="{ props: p }">
						<v-btn
							icon
							variant="text"
							v-bind="p"
							data-cy="btn-menu"
							:aria-label="$t('video-queue.item-actions')"
						>
							<v-icon :icon="mdiDotsVertical" />
						</v-btn>
					</template>
					<v-list>
						<v-list-item
							class="button-with-icon"
							@click="playNow"
							v-if="store.state.room.queueMode !== QueueMode.Vote"
							:disabled="!granted('manage-queue.play-now')"
							data-cy="menu-btn-play-now"
						>
							<v-icon :icon="mdiPlay" />
							<span>{{ $t("video.playnow") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="showEditDialog = true"
							:disabled="!canEditItem"
							data-cy="menu-btn-edit-preview"
						>
							<v-icon :icon="mdiPencil" />
							<span>{{ $t("video-queue-item.edit.tooltip") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							v-if="isPreview && item.service === 'direct'"
							@click="requestSeriesProbe"
							data-cy="menu-btn-probe-series"
						>
							<v-icon :icon="mdiMagnify" />
							<span>{{ $t("video-queue-item.probe-series") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="moveUp"
							v-if="canReorder"
							:disabled="!canMoveUp"
							data-cy="menu-btn-move-up"
						>
							<v-icon :icon="mdiArrowUpBold" />
							<span>{{ $t("video-queue-item.move-up") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="moveDown"
							v-if="canReorder"
							:disabled="!canMoveDown"
							data-cy="menu-btn-move-down"
						>
							<v-icon :icon="mdiArrowDownBold" />
							<span>{{ $t("video-queue-item.move-down") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="moveToTop"
							v-if="
								!isPreview &&
								store.state.room.queueMode !== QueueMode.Vote &&
								store.state.room.queueMode !== QueueMode.Dj
							"
							data-cy="menu-btn-move-to-top"
						>
							<v-icon :icon="mdiSortDescending" />
							<span>{{ $t("video-queue-item.play-next") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="moveToBottom"
							v-if="!isPreview && store.state.room.queueMode !== QueueMode.Vote"
							data-cy="menu-btn-move-to-bottom"
						>
							<v-icon :icon="mdiSortAscending" />
							<span>{{ $t("video-queue-item.play-last") }}</span>
						</v-list-item>
						<v-list-item
							:loading="isLoadingAdd"
							v-if="isPreview && store.state.room.queueMode === QueueMode.Dj"
							@click="addToQueue"
							data-cy="menu-btn-add-to-queue"
						>
							<v-icon v-if="hasError" :icon="mdiExclamation" />
							<v-icon v-else-if="hasBeenAdded" :icon="mdiCheckBold" />
							<v-icon v-else :icon="mdiPlus" />
							<span>{{ $t("common.add") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="removeFromQueue"
							v-if="
								!isPreview &&
								(compact || store.state.room.queueMode === QueueMode.Dj)
							"
							:disabled="!granted('manage-queue.remove')"
							data-cy="menu-btn-remove-from-queue"
							:subtitle="
								!granted('manage-queue.remove')
									? $t('video-queue-item.remove-needs-account')
									: undefined
							"
						>
							<v-icon :icon="mdiTrashCan" />
							<span>{{ $t("common.remove") }}</span>
						</v-list-item>
					</v-list>
				</v-menu>
			</div>
		</div>
		<v-dialog v-model="showEditDialog" max-width="480" data-cy="edit-preview-dialog">
			<v-card>
				<v-card-title>{{ $t("video-queue-item.edit.title") }}</v-card-title>
				<v-card-text>
					<v-text-field
						v-if="isUrlEditable"
						v-model="editedVideoUrl"
						:label="$t('video-queue-item.edit.video-url')"
						variant="underlined"
						:hint="$t('video-queue-item.edit.video-url-hint')"
						:persistent-hint="true"
						data-cy="edit-video-url"
					/>
					<v-text-field
						v-else
						:model-value="item.id"
						:label="$t('video-queue-item.edit.video-id')"
						variant="underlined"
						readonly
						data-cy="edit-video-id"
					/>
					<v-text-field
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
						<v-btn
							variant="tonal"
							size="small"
							:loading="isUploadingSubtitle"
							@click="subtitleFileInput?.click()"
							data-cy="edit-subtitle-upload"
						>
							{{ $t("video-queue-item.edit.upload-subtitle") }}
						</v-btn>
						<span class="text-caption">{{
							$t("video-queue-item.edit.upload-subtitle-hint")
						}}</span>
					</div>
				</v-card-text>
				<v-card-actions>
					<v-spacer />
					<v-btn @click="showEditDialog = false" data-cy="edit-cancel">{{
						$t("common.cancel")
					}}</v-btn>
					<v-btn
						color="primary"
						:loading="isLoadingEdit"
						@click="saveEdit"
						data-cy="edit-save"
						>{{ $t("common.save") }}</v-btn
					>
				</v-card-actions>
			</v-card>
		</v-dialog>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiArrowDownBold,
	mdiArrowUpBold,
	mdiDragVertical,
	mdiThumbUp,
	mdiPlay,
	mdiExclamation,
	mdiCheckBold,
	mdiPlus,
	mdiTrashCan,
	mdiDotsVertical,
	mdiSortDescending,
	mdiSortAscending,
	mdiPencil,
	mdiMagnify,
} from "@mdi/js";
import { ref, toRefs, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { API } from "@/common-http";
import { getAuthToken } from "@/util/token";
import { secondsToTimestamp } from "@/util/timestamp";
import { ToastStyle } from "@/models/toast";
import type { ClientVideoMetadata, QueueItem } from "ott-common/models/video";
import { MAX_SUBTITLE_UPLOAD_BYTES } from "ott-common/constants";
import { QueueMode } from "ott-common/models/types";
import { useStore } from "@/store";
import toast from "@/util/toast";
import { safeMediaText } from "ott-common/media-label";
import { useVideoTitle, videoHost } from "@/util/now-playing";
import { useI18n } from "vue-i18n";
import axios, { type AxiosResponse } from "axios";
import { useRoomApi } from "@/util/roomapi";
import { useConnection } from "@/plugins/connection";
import type { OttResponseBody } from "ott-common/models/rest-api";
import { useGrants } from "./composables/grants";
import { serverErrorMessage } from "@/util/server-error";

const HTTP_URL_PREFIX = /^https?:\/\//i;
import { MAX_DPR, usesCnnSupersampling } from "@/util/upscale/scale";
import { enhancementBackend } from "@/util/upscale/status";
import { computeRenderedTarget, measurePlayerBox } from "@/util/upscale/target-preview";

interface VideoQueueItemProps {
	item: QueueItem;
	isPreview?: boolean;
	compact?: boolean;
	sharedHost?: string;
	hideAllButtons?: boolean;
	index?: number;
}

const props = withDefaults(defineProps<VideoQueueItemProps>(), {
	isPreview: false,
	hideAllButtons: false,
});

const emit = defineEmits<{
	(e: "probe-series", url: string): void;
	(e: "added"): void;
}>();

const { item, index } = toRefs(props);

function requestSeriesProbe() {
	emit("probe-series", item.value.id);
}
const store = useStore();
const { t } = useI18n();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const menuOpen = ref(false);
watch([() => store.state.fullscreen, () => item.value.service, () => item.value.id], () => {
	menuOpen.value = false;
});

const isLoadingAdd = ref(false);
const isLoadingVote = ref(false);
const isLoadingEdit = ref(false);
const hasBeenAdded = computed(() => {
	if (!props.isPreview) {
		return false;
	}
	const keys = store.getters["room/queuedKeySet"] as Set<string> | undefined;
	return keys ? keys.has(`${item.value.service}:${item.value.id}`) : false;
});
const thumbnailHasError = ref(false);
const hasError = ref(false);
const voted = ref(false);
const showEditDialog = ref(false);
const editedSubtitleUrl = props.isPreview ? ref("") : ref(item.value.subtitleUrl);
const editedVideoUrl = ref("");
const subtitleFileInput = ref<HTMLInputElement | null>(null);
const isUploadingSubtitle = ref(false);
const canEditItem = computed(() => props.isPreview || granted("manage-queue.edit"));
const isUrlEditable = computed(() => ["direct", "hls", "dash"].includes(item.value.service));
const supportsSubtitleUrl = computed(() =>
	["direct", "hls", "dash", "googledrive"].includes(item.value.service),
);
const canUploadSubtitle = computed(
	() => !props.isPreview && supportsSubtitleUrl.value && canEditItem.value,
);
const order = computed(() => String((index.value ?? 0) + 1).padStart(2, "0"));
const videoLength = computed(() => {
	if (item.value.isLive) {
		return t("video-queue.live");
	}
	return item.value.length && item.value.length > 0 ? secondsToTimestamp(item.value.length) : "—";
});
/**
 * The resolution the enhancement would render this source at, so a link can be judged
 * before it is added. The player box is measured on mount and on resize; without a
 * room on screen (or without source dimensions) the line stays hidden.
 */
const playerBox = ref<{ width: number; height: number } | null>(null);
function updatePlayerBox() {
	playerBox.value = measurePlayerBox();
}
onMounted(() => {
	// Only an add-preview item draws the enhancement target; a long queue must not install
	// one window resize listener per row just to measure the player that is not there.
	if (!props.isPreview) {
		return;
	}
	updatePlayerBox();
	window.addEventListener("resize", updatePlayerBox);
});
onBeforeUnmount(() => {
	if (props.isPreview) {
		window.removeEventListener("resize", updatePlayerBox);
	}
});
const renderedTarget = computed(() => {
	if (!props.isPreview || store.state.settings.upscaleMode === "off" || !playerBox.value) {
		return null;
	}
	const target = computeRenderedTarget({
		nativeWidth: item.value.width,
		nativeHeight: item.value.height,
		boxWidth: playerBox.value.width,
		boxHeight: playerBox.value.height,
		dpr: Math.min(window.devicePixelRatio || 1, MAX_DPR),
		requestedScale: store.state.settings.upscaleScale,
		cnnUpscale: usesCnnSupersampling(
			store.state.settings.upscaleMode,
			enhancementBackend.value,
		),
		fillMode: store.state.settings.videoFillMode,
	});
	return target && target.scale > 1.01 ? target : null;
});
const videoTitle = useVideoTitle();
const displayTitle = computed(() => videoTitle(item.value));
const localizedDescription = computed(() => {
	const description = safeMediaText(item.value.description);
	// The server's "Full Link" may include userinfo, private paths and a signed query.
	if (!description) {
		const host = videoHost(item.value);
		return host === displayTitle.value || host === props.sharedHost ? "" : host;
	}
	return description;
});
const videoStartAt = computed(() => secondsToTimestamp(item.value?.startAt ?? 0));
/**
 * The probe found a host that refuses this app's origin and answers nothing without a
 * Referer either, so no browser on another origin can play it. Everyone should see that
 * before the queue reaches the item, not only the person who added it.
 */
const requiresOriginReferer = computed(
	() => item.value.mediaAccess?.requiresOriginReferer === true,
);
watch(
	() => item.value.thumbnail,
	() => {
		thumbnailHasError.value = false;
	},
);
const votes = computed(() => {
	return store.state.room.voteCounts?.get(item.value.service + item.value.id) ?? 0;
});

function getPostData(emptySubtitle: "omit" | "clear" = "omit") {
	const edited = (props.isPreview ? item.value.subtitleUrl : editedSubtitleUrl.value) ?? "";
	const subtitleUrl = edited.trim();
	return {
		service: item.value.service,
		id: item.value.id,
		// Updating an item treats an emptied field as an explicit clear (null); adding,
		// removing or voting omits the field entirely.
		subtitleUrl:
			subtitleUrl === "" ? (emptySubtitle === "clear" ? null : undefined) : subtitleUrl,
	};
}

// Ensure that the editedSubtitleUrl is reflected to the current subtitle URL after a failed update request
watch(showEditDialog, open => {
	if (!open) {
		return;
	}
	editedVideoUrl.value = item.value.id;
	if (!props.isPreview) {
		editedSubtitleUrl.value = item.value.subtitleUrl ?? "";
	}
});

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
		const content = await file.text();
		const resp = await API.post(`/room/${store.state.room.name}/subtitle`, content, {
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
		toast.add({
			style: ToastStyle.Success,
			content: t("video-queue-item.messages.subtitle-uploaded").toString(),
			duration: 5000,
		});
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

async function saveEdit() {
	if (props.isPreview) {
		// Update the subtitle URL for playNow(); an emptied field means "no subtitle".
		item.value.subtitleUrl = editedSubtitleUrl.value.trim() || undefined;
		if (isUrlEditable.value && editedVideoUrl.value.trim()) {
			item.value.id = editedVideoUrl.value.trim();
		}
		showEditDialog.value = false;
	} else {
		const nextUrl = editedVideoUrl.value.trim();
		if (isUrlEditable.value && nextUrl.length === 0) {
			toast.add({
				style: ToastStyle.Error,
				content: t("video-queue-item.edit.video-url-required").toString(),
				duration: 6000,
			});
			return;
		}
		isLoadingEdit.value = true;
		try {
			const body: Record<string, unknown> = { ...getPostData("clear") };
			if (isUrlEditable.value && nextUrl !== item.value.id) {
				const source: Record<string, unknown> = {
					service: item.value.service,
					id: nextUrl,
				};
				const metadata = buildSourceMetadata(item.value);
				if (metadata) {
					source.metadata = metadata;
				}
				body.source = source;
			}
			const resp = await API.patch(`/room/${store.state.room.name}/queue`, body);
			hasError.value = !resp.data.success;
			showEditDialog.value = false;
			toast.add({
				style: ToastStyle.Success,
				content: t("video-queue-item.messages.video-updated").toString(),
				duration: 5000,
			});
		} catch (e) {
			hasError.value = true;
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
}

async function addToQueue() {
	isLoadingAdd.value = true;
	try {
		const resp = await API.post(`/room/${store.state.room.name}/queue`, getPostData());
		hasError.value = !resp.data.success;
		if (resp.data.success) {
			hasBeenAdded.value = true;
			toast.add({
				style: ToastStyle.Success,
				content: t("video-queue-item.messages.video-added").toString(),
				duration: 5000,
			});
			if (props.isPreview) {
				emit("added");
			}
		}
	} catch (e) {
		hasError.value = true;
		if (axios.isAxiosError(e)) {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(e.response?.data?.error),
				duration: 6000,
			});
		} else {
			console.error("Failed to add the video", e);
		}
	}
	isLoadingAdd.value = false;
}

async function removeFromQueue() {
	isLoadingAdd.value = true;
	try {
		const resp = await API.delete(`/room/${store.state.room.name}/queue`, {
			data: getPostData(),
		});
		hasError.value = !resp.data.success;
		toast.add({
			style: ToastStyle.Success,
			content: t("video-queue-item.messages.video-removed").toString(),
			duration: 5000,
		});
	} catch (e) {
		hasError.value = true;
		if (axios.isAxiosError(e)) {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(e.response?.data?.error),
				duration: 6000,
			});
		} else {
			console.error("Failed to remove the video", e);
		}
	}
	isLoadingAdd.value = false;
}

async function vote() {
	isLoadingVote.value = true;
	try {
		let resp: AxiosResponse<OttResponseBody>;
		if (!voted.value) {
			resp = await API.post(`/room/${store.state.room.name}/vote`, getPostData());
			voted.value = true;
		} else {
			resp = await API.delete(`/room/${store.state.room.name}/vote`, {
				data: getPostData(),
			});
			voted.value = false;
		}
		hasError.value = !resp.data.success;
	} catch (e) {
		hasError.value = true;
		toast.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(
				axios.isAxiosError(e) ? e.response?.data?.error : undefined,
			),
			duration: 6000,
		});
	}
	isLoadingVote.value = false;
}

function playNow() {
	roomapi.playNow(item.value);
	if (props.isPreview) {
		emit("added");
	}
}

/**
 * Moves the video one position up the queue.
 */
function moveUp() {
	const from = index.value ?? 0;
	if (from > 0) {
		roomapi.queueMove(from, from - 1);
	}
}

/**
 * Moves the video one position down the queue.
 */
function moveDown() {
	const from = index.value ?? 0;
	if (from < store.state.room.queue.length - 1) {
		roomapi.queueMove(from, from + 1);
	}
}

/** The drag handle is the pointer path to reordering; these are its keyboard twin. */
const canReorder = computed(
	() =>
		!props.isPreview &&
		store.state.room.queueMode !== QueueMode.Vote &&
		granted("manage-queue.order"),
);
const canMoveUp = computed(() => (index.value ?? 0) > 0);
const canMoveDown = computed(() => (index.value ?? 0) < store.state.room.queue.length - 1);

/**
 * Moves the video to the top of the queue.
 */
function moveToTop() {
	roomapi.queueMove(index.value ?? 0, 0);
}

/**
 * Moves the video to the bottom of the queue.
 */
function moveToBottom() {
	roomapi.queueMove(
		index.value ?? store.state.room.queue.length - 1,
		store.state.room.queue.length - 1,
	);
}

function onThumbnailError() {
	thumbnailHasError.value = true;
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

.video {
	display: flex;
	align-items: center;
	min-width: 0;
	width: 100%;
	gap: 12px;
	padding-block: 8px;
	min-height: 64px;
	color: var(--foreground);
	border-bottom: 1px solid var(--line);

	&:last-child {
		border-bottom-color: transparent;
	}
	&:hover,
	&:focus-within {
		background: color-mix(in srgb, var(--foreground) 3%, transparent);
	}
}

.queue-number,
.video-length {
	flex: none;
	font: 500 0.8125rem var(--font-mono);
	color: var(--muted-foreground);
	font-variant-numeric: tabular-nums;
}
.queue-number,
.drag-handle {
	display: inline-grid;
	place-items: center;
	width: 44px;
	height: 44px;
}
.drag-handle {
	cursor: grab;
	touch-action: none;
	border-radius: 6px;
	.v-icon {
		display: none;
	}
	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -3px;
	}
}
.video:is(:hover, :focus-within) .drag-handle {
	color: var(--primary);
	> span {
		display: none;
	}
	.v-icon {
		display: inline-flex;
	}
}
.queue-cover {
	flex: 0 0 80px;
	height: 45px;
	border-radius: 5px;
}
.meta-container {
	min-width: 0;
	flex: 1 1 auto;
	overflow-wrap: anywhere;
}
.video-title,
.description {
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}
.video-title {
	font-size: 0.9375rem;
	font-weight: 600;
	line-height: 1.5;
}
.video-meta,
.render-target,
.media-access-warning,
.experimental {
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	line-height: 1.5;
}
.video-meta {
	display: flex;
	gap: 8px;
	.video-start-at {
		flex-shrink: 0;
	}
}
.media-access-warning {
	color: rgb(var(--v-theme-warning));
}
.render-target {
	color: var(--primary);
}
.video-length {
	min-width: 5ch;
	text-align: end;
}
.queue-actions,
.queue-action-hint,
.button-container {
	display: flex;
	align-items: center;
}
.queue-actions .v-btn {
	min-height: 44px;
	color: var(--muted-foreground);
	&.v-btn--icon {
		width: 44px;
		height: 44px;
		.v-icon {
			font-size: 20px;
		}
	}
	&:is(:hover, :focus-visible),
	&[data-cy="btn-play-now"],
	&[data-cy="btn-add-to-queue"] {
		color: var(--foreground);
	}
	&[data-cy="btn-remove-from-queue"]:hover {
		color: rgb(var(--v-theme-error));
	}
	&:focus-visible {
		outline-offset: -3px;
	}
}
.button-with-icon .v-icon {
	font-size: 18px;
	margin: 0 5px;
}

@container room-tools (max-width: 650px) {
	.video {
		gap: 6px;
	}
	.video-title {
		font-size: 0.875rem;
	}
	.video-meta,
	.video-length {
		font-size: 0.75rem;
	}
	.vote-text {
		display: none;
	}
	.button-container .button-with-icon {
		min-width: 44px;
		padding-inline: 4px;
	}
	.queue-cover {
		display: none;
	}
	.drag-handle {
		display: flex;
		justify-content: center;
		gap: 1px;
		.v-icon {
			display: inline-flex;
			width: 14px;
		}
	}
	.video:is(:hover, :focus-within) .drag-handle > span {
		display: inline;
	}
}
@container room-tools (max-width: 460px) {
	.video {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr) auto;
		gap: 0 6px;
		&.preview {
			grid-template-columns: minmax(0, 1fr) auto;
		}
	}
	.queue-number,
	.queue-actions {
		grid-row: 1 / 3;
	}
	.queue-actions {
		grid-column: -2;
	}
	.meta-container {
		align-self: end;
	}
	.video-length {
		align-self: start;
		text-align: start;
	}
	.description {
		display: none;
	}
	.video-meta {
		flex-wrap: wrap;
	}
	.video-title {
		white-space: normal;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
	}
}
</style>
