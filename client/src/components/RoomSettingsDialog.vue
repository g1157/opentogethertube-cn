<template>
	<v-dialog
		v-model="open"
		:fullscreen="$vuetify.display.smAndDown"
		:max-width="$vuetify.display.smAndDown ? undefined : 860"
		scrollable
		content-class="room-settings-dialog-content"
		:aria-label="$t('room.tabs.settings')"
	>
		<v-card class="room-settings-modal" data-cy="room-settings-dialog">
			<div class="room-settings-modal-head">
				<div class="room-settings-modal-title-wrap">
					<span class="room-settings-modal-icon" aria-hidden="true">
						<v-icon :icon="mdiTuneVariant" size="18" />
					</span>
					<div class="room-settings-modal-titles">
						<h2 class="room-settings-modal-title">
							{{ $t("room.tabs.settings") }}
						</h2>
						<span v-if="roomTitle" class="room-settings-modal-sub">
							{{ roomTitle }}
						</span>
					</div>
				</div>

				<div
					class="settings-scope-tabs"
					role="tablist"
					:aria-label="$t('room.tabs.settings')"
				>
					<button
						type="button"
						role="tab"
						class="scope-tab"
						:class="{ 'is-active': scope === 'room' }"
						:aria-selected="scope === 'room'"
						data-cy="settings-scope-room"
						@click="scope = 'room'"
					>
						{{ $t("room-settings.dialog-title") }}
					</button>
					<button
						type="button"
						role="tab"
						class="scope-tab"
						:class="{ 'is-active': scope === 'preferences' }"
						:aria-selected="scope === 'preferences'"
						data-cy="settings-scope-preferences"
						@click="scope = 'preferences'"
					>
						{{ $t("client-settings.activator") }}
					</button>
				</div>

				<v-btn
					icon
					variant="text"
					size="small"
					class="modal-close-btn"
					:aria-label="$t('common.close')"
					data-cy="room-settings-close"
					@click="open = false"
				>
					<v-icon :icon="mdiClose" />
				</v-btn>
			</div>

			<v-divider />

			<v-card-text ref="bodyRef" class="room-settings-modal-body">
				<RoomSettingsForm v-show="scope === 'room'" ref="formRef" dialog-mode />
				<ClientSettingsPanel
					v-show="scope === 'preferences'"
					ref="prefsRef"
					@saved="open = false"
				/>
			</v-card-text>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { mdiClose, mdiTuneVariant } from "@mdi/js";
import { nextTick, ref, watch } from "vue";
import ClientSettingsPanel from "@/components/ClientSettingsPanel.vue";
import RoomSettingsForm from "@/components/RoomSettingsForm.vue";

export type SettingsModalScope = "room" | "preferences";

const open = defineModel<boolean>({ default: false });
const scope = defineModel<SettingsModalScope>("scope", { default: "room" });

defineProps<{
	roomTitle?: string;
}>();

const formRef = ref<InstanceType<typeof RoomSettingsForm> | null>(null);
const prefsRef = ref<InstanceType<typeof ClientSettingsPanel> | null>(null);
const bodyRef = ref<{ $el: HTMLElement } | null>(null);

/** Each scope starts at its own top instead of inheriting the previous scroll offset. */
watch(scope, async () => {
	await nextTick();
	bodyRef.value?.$el?.scrollTo({ top: 0 });
});

watch(open, async visible => {
	if (!visible) {
		return;
	}
	await nextTick();
	prefsRef.value?.reload();
	await formRef.value?.loadRoomSettings();
});
</script>

<style scoped>
.room-settings-modal {
	border: 1px solid var(--line-strong);
	border-radius: 14px;
	background: var(--background);
	overflow: hidden;
	height: min(620px, calc(100dvh - 80px));
}

.room-settings-modal-head {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 12px 16px;
	background: var(--card);
	flex-wrap: wrap;
}

.room-settings-modal-title-wrap {
	display: flex;
	align-items: center;
	gap: 10px;
	min-width: 0;
}

.room-settings-modal-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 32px;
	height: 32px;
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
	font-size: 0.96rem;
	font-weight: 700;
	line-height: 1.25;
	color: var(--foreground);
}

.room-settings-modal-sub {
	font-size: 0.75rem;
	color: var(--muted-foreground);
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
	max-width: 180px;
}

.settings-scope-tabs {
	display: inline-flex;
	align-items: center;
	gap: 3px;
	margin-left: auto;
	padding: 3px;
	border: 1px solid var(--line);
	border-radius: 10px;
	background: var(--background);
}

.scope-tab {
	padding: 5px 12px;
	border: 0;
	border-radius: 7px;
	background: transparent;
	color: var(--muted-foreground);
	font-size: 0.8rem;
	font-weight: 600;
	cursor: pointer;
	transition:
		background 0.14s ease,
		color 0.14s ease;
}

.scope-tab:hover {
	color: var(--foreground);
}

.scope-tab.is-active {
	background: color-mix(in srgb, var(--primary) 16%, var(--card));
	color: var(--primary);
}

.modal-close-btn {
	flex-shrink: 0;
}

.room-settings-modal-body {
	padding: 0 !important;
	background: var(--background);
}

@media (max-width: 959px) {
	.room-settings-modal {
		border: 0;
		border-radius: 0;
		height: 100%;
	}
}

@media (max-width: 599px) {
	.settings-scope-tabs {
		order: 3;
		width: 100%;
		margin-left: 0;
	}

	.scope-tab {
		flex: 1;
		text-align: center;
	}

	.modal-close-btn {
		margin-left: auto;
	}
}
</style>
