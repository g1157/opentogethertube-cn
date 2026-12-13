<template>
	<v-dialog
		v-model="open"
		:fullscreen="$vuetify.display.smAndDown"
		:max-width="$vuetify.display.smAndDown ? undefined : 840"
		scrollable
		content-class="room-settings-dialog-content"
		:aria-label="$t('room-settings.dialog-title')"
	>
		<v-card class="room-settings-modal" data-cy="room-settings-dialog">
			<div class="room-settings-modal-head">
				<div class="room-settings-modal-title-wrap">
					<span class="room-settings-modal-icon" aria-hidden="true">
						<v-icon :icon="mdiTuneVariant" size="18" />
					</span>
					<div class="room-settings-modal-titles">
						<h2 class="room-settings-modal-title">
							{{ $t("room-settings.dialog-title") }}
						</h2>
						<span v-if="roomTitle" class="room-settings-modal-sub">
							{{ roomTitle }}
						</span>
					</div>
				</div>
				<v-btn
					icon
					variant="text"
					size="small"
					:aria-label="$t('common.close')"
					data-cy="room-settings-close"
					@click="open = false"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</div>

			<v-divider />

			<v-card-text class="room-settings-modal-body">
				<RoomSettingsForm ref="formRef" dialog-mode />
			</v-card-text>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { mdiClose, mdiTuneVariant } from "@mdi/js";
import { nextTick, ref, watch } from "vue";
import RoomSettingsForm from "@/components/RoomSettingsForm.vue";

const open = defineModel<boolean>({ default: false });

defineProps<{
	roomTitle?: string;
}>();

const formRef = ref<InstanceType<typeof RoomSettingsForm> | null>(null);

watch(open, async visible => {
	if (!visible) {
		return;
	}
	await nextTick();
	await formRef.value?.loadRoomSettings();
});
</script>

<style scoped>
.room-settings-modal {
	border: 1px solid var(--line-strong);
	border-radius: 14px;
	background: var(--background);
	overflow: hidden;
}

.room-settings-modal-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	padding: 14px 18px;
	background: var(--card);
}

.room-settings-modal-title-wrap {
	display: flex;
	align-items: center;
	gap: 11px;
	min-width: 0;
}

.room-settings-modal-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 34px;
	height: 34px;
	border-radius: 9px;
	border: 1px solid color-mix(in srgb, var(--primary) 32%, var(--line));
	background: color-mix(in srgb, var(--primary) 12%, transparent);
	color: var(--primary);
	flex-shrink: 0;
}

.room-settings-modal-titles {
	display: flex;
	flex-direction: column;
	min-width: 0;
}

.room-settings-modal-title {
	margin: 0;
	font-size: 1rem;
	font-weight: 700;
	line-height: 1.3;
	color: var(--foreground);
}

.room-settings-modal-sub {
	font-size: 0.78rem;
	color: var(--muted-foreground);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.room-settings-modal-body {
	padding: 0 !important;
	background: var(--background);
}

@media (max-width: 959px) {
	.room-settings-modal {
		border: 0;
		border-radius: 0;
	}
}
</style>
