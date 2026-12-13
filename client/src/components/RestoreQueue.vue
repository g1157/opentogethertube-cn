<template>
	<div>
		<Transition name="banner">
			<v-banner
				class="restore"
				color="primary"
				:text="$t('video-queue.restore')"
				:stacked="false"
				lines="one"
				sticky
				v-if="(store.state.room.prevQueue?.length ?? 0) > 0"
			>
				<template v-slot:actions>
					<v-btn color="primary" variant="tonal" @click="showDialog">{{
						$t("common.show")
					}}</v-btn>
					<v-btn variant="text" @click="discard">{{ $t("common.discard") }}</v-btn>
				</template>
			</v-banner>
		</Transition>
		<v-dialog
			v-model="showRestorePreview"
			transition="dialog-bottom-transition"
			max-width="640"
			scrollable
		>
			<v-card>
				<v-card-title>
					{{ $t("video-queue.restore-queue") }}
				</v-card-title>
				<v-card-text>
					<div>{{ $t("video-queue.restore-queue-hint") }}</div>
					<div
						v-for="video in store.state.room.prevQueue"
						:key="`${video.service}:${video.id}`"
					>
						<VideoQueueItem :item="video" :hide-all-buttons="true" />
					</div>
				</v-card-text>
				<v-card-actions>
					<v-btn variant="text" color="error" @click="discard">{{
						$t("common.discard")
					}}</v-btn>
					<v-spacer />
					<v-btn variant="text" @click="showRestorePreview = false">{{
						$t("common.cancel")
					}}</v-btn>
					<v-btn color="primary" variant="flat" @click="restore">{{
						$t("common.restore")
					}}</v-btn>
				</v-card-actions>
			</v-card>
		</v-dialog>
	</div>
</template>

<script lang="ts" setup>
import { ref } from "vue";
import { useStore } from "../store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import VideoQueueItem from "./VideoQueueItem.vue";

const store = useStore();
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

<style lang="scss" scoped>
@use "./banner-transitions.scss";

.restore {
	margin-top: 10px;
}
</style>
