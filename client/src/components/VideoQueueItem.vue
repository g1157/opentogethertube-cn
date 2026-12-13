<template>
	<v-sheet class="video" hover>
		<div class="img-container">
			<v-img
				:src="thumbnailSource"
				:lazy-src="placeholderUrl"
				aspect-ratio="1.8"
				alt=""
				@error="onThumbnailError"
			>
				<span
					class="drag-handle"
					v-if="
						!isPreview &&
						store.state.room.queueMode !== QueueMode.Vote &&
						granted('manage-queue.order')
					"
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
					<v-icon :icon="mdiFormatAlignJustify" />
				</span>
				<span class="video-length">{{ videoLength }}</span>
			</v-img>
		</div>
		<div class="meta-container">
			<div>
				<div class="video-title" no-gutters>{{ item.title }}</div>
				<div class="description" no-gutters>{{ localizedDescription }}</div>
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
				<span v-if="item.startAt !== undefined" class="video-start-at">
					{{ $t("video-queue-item.start-at", { timestamp: videoStartAt }) }}
				</span>
			</div>
		</div>
		<div style="display: flex; justify-content: center; flex-direction: column">
			<div class="button-container" v-if="!hideAllButtons">
				<v-btn
					class="button-with-icon"
					@click="vote"
					:loading="isLoadingVote"
					:color="voted ? 'red' : 'green'"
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
					variant="flat"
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
					variant="flat"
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
								variant="flat"
								:loading="isLoadingAdd"
								v-if="!isPreview && store.state.room.queueMode !== QueueMode.Dj"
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
							variant="flat"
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
							:disabled="!canMoveUp || !granted('manage-queue.order')"
							data-cy="menu-btn-move-to-top"
						>
							<v-icon :icon="mdiSortDescending" />
							<span>{{ $t("video-queue-item.play-next") }}</span>
						</v-list-item>
						<v-list-item
							class="button-with-icon"
							@click="moveToBottom"
							v-if="!isPreview && store.state.room.queueMode !== QueueMode.Vote"
							:disabled="!canMoveDown || !granted('manage-queue.order')"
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
							v-if="!isPreview && store.state.room.queueMode === QueueMode.Dj"
							:disabled="!granted('manage-queue.remove')"
							data-cy="menu-btn-remove-from-queue"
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
						v-model="editedSubtitleUrl"
						:label="$t('video-queue-item.edit.subtitle-url')"
						variant="underlined"
						clearable
						:disabled="!['direct', 'googledrive'].includes(item.service)"
						:hint="$t('video-queue-item.edit.subtitle-url-supported-services')"
						:persistent-hint="true"
						data-cy="edit-subtitle-url"
					/>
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
	</v-sheet>
</template>

<script lang="ts" setup>
import {
	mdiArrowDownBold,
	mdiArrowUpBold,
	mdiFormatAlignJustify,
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
import { secondsToTimestamp } from "@/util/timestamp";
import { ToastStyle } from "@/models/toast";
import type { QueueItem } from "ott-common/models/video";
import { QueueMode } from "ott-common/models/types";
import { useStore } from "@/store";
import toast from "@/util/toast";
import placeholderUrl from "@/assets/placeholder.svg";
import { useI18n } from "vue-i18n";
import axios, { type AxiosResponse } from "axios";
import { useRoomApi } from "@/util/roomapi";
import { useConnection } from "@/plugins/connection";
import type { OttResponseBody } from "ott-common/models/rest-api";
import { useGrants } from "./composables/grants";
import { serverErrorMessage } from "@/util/server-error";
import { MAX_DPR, usesCnnSupersampling } from "@/util/upscale/scale";
import { enhancementBackend } from "@/util/upscale/status";
import { computeRenderedTarget, measurePlayerBox } from "@/util/upscale/target-preview";

interface VideoQueueItemProps {
	item: QueueItem;
	isPreview?: boolean;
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
const justAdded = ref(false);
const thumbnailHasError = ref(false);
const hasError = ref(false);
const voted = ref(false);
const showEditDialog = ref(false);
const previewSubtitleOverride = ref<string | undefined>(item.value.subtitleUrl);
const editedSubtitleUrl = ref<string | null>(
	props.isPreview ? (item.value.subtitleUrl ?? "") : (item.value.subtitleUrl ?? ""),
);
const videoLength = computed(() => secondsToTimestamp(item.value?.length ?? 0));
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
/** Direct/HLS/DASH descriptions are server-written as "Full Link: <url>"; localize the label. */
const FULL_LINK_PREFIX = "Full Link: ";
const localizedDescription = computed(() => {
	const description = item.value.description ?? "";
	if (
		["direct", "hls", "dash"].includes(item.value.service) &&
		description.startsWith(FULL_LINK_PREFIX)
	) {
		const url = description.slice(FULL_LINK_PREFIX.length).trim();
		return t("video.full-link", { url }) as string;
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
const thumbnailSource = computed(() => {
	return !thumbnailHasError.value && item.value.thumbnail ? item.value.thumbnail : placeholderUrl;
});
const votes = computed(() => {
	return store.state.room.voteCounts?.get(item.value.service + item.value.id) ?? 0;
});

const hasBeenAdded = computed(() => {
	if (!props.isPreview) {
		return false;
	}
	if (justAdded.value) {
		return true;
	}
	const current = store.state.room.currentSource;
	if (current && item.value.id === current.id && item.value.service === current.service) {
		return true;
	}
	return store.state.room.queue.some(
		video => item.value.id === video.id && item.value.service === video.service,
	);
});

function getPostData(emptySubtitle: "omit" | "clear" = "omit") {
	const edited =
		(props.isPreview
			? (previewSubtitleOverride.value ?? item.value.subtitleUrl)
			: editedSubtitleUrl.value) ?? "";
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

// Ensure that editedSubtitleUrl stays aligned with the current subtitle URL when reopening.
watch(showEditDialog, open => {
	if (open) {
		editedSubtitleUrl.value = props.isPreview
			? (previewSubtitleOverride.value ?? item.value.subtitleUrl ?? "")
			: (item.value.subtitleUrl ?? "");
	}
});

watch(
	() => `${item.value.service}:${item.value.id}`,
	() => {
		justAdded.value = false;
		thumbnailHasError.value = false;
		previewSubtitleOverride.value = item.value.subtitleUrl;
	},
);

async function saveEdit() {
	const cleaned = (editedSubtitleUrl.value ?? "").trim();
	if (props.isPreview) {
		// Store locally instead of mutating the prop directly.
		previewSubtitleOverride.value = cleaned || undefined;
		showEditDialog.value = false;
	} else {
		isLoadingEdit.value = true;
		try {
			const resp = await API.patch(
				`/room/${store.state.room.name}/queue`,
				getPostData("clear"),
			);
			hasError.value = !resp.data.success;
			if (resp.data.success) {
				showEditDialog.value = false;
				toast.add({
					style: ToastStyle.Success,
					content: t("video-queue-item.messages.video-updated").toString(),
					duration: 5000,
				});
			} else {
				toast.add({
					style: ToastStyle.Error,
					content: serverErrorMessage(resp.data.error),
					duration: 6000,
				});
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
				console.error("Failed to update the queue item", e);
			}
		} finally {
			isLoadingEdit.value = false;
		}
	}
}

async function addToQueue() {
	isLoadingAdd.value = true;
	try {
		const resp = await API.post(`/room/${store.state.room.name}/queue`, getPostData());
		hasError.value = !resp.data.success;
		if (resp.data.success) {
			justAdded.value = true;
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
	} finally {
		isLoadingAdd.value = false;
	}
}

async function removeFromQueue() {
	isLoadingAdd.value = true;
	try {
		const resp = await API.delete(`/room/${store.state.room.name}/queue`, {
			data: getPostData(),
		});
		hasError.value = !resp.data.success;
		if (resp.data.success) {
			toast.add({
				style: ToastStyle.Success,
				content: t("video-queue-item.messages.video-removed").toString(),
				duration: 5000,
			});
		} else {
			toast.add({
				style: ToastStyle.Error,
				content: serverErrorMessage(resp.data.error),
				duration: 6000,
			});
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
			console.error("Failed to remove the video", e);
		}
	} finally {
		isLoadingAdd.value = false;
	}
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
	const payload =
		props.isPreview && previewSubtitleOverride.value !== item.value.subtitleUrl
			? { ...item.value, subtitleUrl: previewSubtitleOverride.value }
			: item.value;
	roomapi.playNow(payload);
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
	if (!granted("manage-queue.order")) {
		return;
	}
	const from = index.value ?? 0;
	if (from > 0) {
		roomapi.queueMove(from, 0);
	}
}

/**
 * Moves the video to the bottom of the queue.
 */
function moveToBottom() {
	if (!granted("manage-queue.order")) {
		return;
	}
	const last = store.state.room.queue.length - 1;
	const from = index.value ?? last;
	if (from < last && last >= 0) {
		roomapi.queueMove(from, last);
	}
}

function onThumbnailError() {
	thumbnailHasError.value = true;
}
</script>

<style lang="scss" scoped>
@use "../variables.scss";

.video {
	display: flex;
	flex-direction: row;
	flex-wrap: nowrap;
	align-items: stretch;
	justify-content: space-between;
	width: 100%;
	min-height: 76px;
	margin-top: 8px;
	padding: 6px;
	border: 1px solid var(--line);
	border-left: 3px solid var(--primary);
	border-radius: var(--radius);
	background: var(--card);
	transition:
		background 0.2s,
		border-color 0.2s;

	> * {
		display: flex;
	}

	/* The disabled remove button needs a wrapper to carry its tooltip. */
	.queue-action-hint {
		display: inline-flex;
	}

	.meta-container {
		flex-grow: 1;
		margin: 0 10px;

		> div {
			flex-direction: column;
			width: 100%;
		}
		min-width: 20%;
		width: 30%;
		justify-content: center;

		.video-title,
		.experimental {
			font-size: 1rem;
			font-weight: 600;
			line-height: 1.6;
			color: var(--foreground);
			@media (max-width: variables.$sm-max) {
				font-size: 0.8rem;
			}
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		.description {
			flex-grow: 1;
			font-size: 0.9rem;
			color: var(--muted-foreground);
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
			@media (max-width: variables.$sm-max) {
				display: none;
			}
		}

		.render-target {
			flex-grow: 1;
			font-size: 0.8rem;
			color: rgb(var(--v-theme-primary));
			opacity: 0.8;
		}

		.media-access-warning {
			flex-grow: 1;
			font-size: 0.8rem;
			color: rgb(var(--v-theme-warning));
		}
	}

	.img-container {
		width: 200px;
		max-width: 200px;
		border-radius: 3px;
		overflow: hidden;
		@media (max-width: variables.$sm-max) {
			max-width: 80px;
		}
	}

	.button-container {
		display: flex;
		flex-direction: row;
		justify-content: center;
		flex-wrap: nowrap;

		@media (max-width: variables.$sm-max) {
			.vote-text {
				display: none;
			}
		}

		> button {
			margin: 0 5px;
		}
	}

	.drag-handle {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		min-width: 36px;
		width: 40%;
		height: 100.5%;
		background: linear-gradient(
			90deg,
			rgba(0, 0, 0, 0.8) 0%,
			rgba(0, 0, 0, 0.7) 40%,
			rgba(0, 0, 0, 0) 100%
		);
		cursor: move;
		color: #fff;
		opacity: 0;

		/* Touch devices have no hover state: keep the handle subtly discoverable. */
		@media (hover: none) {
			opacity: 0.85;
		}

		/* The handle is a tab stop: a keyboard user has to see where focus went. */
		&:focus-visible {
			opacity: 1;
			outline: 2px solid #fff;
			outline-offset: -6px;
		}

		transition: opacity 0.2s ease;

		* {
			position: absolute;
			top: 50%;
			left: 10px;
			transform: translateY(-50%);
		}
	}

	&:hover {
		background: var(--surface-2);
		border-color: color-mix(in srgb, var(--primary) 55%, transparent);
		.drag-handle {
			opacity: 1;
		}
	}
}

.button-with-icon {
	.v-icon {
		font-size: 18px;
		margin: 0 5px;
	}
}

.video-length {
	background: rgba(0, 0, 0, 0.82);
	color: #fff;
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.7rem;
	padding: 2px 5px;
	border-top-left-radius: 3px;
	position: absolute;
	bottom: 0;
	right: 0;
	z-index: 2;
}

.video-start-at {
	font-size: 1rem;
	@media (max-width: variables.$sm-max) {
		font-size: 0.8rem;
	}
	font-style: italic;
}

@media (max-width: variables.$xs-max) {
	.video {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr);
		gap: 6px 8px;
		max-height: none;
		padding: 8px;

		.img-container {
			grid-column: 1;
			grid-row: 1 / span 2;
			width: 64px;
			max-width: 64px;
			align-self: stretch;
		}

		.meta-container {
			grid-column: 2;
			min-width: 0;
			width: auto;
			margin: 0;

			.video-title {
				font-size: 14px;
			}
		}

		.button-container {
			grid-column: 2;
			flex-wrap: wrap;
			justify-content: flex-start;
			gap: 4px;

			> button {
				margin: 0;
				max-width: 100%;
			}
			> .v-btn--icon {
				width: 40px;
				height: 40px;
			}
		}
	}
}
</style>
