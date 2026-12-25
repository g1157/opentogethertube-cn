<template>
	<div class="video-queue">
		<div class="empty-queue" v-if="roomStore.queue.length === 0">
			<span>{{ $t("video-queue.no-videos") }}</span>
			<span class="queue-capacity" data-cy="queue-capacity">
				{{
					$t("video-queue.capacity", {
						count: 0,
						max: queueCapabilities.maxQueueItems,
						remaining: queueRemaining,
					})
				}}
			</span>
			<UiButton
				v-if="granted('manage-queue.add')"
				variant="tonal"
				color="primary"
				:prepend-icon="mdiPlus"
				@click="$emit('switchtab')"
			>
				{{ $t("video-queue.add-video") }}
			</UiButton>
		</div>
		<div v-else class="queue-controls">
			<span v-if="sharedHost" class="queue-host">{{ sharedHost }}</span>
			<span class="queue-capacity" data-cy="queue-capacity">
				{{
					$t("video-queue.capacity", {
						count: roomStore.queue.length,
						max: queueCapabilities.maxQueueItems,
						remaining: queueRemaining,
					})
				}}
			</span>
			<span class="queue-total" v-if="totalTime">{{
				$t("video-queue.total", { time: totalTime })
			}}</span>
			<UiButton
				v-if="roomStore.queue.length > 1 && granted('manage-queue.order')"
				variant="text"
				:aria-label="$t('video-queue.shuffle')"
				@click="roomapi.shuffle()"
			>
				<UiIcon :icon="mdiShuffleVariant" size="18" />
				{{ $t("video-queue.shuffle-short") }}
			</UiButton>
			<UiDialog v-model="exportDialog" width="600">
				<template v-slot:activator="{ props }">
					<UiButton v-bind="props" variant="text"
						><UiIcon :icon="mdiExportVariant" size="18" />
						{{ $t("video-queue.export") }}
					</UiButton>
				</template>
				<UiCard>
					<UiCardTitle>{{ $t("video-queue.export-diag-title") }}</UiCardTitle>
					<UiCardText>
						<span>{{ $t("video-queue.export-hint") }}</span>
						<UiTextarea
							v-model="exportedQueue"
							readonly
							ref="exportTextBox"
							:class="copyExportSuccess ? 'text-success' : ''"
							:messages="copyExportSuccess ? $t('share-invite.copied') : ''"
							:error-messages="copyExportError ? $t('share-invite.copy-failed') : ''"
						/>
					</UiCardText>
					<UiCardActions>
						<UiButton color="primary" @click="copyExported">
							{{ $t("common.copy") }}
						</UiButton>
						<UiButton @click="exportDialog = false">
							{{ $t("common.close") }}
						</UiButton>
					</UiCardActions>
				</UiCard>
			</UiDialog>
		</div>
		<!-- SortableJS reorders the direct children of this element, so it is the list.
		     The wrapper above also holds the empty state and the queue controls. -->
		<div ref="queueList" role="list" :aria-label="$t('video-queue.label')">
			<VideoQueueItem
				v-for="(element, index) in visibleQueue"
				:key="element.service + ':' + element.id"
				:item="element"
				:index="index"
				:compact="compact"
				:shared-host="sharedHost"
				@moving-down="revealDestination"
				role="listitem"
			/>
		</div>
		<div v-if="visibleQueue.length < roomStore.queue.length" ref="more">
			<UiButton variant="text" data-cy="queue-more" @click="showMore"
				>{{ $t("room-list.load-more") }} ({{ visibleQueue.length }} /
				{{ roomStore.queue.length }})</UiButton
			>
		</div>
	</div>
</template>

<script lang="ts" setup>
import { mdiPlus, mdiShuffleVariant, mdiExportVariant } from "@mdi/js";
import { ref, computed, onBeforeUnmount, onMounted, watch } from "vue";
import { useMediaQuery, useIntersectionObserver } from "@vueuse/core";
import Sortable, { type SortableEvent } from "sortablejs";
import { videoHost } from "@/util/now-playing";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import VideoQueueItem from "@/components/VideoQueueItem.vue";
import { useRoomStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { exportQueue } from "ott-common/queueexport";
import { DEFAULT_MAX_QUEUE_IMPORT_LINES, DEFAULT_MAX_QUEUE_ITEMS } from "ott-common/constants";
import { getQueueCapabilities } from "@/util/backend-status";
import { useCopyFromTextbox } from "./composables";
import { useGrants } from "./composables/grants";

defineEmits(["switchtab"]);

const roomStore = useRoomStore();
// A continuous prefix keeps Sortable indices identical to server queue indices.
const PAGE_SIZE = 16;
function revealDestination(index: number) {
	if (index >= limit.value) {
		showMore();
	}
}
const limit = ref(PAGE_SIZE);
const more = ref<HTMLElement | null>(null);
const visibleQueue = computed(() => roomStore.queue.slice(0, limit.value));
function showMore() {
	limit.value += PAGE_SIZE;
}
watch(
	() => roomStore.name,
	() => {
		limit.value = PAGE_SIZE;
	},
);
watch(
	() => roomStore.queue.length,
	length => {
		if (length === 0) {
			limit.value = PAGE_SIZE;
		}
	},
);
useIntersectionObserver(
	more,
	([entry]) => {
		if (entry?.isIntersecting) {
			showMore();
		}
	},
	{ rootMargin: "200px" },
);
const compact = useMediaQuery(PHONE_MAX_QUERY);
const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
const queueCapabilities = ref({
	maxQueueItems: DEFAULT_MAX_QUEUE_ITEMS,
	maxQueueImportLines: DEFAULT_MAX_QUEUE_IMPORT_LINES,
});
const queueRemaining = computed(() =>
	Math.max(0, queueCapabilities.value.maxQueueItems - roomStore.queue.length),
);
onMounted(async () => {
	queueCapabilities.value = await getQueueCapabilities();
});
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const queueList = ref<HTMLElement | null>(null);
let sortable: Sortable | null = null;

onMounted(() => {
	if (!queueList.value) {
		return;
	}
	sortable = Sortable.create(queueList.value, {
		animation: reducedMotion.value ? 0 : 200,
		handle: ".drag-handle",
		onMove: () => granted("manage-queue.order"),
		onEnd: (event: SortableEvent) => {
			if (
				event.oldIndex === undefined ||
				event.newIndex === undefined ||
				event.oldIndex === event.newIndex
			) {
				return;
			}
			onQueueDragDrop({ oldIndex: event.oldIndex, newIndex: event.newIndex });
		},
	});
});

watch(reducedMotion, value => {
	sortable?.option("animation", value ? 0 : 200);
});

onBeforeUnmount(() => {
	sortable?.destroy();
	sortable = null;
});

function onQueueDragDrop(e: { oldIndex: number; newIndex: number }) {
	roomapi.queueMove(e.oldIndex, e.newIndex);
}

const sharedHost = computed(() => {
	const queue = roomStore.queue;
	if (queue.length < 2) {
		return "";
	}
	const host = videoHost(queue[0]);
	return host && queue.slice(1).every(item => videoHost(item) === host) ? host : "";
});

// A partial runtime would mislead the room when a live or unprobed source is queued.
const totalTime = computed(() => {
	let total = 0;
	for (const item of roomStore.queue) {
		const end = Math.min(item.endAt || Infinity, item.length || Infinity);
		const duration = end - (item.startAt ?? 0);
		if (item.isLive || !Number.isFinite(duration) || duration <= 0) {
			return null;
		}
		total += duration;
	}
	const seconds = Math.ceil(total);
	return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
		.map(value => String(value).padStart(2, "0"))
		.join(":");
});

const exportDialog = ref(false);
const exportedQueue = computed(() => {
	if (!exportDialog.value) {
		return "";
	}
	const queue = [...roomStore.queue];
	if (roomStore.currentSource) {
		queue.unshift(roomStore.currentSource);
	}
	return exportQueue(queue);
});
const exportTextBox = ref();
const {
	copy: copyExported,
	copySuccess: copyExportSuccess,
	copyError: copyExportError,
} = useCopyFromTextbox(exportedQueue, exportTextBox);
</script>

<style lang="scss" scoped>
.video-queue {
	padding-bottom: 8px;
}
.empty-queue,
.queue-controls {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	.ott-btn {
		min-height: 44px;
	}
}
.empty-queue {
	justify-content: center;
	padding-block: 32px;
	gap: 12px;
}
.queue-controls {
	min-height: 52px;
	justify-content: flex-end;
	border-bottom: 1px solid var(--line);
	.ott-btn {
		padding-inline: 10px;
		font-size: inherit;
	}
	.ott-icon {
		margin-inline-end: 6px;
	}
}
.queue-total,
.queue-capacity {
	font-variant-numeric: tabular-nums;
}
.queue-capacity {
	margin-inline-end: auto;
	white-space: nowrap;
}
.queue-total {
	margin-inline-end: 12px;
}
.empty-queue .queue-capacity {
	margin-inline-end: 0;
}
.queue-host {
	margin-inline-end: 18px;
	max-width: 30%;
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}
@container room-tools (max-width: 560px) or (820px <= width < 1024px) {
	.queue-host {
		display: none;
	}
}
@container room-tools (min-width: 820px) {
	.video-queue {
		position: relative;
	}
	.queue-controls {
		position: absolute;
		inset: -46px 0 auto auto;
		z-index: 1;
		min-height: 46px;
		border: 0;
		flex-wrap: nowrap;
		max-width: calc(100% - 410px);
		white-space: nowrap;
	}
	.queue-total {
		margin-inline-end: 8px;
	}
	.queue-host {
		flex-shrink: 1;
	}
}
@container room-tools (max-width: 400px) {
	.queue-controls .ott-btn {
		padding-inline: 5px;
		min-width: 44px;
	}
}
</style>
