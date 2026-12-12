<template>
	<div class="room-settings" style="margin: 12px">
		<v-alert
			v-if="!canEditAnySetting"
			type="info"
			variant="tonal"
			density="compact"
			class="mb-3"
			data-cy="room-settings-readonly-hint"
		>
			{{ $t("room-settings.read-only-hint") }}
		</v-alert>
		<v-form @submit="submitRoomSettings">
			<v-text-field
				:label="$t('room-settings.title')"
				v-model="settings.title.value"
				:loading="isLoadingRoomSettings || dirtySettings.includes('title')"
				:disabled="!granted('configure-room.set-title')"
				data-cy="input-title"
			/>
			<v-text-field
				:label="$t('room-settings.description')"
				v-model="settings.description.value"
				:loading="isLoadingRoomSettings || dirtySettings.includes('description')"
				:disabled="!granted('configure-room.set-description')"
				data-cy="input-description"
			/>
			<v-select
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
					<v-list-item v-bind="props" />
				</template>
			</v-select>
			<v-select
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
					<v-list-item v-bind="props">
						<span class="text-grey text-caption">{{ item.raw.description }}</span>
					</v-list-item>
				</template>
			</v-select>
			<AutoSkipSegmentSettings
				v-if="!isEdgePreview"
				:loading="
					isLoadingRoomSettings || dirtySettings.includes('autoSkipSegmentCategories')
				"
				:disabled="!granted('configure-room.other')"
				v-model="settings.autoSkipSegmentCategories.value"
			/>
			<v-select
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
				:loading="isLoadingRoomSettings || dirtySettings.includes('restoreQueueBehavior')"
				:disabled="!granted('configure-room.other')"
				data-cy="select-restore-queue"
			>
				<template #item="{ props }">
					<v-list-item v-bind="props" />
				</template>
			</v-select>
			<v-checkbox
				v-model="settings.enableVoteSkip.value"
				:label="$t('room-settings.enable-vote-skip')"
				:disabled="!granted('configure-room.other')"
				data-cy="input-vote-skip"
			/>
			<v-select
				v-if="!isEdgePreview"
				v-model="settings.bufferGateMode.value"
				:label="$t('room-settings.buffer-gate')"
				:hint="$t('room-settings.buffer-gate-hint')"
				persistent-hint
				:items="[
					{ title: $t('room-settings.buffer-gate-off'), value: BufferGateMode.Off },
					{ title: $t('room-settings.buffer-gate-pause'), value: BufferGateMode.Pause },
				]"
				:loading="isLoadingRoomSettings || dirtySettings.includes('bufferGateMode')"
				:disabled="!granted('configure-room.other')"
				data-cy="select-buffer-gate"
			/>
			<PermissionsEditor
				v-if="
					store.state.room.hasOwner &&
					(isEdgePreview
						? store.getters['users/self']?.role === Role.Owner
						: store.state.user)
				"
				v-model="settings.grants.value as Grants"
				:current-role="store.getters['users/self']?.role ?? Role.Owner"
			/>
			<div v-else-if="!store.state.room.hasOwner">
				{{ $t("room-settings.room-needs-owner") }}
				<span v-if="!store.state.user">
					{{ $t("room-settings.login-to-claim") }}
				</span>
			</div>
			<div v-else>
				{{ $t("room-settings.arent-able-to-modify-permissions") }}
			</div>
			<v-divider class="my-4" />
			<div v-if="isOwner" class="room-password-settings">
				<div class="password-title-row">
					<v-icon
						:icon="hasPassword ? mdiLockOutline : mdiLockOpenOutline"
						color="primary"
						size="small"
					/>
					<span class="password-title">{{ $t("room-password.title") }}</span>
					<v-spacer />
					<v-chip
						size="small"
						:color="hasPassword ? 'primary' : undefined"
						:variant="hasPassword ? 'tonal' : 'outlined'"
					>
						{{ hasPassword ? $t("room-password.set") : $t("room-password.not-set") }}
					</v-chip>
				</div>
				<div class="password-hint">{{ $t("room-password.hint") }}</div>
				<div class="password-actions">
					<v-btn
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
					</v-btn>
					<v-btn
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
					</v-btn>
				</div>
				<v-dialog v-model="passwordDialogVisible" max-width="420">
					<v-card>
						<v-card-title class="password-dialog-title">
							<v-icon :icon="mdiLockOutline" color="primary" />
							<span>
								{{
									hasPassword
										? $t("room-password.dialog-change")
										: $t("room-password.dialog-set")
								}}
							</span>
						</v-card-title>
						<v-card-text>
							<v-text-field
								v-model="newPassword"
								:type="showPassword ? 'text' : 'password'"
								:label="$t('room-password.field-label')"
								:hint="$t('room-password.field-hint')"
								persistent-hint
								autocomplete="new-password"
								data-cy="input-room-password"
							>
								<template #append-inner>
									<v-btn
										:icon="showPassword ? mdiEyeOffOutline : mdiEyeOutline"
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
							</v-text-field>
						</v-card-text>
						<v-card-actions>
							<v-spacer />
							<v-btn variant="text" @click="passwordDialogVisible = false">
								{{ $t("common.cancel") }}
							</v-btn>
							<v-btn
								variant="flat"
								color="primary"
								:loading="passwordBusy"
								:disabled="newPassword.length < 4"
								@click="savePassword"
								data-cy="btn-save-password"
							>
								{{ $t("common.save") }}
							</v-btn>
						</v-card-actions>
					</v-card>
				</v-dialog>
			</div>
			<div class="submit">
				<v-btn
					size="large"
					block
					color="#2196f3"
					v-if="!store.state.room.hasOwner"
					:disabled="!store.state.user"
					role="submit"
					@click="claimOwnership"
					data-cy="claim"
				>
					{{ $t("room-settings.claim") }}
				</v-btn>
				<v-btn
					size="x-large"
					block
					@click="submitRoomSettings"
					role="submit"
					:loading="isLoadingRoomSettings"
					:disabled="dirtySettings.length === 0"
					data-cy="save"
				>
					{{ $t("common.save") }}
				</v-btn>
			</div>
		</v-form>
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
import { type Ref, computed, onMounted, reactive, ref, toRefs } from "vue";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { OttApiResponseGetRoom } from "ott-common/models/rest-api";
import { useGrants } from "./composables/grants";
import { useRoute } from "vue-router";
import { watch } from "vue";
import { watchDebounced } from "@vueuse/core";
import AutoSkipSegmentSettings from "./AutoSkipSegmentSettings.vue";
import { serverErrorMessage } from "@/util/server-error";
import { useConnection } from "@/plugins/connection";

const store = useStore();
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
		granted("configure-room.other"),
);
const route = useRoute();

const isLoadingRoomSettings = ref(false);
const visibilityMenuOpen = ref(false);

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
watchDebounced(
	inputRoomSettings,
	async () => {
		if (dirtySettings.value.length === 0) {
			return;
		}
		await submitRoomSettings();
	},
	{ debounce: 1000 },
);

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

async function loadRoomSettings() {
	// we have to make an API request because visibility is not sent in sync messages.
	isLoadingRoomSettings.value = true;
	try {
		const res = await API.get<OttApiResponseGetRoom>(
			`/room/${route.params.roomId ?? store.state.room.name}`,
		);
		Object.assign(inputRoomSettings, intoSettings(res.data));
		setTimeout(() => {
			dirtySettings.value = [];
		}, 0);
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
	isLoadingRoomSettings.value = true;
	try {
		await API.patch(
			`/room/${route.params.roomId ?? store.state.room.name}`,
			getRoomSettingsSubmit(),
		);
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
const isOwner = computed(() => store.getters["users/self"]?.role === Role.Owner);
const hasPassword = computed(() => store.state.room.hasPassword === true);

function openPasswordDialog() {
	newPassword.value = "";
	showPassword.value = false;
	passwordDialogVisible.value = true;
}

async function savePassword() {
	passwordBusy.value = true;
	try {
		await API.patch(`/room/${route.params.roomId ?? store.state.room.name}/password`, {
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
		await API.patch(`/room/${route.params.roomId ?? store.state.room.name}/password`, {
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
		await API.patch(`/room/${route.params.roomId ?? store.state.room.name}`, {
			claim: true,
		});
		// The room now belongs to this account, but the open socket still carries the
		// guest identity it joined with. Re-authenticate so the new role takes effect
		// right away instead of after a reload.
		connection.reauthenticate();
		toast.add({
			style: ToastStyle.Success,
			content: t("room-settings.now-own-the-room", {
				room: route.params.roomId ?? store.state.room.name,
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
	/* The action bar sticks to the bottom of the screen and floats over the form, so the
	   last rows need room to scroll clear of it. */
	padding-bottom: 88px;

	.submit {
		position: -webkit-sticky;
		position: sticky;
		bottom: 20px;
		/* Without a background the form shows through the bar and the last row looks
		   cut in half. */
		background: var(--card);

		.v-btn {
			margin: 10px 0;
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
