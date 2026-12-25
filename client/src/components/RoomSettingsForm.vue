<template>
	<div class="room-settings" data-player-shortcuts="off">
		<p
			v-if="!canEditAnySetting"
			class="settings-readonly"
			data-cy="room-settings-readonly-hint"
		>
			<UiIcon :icon="mdiLockOutline" size="16" />
			{{ $t("room-settings.read-only-hint") }}
		</p>
		<UiForm @submit.prevent="submitRoomSettings">
			<section class="setting-section">
				<h3>{{ $t("room-settings.details") }}</h3>
				<div class="setting-fields">
					<UiInput
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						:label="$t('room-settings.title')"
						v-model="settings.title.value"
						:loading="isLoadingRoomSettings || dirtySettings.includes('title')"
						:disabled="!granted('configure-room.set-title')"
						data-cy="input-title"
					/>
					<UiSelect
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						:label="$t('room-settings.visibility')"
						:items="[
							{ title: $t('room-settings.public'), value: Visibility.Public },
							{ title: $t('room-settings.unlisted'), value: Visibility.Unlisted },
						]"
						v-model="settings.visibility.value"
						:menu="visibilityMenuOpen"
						@update:menu="visibilityMenuOpen = $event"
						:loading="isLoadingRoomSettings || dirtySettings.includes('visibility')"
						:disabled="!granted('configure-room.set-visibility')"
						data-cy="select-visibility"
					>
						<template #item="{ props }">
							<UiListItem v-bind="props" />
						</template>
					</UiSelect>
					<UiInput
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						:label="$t('room-settings.description')"
						v-model="settings.description.value"
						:loading="isLoadingRoomSettings || dirtySettings.includes('description')"
						:disabled="!granted('configure-room.set-description')"
						data-cy="input-description"
						class="settings-description"
					/>
				</div>
			</section>
			<section class="setting-section">
				<h3>{{ $t("room-settings.playback") }}</h3>
				<div class="setting-fields">
					<UiSelect
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						:label="$t('room-settings.queue-mode')"
						:items="[
							{
								title: $t('room-settings.manual'),
								value: QueueMode.Manual,
								description: $t('room-settings.manual-hint'),
							},
							{
								title: $t('room-settings.vote'),
								value: QueueMode.Vote,
								description: $t('room-settings.vote-hint'),
							},
							{
								title: $t('room-settings.loop'),
								value: QueueMode.Loop,
								description: $t('room-settings.loop-hint'),
							},
							...(!isEdgePreview
								? [
										{
											title: $t('room-settings.dj'),
											value: QueueMode.Dj,
											description: $t('room-settings.dj-hint'),
										},
									]
								: []),
						]"
						v-model="settings.queueMode.value"
						:loading="isLoadingRoomSettings || dirtySettings.includes('queueMode')"
						:disabled="!granted('configure-room.set-queue-mode')"
						data-cy="select-queueMode"
					>
						<template #item="{ props, item }">
							<UiListItem v-bind="props">
								<span class="text-grey text-caption">{{
									item.raw.description
								}}</span>
							</UiListItem>
						</template>
					</UiSelect>
					<AutoSkipSegmentSettings
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						v-if="!isEdgePreview"
						:loading="
							isLoadingRoomSettings ||
							dirtySettings.includes('autoSkipSegmentCategories')
						"
						:disabled="!granted('configure-room.other')"
						v-model="settings.autoSkipSegmentCategories.value"
					/>
					<UiSelect
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						v-if="!isEdgePreview"
						:label="$t('room-settings.restore-queue')"
						:items="[
							{
								title: $t(`behavior.${BehaviorOption.Always}`),
								value: BehaviorOption.Always,
							},
							{
								title: $t(`behavior.${BehaviorOption.Prompt}`),
								value: BehaviorOption.Prompt,
							},
							{
								title: $t(`behavior.${BehaviorOption.Never}`),
								value: BehaviorOption.Never,
							},
						]"
						v-model="settings.restoreQueueBehavior.value"
						:loading="
							isLoadingRoomSettings || dirtySettings.includes('restoreQueueBehavior')
						"
						:disabled="!granted('configure-room.other')"
						data-cy="select-restore-queue"
					>
						<template #item="{ props }">
							<UiListItem v-bind="props" />
						</template>
					</UiSelect>
					<UiCheckbox
						density="comfortable"
						hide-details="auto"
						v-model="settings.enableVoteSkip.value"
						:label="$t('room-settings.enable-vote-skip')"
						:disabled="!granted('configure-room.other')"
						data-cy="input-vote-skip"
					/>
					<UiSelect
						density="comfortable"
						hide-details="auto"
						variant="outlined"
						v-if="!isEdgePreview"
						v-model="settings.bufferGateMode.value"
						:label="$t('room-settings.buffer-gate')"
						:hint="$t('room-settings.buffer-gate-hint')"
						persistent-hint
						:items="[
							{
								title: $t('room-settings.buffer-gate-off'),
								value: BufferGateMode.Off,
							},
							{
								title: $t('room-settings.buffer-gate-pause'),
								value: BufferGateMode.Pause,
							},
						]"
						:loading="isLoadingRoomSettings || dirtySettings.includes('bufferGateMode')"
						:disabled="!granted('configure-room.other')"
						data-cy="select-buffer-gate"
						class="settings-buffer"
					/>
				</div>
			</section>
			<section class="setting-section">
				<h3>{{ $t("room-settings.access") }}</h3>
				<div class="setting-access">
					<PermissionsEditor
						v-if="
							roomStore.hasOwner &&
							(isEdgePreview ? usersStore.self?.role === Role.Owner : appStore.user)
						"
						v-model="settings.grants.value as Grants"
						:current-role="usersStore.self?.role ?? Role.Owner"
					/>
					<div v-else-if="!roomStore.hasOwner">
						{{ $t("room-settings.room-needs-owner") }}
						<span v-if="!appStore.user">
							{{ $t("room-settings.login-to-claim") }}
						</span>
						<div v-if="appStore.user" class="claim-secret-field">
							<UiInput
								v-model="claimSecret"
								:label="$t('room-settings.claim-secret')"
								:hint="$t('room-settings.claim-secret-hint')"
								persistent-hint
								density="compact"
								autocomplete="off"
								data-cy="claim-secret"
							/>
						</div>
					</div>
					<div v-else>
						{{ $t("room-settings.arent-able-to-modify-permissions") }}
					</div>
					<UiDivider v-if="isOwner && !isEdgePreview" class="my-4" />
					<div v-if="isOwner && !isEdgePreview" class="room-password-settings">
						<div class="password-title-row">
							<UiIcon
								:icon="hasPassword ? mdiLockOutline : mdiLockOpenOutline"
								color="primary"
								size="small"
							/>
							<span class="password-title">{{ $t("room-password.title") }}</span>
							<UiSpacer />
							<UiChip
								size="small"
								:color="hasPassword ? 'primary' : undefined"
								:variant="hasPassword ? 'tonal' : 'outlined'"
							>
								{{
									hasPassword
										? $t("room-password.set")
										: $t("room-password.not-set")
								}}
							</UiChip>
						</div>
						<div class="password-hint">{{ $t("room-password.hint") }}</div>
						<div class="password-actions">
							<UiButton
								size="small"
								:variant="hasPassword ? 'text' : 'tonal'"
								color="primary"
								:prepend-icon="mdiKeyOutline"
								@click="openPasswordDialog"
								data-cy="btn-set-password"
							>
								{{
									hasPassword
										? $t("room-password.change")
										: $t("room-password.set-action")
								}}
							</UiButton>
							<UiButton
								v-if="hasPassword"
								size="small"
								variant="text"
								color="error"
								:prepend-icon="mdiTrashCanOutline"
								:loading="passwordBusy"
								@click="clearPassword"
								data-cy="btn-clear-password"
							>
								{{ $t("room-password.clear") }}
							</UiButton>
						</div>
						<UiDialog v-model="passwordDialogVisible" max-width="420">
							<UiCard>
								<UiCardTitle class="password-dialog-title">
									<UiIcon :icon="mdiLockOutline" color="primary" />
									<span>
										{{
											hasPassword
												? $t("room-password.dialog-change")
												: $t("room-password.dialog-set")
										}}
									</span>
								</UiCardTitle>
								<UiCardText>
									<UiInput
										v-model="newPassword"
										:type="showPassword ? 'text' : 'password'"
										:label="$t('room-password.field-label')"
										:hint="$t('room-password.field-hint')"
										persistent-hint
										autocomplete="new-password"
										data-cy="input-room-password"
									>
										<template #append-inner>
											<UiButton
												:icon="
													showPassword ? mdiEyeOffOutline : mdiEyeOutline
												"
												variant="text"
												size="x-small"
												:aria-label="
													$t(
														showPassword
															? 'room-password.hide'
															: 'room-password.show',
													)
												"
												@click="showPassword = !showPassword"
												data-cy="btn-toggle-password"
											/>
										</template>
									</UiInput>
								</UiCardText>
								<UiCardActions>
									<UiSpacer />
									<UiButton variant="text" @click="passwordDialogVisible = false">
										{{ $t("common.cancel") }}
									</UiButton>
									<UiButton
										variant="flat"
										color="primary"
										:loading="passwordBusy"
										:disabled="newPassword.length < 4"
										@click="savePassword"
										data-cy="btn-save-password"
									>
										{{ $t("common.save") }}
									</UiButton>
								</UiCardActions>
							</UiCard>
						</UiDialog>
					</div>
				</div>
			</section>
			<div class="submit" v-if="canEditAnySetting || (!roomStore.hasOwner && appStore.user)">
				<UiButton
					variant="text"
					v-if="!roomStore.hasOwner && appStore.user"
					type="button"
					@click="claimOwnership"
					data-cy="claim"
				>
					{{ $t("room-settings.claim") }}
				</UiButton>
				<UiButton
					v-if="canEditAnySetting"
					variant="flat"
					color="primary"
					type="submit"
					@click.prevent="submitRoomSettings"
					:loading="isLoadingRoomSettings"
					:disabled="dirtySettings.length === 0"
					data-cy="save"
				>
					{{ $t("common.save") }}
				</UiButton>
			</div>
		</UiForm>
	</div>
</template>

<script lang="ts" setup>
import omit from "lodash/omit";
import {
	mdiEyeOffOutline,
	mdiEyeOutline,
	mdiKeyOutline,
	mdiLockOpenOutline,
	mdiLockOutline,
	mdiTrashCanOutline,
} from "@mdi/js";
import PermissionsEditor from "@/components/PermissionsEditor.vue";
import { isEdgePreview } from "@/edge-preview";
import { ToastStyle } from "@/models/toast";
import { API } from "@/common-http";
import {
	Visibility,
	QueueMode,
	type RoomSettings,
	Role,
	BehaviorOption,
	BufferGateMode,
} from "ott-common/models/types";
import { Grants } from "ott-common/permissions";
import toast from "@/util/toast";
import { type Ref, computed, nextTick, onMounted, reactive, ref, toRefs } from "vue";
import { useRoomStore, useUsersStore, useAppStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { OttApiResponseGetRoom } from "ott-common/models/rest-api";
import { useGrants } from "./composables/grants";
import { useRoute } from "vue-router";
import { watch } from "vue";
import AutoSkipSegmentSettings from "./AutoSkipSegmentSettings.vue";
import { serverErrorMessage } from "@/util/server-error";
import { useConnection } from "@/plugins/connection";
import { clearRoomClaimSecret, getRoomClaimSecret } from "@/util/room-claim-secret";

const roomStore = useRoomStore();
const usersStore = useUsersStore();
const appStore = useAppStore();
const { t } = useI18n();
const connection = useConnection();
const granted = useGrants();
const canEditAnySetting = computed(
	() =>
		granted("configure-room.set-title") ||
		granted("configure-room.set-description") ||
		granted("configure-room.set-visibility") ||
		granted("configure-room.set-queue-mode") ||
		granted("configure-room.set-permissions.for-all-unregistered-users") ||
		granted("configure-room.set-permissions.for-all-registered-users") ||
		granted("configure-room.set-permissions.for-trusted-users") ||
		granted("configure-room.set-permissions.for-moderator") ||
		granted("configure-room.other"),
);
const route = useRoute();

const isLoadingRoomSettings = ref(false);
const visibilityMenuOpen = ref(false);
const roomName = computed(() => String(route.params.roomId ?? roomStore.name));
const claimSecret = ref("");
onMounted(() => {
	const stored = getRoomClaimSecret(roomName.value);
	if (stored) {
		claimSecret.value = stored;
	}
});

function openVisibilityMenu() {
	visibilityMenuOpen.value = true;
}

const inputRoomSettings = reactive<RoomSettings>({
	title: "",
	description: "",
	visibility: Visibility.Public,
	queueMode: QueueMode.Manual,
	grants: new Grants(),
	autoSkipSegmentCategories: Array.from([]),
	restoreQueueBehavior: BehaviorOption.Prompt,
	enableVoteSkip: false,
	bufferGateMode: BufferGateMode.Off,
});

const settings = toRefs(inputRoomSettings);
const dirtySettings: Ref<(keyof RoomSettings)[]> = ref([]);
for (const key of Object.keys(inputRoomSettings) as (keyof RoomSettings)[]) {
	watch(settings[key], () => {
		if (!dirtySettings.value.includes(key)) {
			dirtySettings.value.push(key);
		}
	});
}

onMounted(async () => {
	await loadRoomSettings();
});

function intoSettings(obj: OttApiResponseGetRoom): RoomSettings {
	return {
		...omit(obj, ["name", "isTemporary", "users", "queue", "hasOwner", "grants"]),
		grants: new Grants(obj.grants),
		bufferGateMode: obj.bufferGateMode ?? BufferGateMode.Off,
	};
}

let loadingRoom: Promise<void> | undefined;
async function loadRoomSettings() {
	// Mount, the visibility shortcut and tab activation may all request the same load.
	// Never overwrite edits when the viewer briefly visits another panel.
	if (loadingRoom) {
		return loadingRoom;
	}
	if (dirtySettings.value.length || isLoadingRoomSettings.value) {
		return;
	}
	loadingRoom = fetchSettings();
	try {
		await loadingRoom;
	} finally {
		loadingRoom = undefined;
	}
}
async function fetchSettings() {
	// we have to make an API request because visibility is not sent in sync messages.
	isLoadingRoomSettings.value = true;
	try {
		const res = await API.get<OttApiResponseGetRoom>(
			`/room/${route.params.roomId ?? roomStore.name}`,
		);
		// The user may have started editing while a refresh was in flight.
		Object.assign(inputRoomSettings, omit(intoSettings(res.data), dirtySettings.value));
		const edited = [...dirtySettings.value];
		await nextTick();
		dirtySettings.value = edited;
	} catch (err) {
		console.error(err);
		toast.add({
			content: t("room-settings.load-failed"),
			duration: 5000,
			style: ToastStyle.Error,
		});
	}
	isLoadingRoomSettings.value = false;
}

function getRoomSettingsSubmit(): Partial<RoomSettings> {
	const propsToGrants = {
		title: "set-title",
		description: "set-description",
		visibility: "set-visibility",
		queueMode: "set-queue-mode",
		autoSkipSegmentCategories: "other",
		restoreQueueBehavior: "other",
		enableVoteSkip: "other",
		bufferGateMode: "other",
	};
	const blocked: (keyof RoomSettings)[] = [];
	// Reopening a draft must not submit an old permissions snapshot alongside a title edit.
	if (!dirtySettings.value.includes("grants")) {
		blocked.push("grants");
	}
	if (isEdgePreview) {
		blocked.push("bufferGateMode");
	}
	for (const prop of Object.keys(propsToGrants)) {
		if (
			!dirtySettings.value.includes(prop as keyof typeof propsToGrants) ||
			!granted(`configure-room.${propsToGrants[prop]}`)
		) {
			blocked.push(prop as keyof typeof propsToGrants);
		}
	}
	return omit(inputRoomSettings, blocked);
}

/** Take room settings from the UI and submit them to the server. */
async function submitRoomSettings() {
	if (isLoadingRoomSettings.value || dirtySettings.value.length === 0) {
		return;
	}
	isLoadingRoomSettings.value = true;
	try {
		await API.patch(`/room/${route.params.roomId ?? roomStore.name}`, getRoomSettingsSubmit());
		toast.add({
			style: ToastStyle.Success,
			content: t("room-settings.settings-applied").toString(),
			duration: 4000,
		});
		dirtySettings.value = [];
	} catch (e) {
		console.error("Failed to apply room settings", e);
		toast.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(e.response?.data?.error),
			duration: 6000,
		});
	}
	isLoadingRoomSettings.value = false;
}

const passwordDialogVisible = ref(false);
const newPassword = ref("");
const passwordBusy = ref(false);
const showPassword = ref(false);
const isOwner = computed(() => usersStore.self?.role === Role.Owner);
const hasPassword = computed(() => roomStore.hasPassword === true);

function openPasswordDialog() {
	newPassword.value = "";
	showPassword.value = false;
	passwordDialogVisible.value = true;
}

async function savePassword() {
	passwordBusy.value = true;
	try {
		await API.patch(`/room/${route.params.roomId ?? roomStore.name}/password`, {
			password: newPassword.value,
		});
		toast.add({
			style: ToastStyle.Success,
			content: t("room-password.applied").toString(),
			duration: 4000,
		});
		passwordDialogVisible.value = false;
	} catch (e) {
		console.error("Failed to set the room password", e);
		toast.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(e.response?.data?.error),
			duration: 6000,
		});
	}
	passwordBusy.value = false;
}

async function clearPassword() {
	passwordBusy.value = true;
	try {
		await API.patch(`/room/${route.params.roomId ?? roomStore.name}/password`, {
			password: null,
		});
		toast.add({
			style: ToastStyle.Success,
			content: t("room-password.cleared").toString(),
			duration: 4000,
		});
	} catch (e) {
		console.error("Failed to clear the room password", e);
		toast.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(e.response?.data?.error),
			duration: 6000,
		});
	}
	passwordBusy.value = false;
}

async function claimOwnership() {
	isLoadingRoomSettings.value = true;
	try {
		await API.patch(`/room/${route.params.roomId ?? roomStore.name}`, {
			claim: true,
			...(claimSecret.value.trim() ? { claimSecret: claimSecret.value.trim() } : {}),
		});
		clearRoomClaimSecret(roomName.value);
		// The room now belongs to this account, but the open socket still carries the
		// guest identity it joined with. Re-authenticate so the new role takes effect
		// right away instead of after a reload.
		connection.reauthenticate();
		toast.add({
			style: ToastStyle.Success,
			content: t("room-settings.now-own-the-room", {
				room: route.params.roomId ?? roomStore.name,
			}).toString(),
			duration: 4000,
		});
	} catch (e) {
		console.error("Failed to claim the room", e);
		toast.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(e.response?.data?.error),
			duration: 6000,
		});
	}
	isLoadingRoomSettings.value = false;
}
defineExpose({
	loadRoomSettings,
	openVisibilityMenu,
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
.room-settings {
	padding-top: 4px;
	.settings-readonly {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 12px;
		font-size: 0.8125rem;
		color: var(--muted-foreground);
	}
	.setting-fields .v-field--disabled {
		opacity: 0.78;
	}
	.setting-section {
		display: grid;
		grid-template-columns: minmax(132px, 16%) minmax(0, 1fr);
		gap: 18px;
		padding-block: 20px;
		border-bottom: 1px solid var(--line);
		h3 {
			font-size: 0.9375rem;
			padding-top: 10px;
			color: var(--foreground);
		}
	}
	.setting-fields {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
		align-items: start;
		.v-input {
			min-width: 0;
		}
		.v-input__details {
			padding: 6px 0 0;
		}
		.v-messages {
			line-height: 1.5;
		}
	}
	@container room-tools (min-width: 641px) {
		.setting-fields .settings-description {
			grid-column: 1 / -1;
			grid-row: 2;
		}
		.setting-fields .settings-buffer {
			grid-column: 1 / -1;
		}
	}
	.setting-access {
		min-width: 0;
		padding-block: 8px;
		color: var(--muted-foreground);
		font-size: 0.875rem;
		> .v-container {
			padding: 0;
		}
	}
	.submit {
		display: flex;
		justify-content: flex-end;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		position: sticky;
		z-index: 2;
		bottom: 0;
		padding-block: 10px max(10px, env(safe-area-inset-bottom));
		background: var(--background);
		.ott-btn {
			min-width: 104px;
			min-height: 44px;
		}
	}
	.password-actions .ott-btn {
		min-height: 44px;
	}
	@container room-tools (max-width: 950px) {
		.setting-section {
			grid-template-columns: minmax(0, 1fr);
			gap: 14px;
			h3 {
				padding-top: 0;
			}
		}
	}
	@container room-tools (max-width: 640px) {
		.setting-fields {
			grid-template-columns: minmax(0, 1fr);
			gap: 14px;
		}
		.setting-access {
			padding-block: 0;
		}
	}
}

.room-password-settings {
	.password-title-row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 4px;
	}

	.password-title {
		font-size: 0.875rem;
		font-weight: 500;
		line-height: 1.375;
	}

	.password-hint {
		font-size: 0.75rem;
		line-height: 1.4;
		color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
		margin-bottom: 12px;
	}

	.password-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
}

// The dialog renders in a teleported overlay outside this form, so its title row
// cannot rely on the nesting above.
.password-dialog-title {
	display: flex;
	align-items: center;
	gap: 8px;
}
</style>
