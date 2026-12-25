<template>
	<div>
		<Transition name="banner">
			<UiBanner
				class="restore"
				color="primary"
				:text="$t('video-queue.restore')"
				:stacked="false"
				lines="one"
				sticky
				v-if="(roomStore.prevQueue?.length ?? 0) > 0"
			>
				<template v-slot:actions>
					<UiButton color="primary" @click="showDialog">{{ $t("common.show") }}</UiButton>
					<UiButton color="default" @click="discard">{{ $t("common.discard") }}</UiButton>
				</template>
			</UiBanner>
		</Transition>
		<UiDialog v-model="showRestorePreview" transition="dialog-bottom-transition" width="auto">
			<UiCard>
				<div class="ott-dialog-header">
					<UiCardTitle>
						{{ $t("video-queue.restore-queue") }}
					</UiCardTitle>
					<UiButton
						icon
						variant="text"
						size="small"
						:aria-label="$t('common.close')"
						@click="showRestorePreview = false"
					>
						<UiIcon :icon="mdiClose" />
					</UiButton>
				</div>
				<UiCardText>
					<div>{{ $t("video-queue.restore-queue-hint") }}</div>
					<div v-for="video in roomStore.prevQueue" :key="video.id">
						<VideoQueueItem :item="video" :hide-all-buttons="true" />
					</div>
				</UiCardText>
				<UiCardActions>
					<UiButton color="primary" @click="restore">{{ $t("common.restore") }}</UiButton>
					<UiButton @click="discard">{{ $t("common.discard") }}</UiButton>
				</UiCardActions>
			</UiCard>
		</UiDialog>
	</div>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import { ref } from "vue";
import { useRoomStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import VideoQueueItem from "./VideoQueueItem.vue";

const roomStore = useRoomStore();
const connection = useConnection();
const roomapi = useRoomApi(connection);

const showRestorePreview = ref(false);

function showDialog() {
	showRestorePreview.value = true;
}

function restore() {
	roomapi.restoreQueue();
	showRestorePreview.value = false;
}

function discard() {
	roomapi.restoreQueue({ discard: true });
	showRestorePreview.value = false;
}
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "./banner-transitions.scss";

.restore {
	margin-top: 10px;
}
</style>
