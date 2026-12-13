<template>
	<div ref="rootEl" class="room-settings" :class="{ 'is-dialog': dialogMode }">
		<v-alert
			v-if="!canEditAnySetting"
			type="info"
			variant="tonal"
			density="compact"
			class="readonly-banner"
			data-cy="room-settings-readonly-hint"
		>
			{{ $t("room-settings.read-only-hint") }}
		</v-alert>

		<div class="settings-shell">
			<nav class="settings-nav" role="tablist" :aria-label="$t('room-settings.dialog-title')">
				<button
					v-for="section in navSections"
					:key="section.id"
					type="button"
					role="tab"
					class="settings-nav-item"
					:class="{ 'is-active': activeSection === section.id }"
					:aria-selected="activeSection === section.id"
					:aria-controls="`settings-panel-${section.id}`"
					:data-cy="`settings-tab-${section.id}`"
					@click="selectSection(section.id)"
				>
					<v-icon :icon="section.icon" size="17" aria-hidden="true" />
					<span>{{ section.label }}</span>
					<span
						v-if="section.dirty"
						class="settings-nav-dot"
						:aria-label="$t('room-settings.unsaved-badge')"
					></span>
				</button>
			</nav>

			<v-form class="settings-main" @submit.prevent="submitRoomSettings">
				<section
					v-show="activeSection === 'general'"
					id="settings-panel-general"
					class="settings-group"
					role="tabpanel"
					data-section="general"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("room-settings.groups.general") }}
						</h3>
						<p class="settings-group-sub">
							{{ $t("room-settings.groups.general-desc") }}
						</p>
					</header>

					<div class="settings-card">
						<div class="settings-fields-grid">
							<v-text-field
								:label="$t('room-settings.title')"
								v-model="settings.title.value"
								:loading="isLoadingRoomSettings"
								:disabled="!granted('configure-room.set-title')"
								variant="outlined"
								density="compact"
								hide-details="auto"
								data-cy="input-title"
							/>
							<v-text-field
								:label="$t('room-settings.description')"
								v-model="settings.description.value"
								:loading="isLoadingRoomSettings"
								:disabled="!granted('configure-room.set-description')"
								variant="outlined"
								density="compact"
								hide-details="auto"
								data-cy="input-description"
							/>
						</div>

						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.visibility") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("create-room-form.visibility-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									:aria-label="$t('room-settings.visibility')"
									:items="[
										{
											title: $t('room-settings.public'),
											value: Visibility.Public,
										},
										{
											title: $t('room-settings.unlisted'),
											value: Visibility.Unlisted,
										},
									]"
									v-model="settings.visibility.value"
									:menu="visibilityMenuOpen"
									@update:menu="visibilityMenuOpen = $event"
									:loading="isLoadingRoomSettings"
									:disabled="!granted('configure-room.set-visibility')"
									variant="outlined"
									density="compact"
									hide-details="auto"
									data-cy="select-visibility"
								>
									<template #item="{ props }">
										<v-list-item v-bind="props" />
									</template>
								</v-select>
							</div>
						</div>
					</div>
				</section>

				<section
					v-show="activeSection === 'playback'"
					id="settings-panel-playback"
					class="settings-group"
					role="tabpanel"
					data-section="playback"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("room-settings.groups.playback") }}
						</h3>
						<p class="settings-group-sub">
							{{ $t("room-settings.groups.playback-desc") }}
						</p>
					</header>

					<div class="settings-card">
						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.queue-mode") }}
								</div>
								<div class="setting-row-hint">
									{{ activeQueueModeHint }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									:aria-label="$t('room-settings.queue-mode')"
									:items="queueModeItems"
									v-model="settings.queueMode.value"
									:loading="isLoadingRoomSettings"
									:disabled="!granted('configure-room.set-queue-mode')"
									variant="outlined"
									density="compact"
									hide-details="auto"
									data-cy="select-queueMode"
								>
									<template #item="{ props, item }">
										<v-list-item v-bind="props">
											<span class="text-grey text-caption">{{
												item.raw.description
											}}</span>
										</v-list-item>
									</template>
								</v-select>
							</div>
						</div>

						<div class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.enable-vote-skip") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("room-settings.enable-vote-skip-hint") }}
								</div>
							</div>
							<div class="setting-row-control setting-row-control-switch">
								<v-switch
									v-model="settings.enableVoteSkip.value"
									:aria-label="$t('room-settings.enable-vote-skip')"
									:disabled="!granted('configure-room.other')"
									color="primary"
									inset
									density="compact"
									hide-details
									data-cy="input-vote-skip"
								/>
							</div>
						</div>

						<div v-if="!isEdgePreview" class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.restore-queue") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("room-settings.restore-queue-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									:aria-label="$t('room-settings.restore-queue')"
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
									:loading="isLoadingRoomSettings"
									:disabled="!granted('configure-room.other')"
									variant="outlined"
									density="compact"
									hide-details="auto"
									data-cy="select-restore-queue"
								>
									<template #item="{ props }">
										<v-list-item v-bind="props" />
									</template>
								</v-select>
							</div>
						</div>

						<div v-if="!isEdgePreview" class="setting-row">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.buffer-gate") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("room-settings.buffer-gate-hint") }}
								</div>
							</div>
							<div class="setting-row-control">
								<v-select
									v-model="settings.bufferGateMode.value"
									:aria-label="$t('room-settings.buffer-gate')"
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
									:loading="isLoadingRoomSettings"
									:disabled="!granted('configure-room.other')"
									variant="outlined"
									density="compact"
									hide-details="auto"
									data-cy="select-buffer-gate"
								/>
							</div>
						</div>

						<div v-if="!isEdgePreview" class="setting-row setting-row-stacked">
							<div class="setting-row-copy">
								<div class="setting-row-title">
									{{ $t("room-settings.auto-skip-title") }}
								</div>
								<div class="setting-row-hint">
									{{ $t("room-settings.auto-skip-text") }}
								</div>
							</div>
							<AutoSkipSegmentSettings
								:loading="isLoadingRoomSettings"
								:disabled="!granted('configure-room.other')"
								v-model="settings.autoSkipSegmentCategories.value"
							/>
						</div>
					</div>
				</section>

				<section
					v-show="activeSection === 'access'"
					id="settings-panel-access"
					class="settings-group"
					role="tabpanel"
					data-section="access"
				>
					<header class="settings-group-head">
						<h3 class="settings-group-title">
							{{ $t("room-settings.groups.access") }}
						</h3>
						<p class="settings-group-sub">
							{{ $t("room-settings.groups.access-desc") }}
						</p>
					</header>

					<div v-if="isOwner" class="settings-card room-password-settings">
						<div class="password-row">
							<div class="password-copy">
								<div class="password-title-row">
									<v-icon
										:icon="hasPassword ? mdiLockOutline : mdiLockOpenOutline"
										color="primary"
										size="small"
									/>
									<span class="password-title">{{
										$t("room-password.title")
									}}</span>
									<v-chip
										size="x-small"
										:color="hasPassword ? 'primary' : undefined"
										:variant="hasPassword ? 'tonal' : 'outlined'"
									>
										{{
											hasPassword
												? $t("room-password.set")
												: $t("room-password.not-set")
										}}
									</v-chip>
								</div>
								<div class="password-hint">{{ $t("room-password.hint") }}</div>
							</div>
							<div class="password-actions">
								<v-btn
									size="small"
									:variant="hasPassword ? 'outlined' : 'tonal'"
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
						</div>
						<v-dialog v-model="passwordDialogVisible" max-width="420">
							<v-card>
								<v-form @submit.prevent="savePassword">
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
										<PasswordField
											ref="roomPasswordField"
											v-model="newPassword"
											:label="$t('room-password.field-label')"
											:hint="$t('room-password.field-hint')"
											persistent-hint
											autocomplete="new-password"
											autofocus
											data-cy="input-room-password"
											toggle-data-cy="btn-toggle-password"
										/>
									</v-card-text>
									<v-card-actions>
										<v-spacer />
										<v-btn
											type="button"
											variant="text"
											@click="passwordDialogVisible = false"
										>
											{{ $t("common.cancel") }}
										</v-btn>
										<v-btn
											type="submit"
											variant="flat"
											color="primary"
											:loading="passwordBusy"
											:disabled="newPassword.length < 4"
											data-cy="btn-save-password"
										>
											{{ $t("common.save") }}
										</v-btn>
									</v-card-actions>
								</v-form>
							</v-card>
						</v-dialog>
					</div>

					<div class="settings-card permissions-card">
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
						<div v-else-if="!store.state.room.hasOwner" class="settings-notice">
							{{ $t("room-settings.room-needs-owner") }}
							<span v-if="!store.state.user">
								{{ $t("room-settings.login-to-claim") }}
							</span>
						</div>
						<div v-else class="settings-notice">
							{{ $t("room-settings.arent-able-to-modify-permissions") }}
						</div>
					</div>
				</section>

				<div class="submit" :class="{ 'is-dirty': dirtySettings.length > 0 }">
					<div class="submit-meta">
						<v-btn
							size="small"
							variant="tonal"
							color="primary"
							v-if="!store.state.room.hasOwner"
							:disabled="!store.state.user"
							type="button"
							@click="claimOwnership"
							data-cy="claim"
						>
							{{ $t("room-settings.claim") }}
						</v-btn>
						<span v-else class="submit-status">
							{{
								dirtySettings.length > 0
									? $t("room-settings.unsaved-count", {
											count: dirtySettings.length,
										})
									: $t("room-settings.all-saved")
							}}
						</span>
					</div>
					<div class="submit-actions">
						<v-btn
							v-if="dirtySettings.length > 0"
							size="small"
							variant="text"
							type="button"
							:disabled="isLoadingRoomSettings"
							@click="discardChanges"
						>
							{{ $t("common.discard") }}
						</v-btn>
						<v-btn
							size="small"
							variant="flat"
							color="primary"
							type="submit"
							@click.prevent="submitRoomSettings"
							:loading="isLoadingRoomSettings"
							:disabled="dirtySettings.length === 0"
							data-cy="save"
						>
							{{ $t("common.save") }}
						</v-btn>
					</div>
				</div>
			</v-form>
		</div>
	</div>
</template>

<script lang="ts" setup>
import omit from "lodash/omit";
import {
	mdiInformationOutline,
	mdiKeyOutline,
	mdiLockOpenOutline,
	mdiLockOutline,
	mdiPlayCircleOutline,
	mdiShieldAccountOutline,
	mdiTrashCanOutline,
} from "@mdi/js";
import PasswordField from "@/components/PasswordField.vue";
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
import { type Ref, computed, nextTick, onMounted, reactive, ref, toRefs, watch } from "vue";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import type { OttApiResponseGetRoom } from "ott-common/models/rest-api";
import { useGrants } from "./composables/grants";
import { useRoute } from "vue-router";
import AutoSkipSegmentSettings from "./AutoSkipSegmentSettings.vue";
import { serverErrorMessage } from "@/util/server-error";
import { useConnection } from "@/plugins/connection";

withDefaults(
	defineProps<{
		dialogMode?: boolean;
	}>(),
	{
		dialogMode: false,
	},
);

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

type SettingsSection = "general" | "playback" | "access";
const activeSection = ref<SettingsSection>("general");
const rootEl = ref<HTMLElement | null>(null);

/** The dialog body scrolls, not the window, so the new tab has to start at its own top. */
function nearestScroller(el: HTMLElement | null): HTMLElement | null {
	let node = el?.parentElement ?? null;
	while (node) {
		const overflowY = getComputedStyle(node).overflowY;
		if ((overflowY === "auto" || overflowY === "scroll") && node.scrollTop > 0) {
			return node;
		}
		node = node.parentElement;
	}
	return null;
}

async function selectSection(id: SettingsSection) {
	if (activeSection.value === id) {
		return;
	}
	activeSection.value = id;
	await nextTick();
	nearestScroller(rootEl.value)?.scrollTo({ top: 0 });
}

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
let lastLoadedSnapshot: OttApiResponseGetRoom | null = null;

for (const key of Object.keys(inputRoomSettings) as (keyof RoomSettings)[]) {
	watch(settings[key], () => {
		if (!dirtySettings.value.includes(key)) {
			dirtySettings.value.push(key);
		}
	});
}

const GENERAL_KEYS: (keyof RoomSettings)[] = ["title", "description", "visibility"];
const PLAYBACK_KEYS: (keyof RoomSettings)[] = [
	"queueMode",
	"autoSkipSegmentCategories",
	"restoreQueueBehavior",
	"enableVoteSkip",
	"bufferGateMode",
];
const ACCESS_KEYS: (keyof RoomSettings)[] = ["grants"];

const navSections = computed(() => [
	{
		id: "general" as SettingsSection,
		icon: mdiInformationOutline,
		label: t("room-settings.groups.general"),
		dirty: dirtySettings.value.some(key => GENERAL_KEYS.includes(key)),
	},
	{
		id: "playback" as SettingsSection,
		icon: mdiPlayCircleOutline,
		label: t("room-settings.groups.playback"),
		dirty: dirtySettings.value.some(key => PLAYBACK_KEYS.includes(key)),
	},
	{
		id: "access" as SettingsSection,
		icon: mdiShieldAccountOutline,
		label: t("room-settings.groups.access"),
		dirty: dirtySettings.value.some(key => ACCESS_KEYS.includes(key)),
	},
]);

const queueModeItems = computed(() => [
	{
		title: t("room-settings.manual"),
		value: QueueMode.Manual,
		description: t("room-settings.manual-hint"),
	},
	{
		title: t("room-settings.vote"),
		value: QueueMode.Vote,
		description: t("room-settings.vote-hint"),
	},
	{
		title: t("room-settings.loop"),
		value: QueueMode.Loop,
		description: t("room-settings.loop-hint"),
	},
	...(!isEdgePreview
		? [
				{
					title: t("room-settings.dj"),
					value: QueueMode.Dj,
					description: t("room-settings.dj-hint"),
				},
			]
		: []),
]);

const activeQueueModeHint = computed(
	() =>
		queueModeItems.value.find(item => item.value === settings.queueMode.value)?.description ??
		"",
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
	isLoadingRoomSettings.value = true;
	try {
		const res = await API.get<OttApiResponseGetRoom>(
			`/room/${route.params.roomId ?? store.state.room.name}`,
		);
		lastLoadedSnapshot = res.data;
		Object.assign(inputRoomSettings, intoSettings(res.data));
		await nextTick();
		dirtySettings.value = [];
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

async function discardChanges() {
	if (!lastLoadedSnapshot) {
		await loadRoomSettings();
		return;
	}
	Object.assign(inputRoomSettings, intoSettings(lastLoadedSnapshot));
	await nextTick();
	dirtySettings.value = [];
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
	if (!dirtySettings.value.includes("grants")) {
		blocked.push("grants");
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
		const payload = getRoomSettingsSubmit();
		await API.patch(`/room/${route.params.roomId ?? store.state.room.name}`, payload);
		if (lastLoadedSnapshot) {
			lastLoadedSnapshot = {
				...lastLoadedSnapshot,
				...omit(payload, ["grants"]),
			};
		}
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
const roomPasswordField = ref<InstanceType<typeof PasswordField> | null>(null);
const isOwner = computed(() => store.getters["users/self"]?.role === Role.Owner);
const hasPassword = computed(() => store.state.room.hasPassword === true);

function openPasswordDialog() {
	newPassword.value = "";
	roomPasswordField.value?.resetVisibility();
	passwordDialogVisible.value = true;
}

async function savePassword() {
	if (newPassword.value.length < 4 || passwordBusy.value) {
		return;
	}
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

<style lang="scss" scoped>
.room-settings {
	padding: 16px;
}

.room-settings.is-dialog {
	display: flex;
	flex-direction: column;
	min-height: 100%;
	padding: 0;
}

.readonly-banner {
	margin: 12px 16px 0;
}

.settings-shell {
	display: grid;
	grid-template-columns: 184px minmax(0, 1fr);
	flex: 1;
	min-height: 460px;
}

.settings-nav {
	position: sticky;
	top: 0;
	align-self: start;
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 16px 12px;
	border-right: 1px solid var(--line);
}

.settings-nav-item {
	display: flex;
	align-items: center;
	gap: 9px;
	width: 100%;
	padding: 8px 10px;
	border: 1px solid transparent;
	border-radius: 8px;
	background: transparent;
	color: var(--muted-foreground);
	font-size: 0.84rem;
	font-weight: 500;
	text-align: left;
	cursor: pointer;
	transition:
		background 0.14s ease,
		color 0.14s ease,
		border-color 0.14s ease;
}

.settings-nav-item:hover {
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
	color: var(--foreground);
}

.settings-nav-item.is-active {
	border-color: color-mix(in srgb, var(--primary) 34%, transparent);
	background: color-mix(in srgb, var(--primary) 12%, transparent);
	color: var(--primary);
	font-weight: 600;
}

.settings-nav-dot {
	width: 6px;
	height: 6px;
	margin-left: auto;
	border-radius: 50%;
	background: var(--primary);
}

.settings-main {
	display: flex;
	flex-direction: column;
	min-width: 0;
	padding: 18px 20px 16px;
}

.settings-group {
	margin-bottom: 18px;
}

.settings-group-head {
	margin-bottom: 10px;
}

.settings-group-title {
	margin: 0;
	font-size: 0.92rem;
	font-weight: 700;
	color: var(--foreground);
}

.settings-group-sub {
	margin: 2px 0 0;
	font-size: 0.78rem;
	color: var(--muted-foreground);
	line-height: 1.45;
}

.settings-card {
	border: 1px solid var(--line);
	border-radius: 12px;
	background: var(--card);
	overflow: hidden;
}

.settings-fields-grid {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: 12px;
	padding: 14px 16px;
}

.setting-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16px;
	padding: 13px 16px;
	border-top: 1px solid var(--line);
}

.settings-card > .setting-row:first-child {
	border-top: 0;
}

.setting-row-stacked {
	flex-direction: column;
	align-items: stretch;
	gap: 10px;
}

.setting-row-copy {
	min-width: 0;
	flex: 1;
}

.setting-row-title {
	font-size: 0.875rem;
	font-weight: 600;
	line-height: 1.35;
	color: var(--foreground);
}

.setting-row-hint {
	margin-top: 2px;
	font-size: 0.76rem;
	line-height: 1.48;
	color: var(--muted-foreground);
}

.setting-row-control {
	width: 210px;
	flex-shrink: 0;
}

.setting-row-control-switch {
	width: auto;
	display: flex;
	justify-content: flex-end;
}

.room-password-settings {
	margin-bottom: 12px;
	padding: 14px 16px;
}

.password-row {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 14px;
	flex-wrap: wrap;
}

.password-copy {
	min-width: 0;
	flex: 1 1 220px;
}

.password-title-row {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 3px;
}

.password-title {
	font-size: 0.875rem;
	font-weight: 600;
	line-height: 1.35;
}

.password-hint {
	font-size: 0.76rem;
	line-height: 1.45;
	color: var(--muted-foreground);
}

.password-actions {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	flex-shrink: 0;
}

.permissions-card {
	padding: 14px 16px;
}

.settings-notice {
	color: var(--muted-foreground);
	font-size: 0.85rem;
	line-height: 1.6;
}

.submit {
	position: sticky;
	bottom: 12px;
	z-index: 3;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-top: auto;
	padding: 10px 14px;
	border: 1px solid var(--line);
	border-radius: 11px;
	background: var(--card);
	box-shadow: var(--shadow-panel);
	transition: border-color 0.16s ease;
}

.submit.is-dirty {
	border-color: color-mix(in srgb, var(--primary) 48%, var(--line-strong));
}

.submit-meta {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}

.submit-status {
	font-size: 0.8rem;
	color: var(--muted-foreground);
}

.submit.is-dirty .submit-status {
	color: var(--foreground);
	font-weight: 500;
}

.submit-actions {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-shrink: 0;
}

.password-dialog-title {
	display: flex;
	align-items: center;
	gap: 8px;
}

@media (max-width: 720px) {
	.settings-shell {
		grid-template-columns: minmax(0, 1fr);
	}

	.settings-nav {
		position: static;
		flex-direction: row;
		overflow-x: auto;
		padding: 10px 14px;
		border-right: 0;
		border-bottom: 1px solid var(--line);
	}

	.settings-nav-item {
		width: auto;
		white-space: nowrap;
	}

	.settings-main {
		padding: 14px;
	}

	.settings-fields-grid {
		grid-template-columns: minmax(0, 1fr);
	}

	.setting-row {
		flex-direction: column;
		align-items: stretch;
		gap: 10px;
	}

	.setting-row-control {
		width: 100%;
	}

	.setting-row-control-switch {
		justify-content: flex-start;
	}
}
</style>
