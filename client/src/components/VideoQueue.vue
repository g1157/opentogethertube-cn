<template>
	<div class="video-queue">
		<div class="empty-queue" v-if="store.state.room.queue.length === 0">
			<div class="empty-queue-inner">
				<div class="msg">
					{{ $t("video-queue.no-videos") }}
				</div>
				<v-btn
					color="primary"
					variant="tonal"
					size="default"
					class="empty-queue-cta"
					@click="$emit('switchtab')"
				>
					<v-icon class="mr-2" :icon="mdiPlus" />
					{{ $t("video-queue.add-video") }}
				</v-btn>
			</div>
		</div>
		<div class="queue-controls" v-if="store.state.room.queue.length > 0">
			<v-btn
				icon
				variant="tonal"
				size="small"
				:disabled="!granted('manage-queue.order') || store.state.room.queue.length < 2"
				:aria-label="$t('video-queue.shuffle')"
				@click="roomapi.shuffle()"
			>
				<v-icon :icon="mdiShuffleVariant" />
			</v-btn>
			<v-dialog v-model="exportDialog" max-width="600">
				<template v-slot:activator="{ props }">
					<v-btn variant="tonal" size="small" v-bind="props">
						{{ $t("video-queue.export") }}
					</v-btn>
				</template>
				<v-card>
					<v-card-title>{{ $t("video-queue.export-diag-title") }}</v-card-title>
					<v-card-text>
						<span>{{ $t("video-queue.export-hint") }}</span>
						<v-textarea
							v-model="exportedQueue"
							readonly
							ref="exportTextBox"
							:class="copyExportSuccess ? 'text-success' : ''"
							:messages="copyExportSuccess ? $t('share-invite.copied') : ''"
							:error-messages="copyExportError ? $t('share-invite.copy-failed') : ''"
						/>
					</v-card-text>
					<v-card-actions>
						<v-spacer />
						<v-btn variant="text" @click="exportDialog = false">
							{{ $t("common.close") }}
						</v-btn>
						<v-btn color="primary" variant="flat" @click="copyExported">
							{{ $t("common.copy") }}
						</v-btn>
					</v-card-actions>
				</v-card>
			</v-dialog>
		</div>
		<!-- Sortable renders each item as a direct child of this element, so it is the list.
		     The wrapper above also holds the empty state and the queue controls. -->
		<Sortable
			:list="store.state.room.queue"
			@move.capture="() => granted('manage-queue.order')"
			@end="onQueueDragDrop"
			:options="{ animation: 200, handle: '.drag-handle' }"
			:item-key="item => `${item.service}:${item.id}`"
			role="list"
			:aria-label="$t('video-queue.label')"
		>
			<template #item="{ element, index }">
				<VideoQueueItem
					:key="`${element.service}:${element.id}`"
					:item="element"
					:index="index"
					role="listitem"
				/>
			</template>
		</Sortable>
	</div>
</template>

<script lang="ts" setup>
import { mdiPlus, mdiShuffleVariant } from "@mdi/js";
import { ref, computed } from "vue";
import VideoQueueItem from "@/components/VideoQueueItem.vue";
import { useStore } from "@/store";
import { Sortable } from "sortablejs-vue3";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { exportQueue } from "ott-common/queueexport";
import { useCopyFromTextbox } from "./composables";
import { useGrants } from "./composables/grants";

defineEmits(["switchtab"]);

const store = useStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();

function onQueueDragDrop(e: { oldIndex: number; newIndex: number }) {
	if (
		!granted("manage-queue.order") ||
		e.oldIndex === e.newIndex ||
		e.oldIndex < 0 ||
		e.newIndex < 0
	) {
		return;
	}
	roomapi.queueMove(e.oldIndex, e.newIndex);
}

const exportDialog = ref(false);
const exportedQueue = computed(() => {
	const queue = [...store.state.room.queue];
	if (store.state.room.currentSource) {
		queue.unshift(store.state.room.currentSource);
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
	margin: 0 12px;
	padding-bottom: 12px;
	min-height: 200px;
}

.empty-queue {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 188px;
	padding: 28px 16px;
	text-align: center;

	.empty-queue-inner {
		max-width: 360px;
	}

	.msg {
		color: var(--muted-foreground);
		font-size: 0.9rem;
		line-height: 1.65;
		margin-bottom: 14px;
	}

	.empty-queue-cta {
		border: 1px solid color-mix(in srgb, var(--primary) 34%, var(--line));
		border-radius: 999px;
		padding-inline: 20px;
		font-weight: 600;
	}
}

.queue-controls {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 10px 0;
}
</style>
