<template>
	<v-card class="user-list">
		<v-card-title>
			{{ $t("room.users.title") }}
			<v-btn
				variant="text"
				size="small"
				:prepend-icon="mdiPencilOutline"
				@click="openEditName"
				:aria-expanded="showEditName"
			>
				{{ $t("room.users.rename") }}
				<v-tooltip activator="parent" location="top">{{
					$t("room.users.rename-hint")
				}}</v-tooltip>
			</v-btn>
		</v-card-title>
		<v-list-item v-if="showEditName">
			<v-text-field
				v-model="inputUsername"
				@change="onEditNameChange"
				:placeholder="$t('room.users.set')"
				:label="$t('room.users.rename-hint')"
				:loading="setUsernameLoading"
				:error-messages="setUsernameFailureText"
				:counter="USERNAME_LENGTH_MAX"
			/>
		</v-list-item>
		<div class="user-list-body">
			<div
				v-for="user in users"
				:key="user.id"
				:class="getUserCssClasses(user)"
				:data-user-kind="user.isLoggedIn ? 'registered' : 'guest'"
			>
				<template v-if="user.isLoggedIn">
					<v-menu
						location="top"
						:offset="6"
						:open-on-hover="true"
						:open-on-focus="true"
						:open-delay="220"
						:close-delay="80"
						:close-on-content-click="false"
						content-class="member-menu"
					>
						<template #activator="{ props: menuProps }">
							<button
								type="button"
								class="member-avatar-trigger"
								v-bind="menuProps"
								:aria-label="
									$t('room.users.profile', {
										name: isSelf(user) ? $t('room.users.you') : user.name,
									})
								"
							>
								<UserAvatar :name="user.name" :src="user.avatarUrl" />
							</button>
						</template>
						<UserProfileCard
							:user="user"
							:is-self="isSelf(user)"
							:now="now"
							:debug-mode="debugMode"
							@view-profile="goToProfile(user)"
							@report="openReport(user.name)"
						/>
					</v-menu>
					<div class="user-main">
						<div class="user-heading">
							<span class="name">{{ user.name }}</span>
							<span v-if="isSelf(user)" class="you-badge">{{
								$t("room.users.you")
							}}</span>
						</div>
						<div class="user-meta">
							<span
								class="role-label"
								:class="{ privileged: isPrivilegedRole(user.role) }"
								:aria-label="
									userLabel(
										'room.users.role-aria',
										user,
										$t(`roles.${user.role}`),
									)
								"
							>
								<v-icon
									v-if="getRoleIcon(user.role)"
									size="x-small"
									class="role"
									:icon="getRoleIcon(user.role)"
								/>
								{{ $t(`roles.${user.role}`) }}
							</span>
							<span
								v-if="getPlayerStatusIcon(user.status)"
								class="status-label"
								:aria-label="
									userLabel(
										'room.users.player-status-aria',
										user,
										$t(`room.users.player-status.${user.status}`),
									)
								"
							>
								<v-icon
									size="x-small"
									class="player-status"
									:icon="getPlayerStatusIcon(user.status)"
								/>
								{{ $t(`room.users.player-status.${user.status}`) }}
							</span>
							<span v-if="isUserMuted(user)" class="muted-label">
								{{ $t("room.users.muted") }}
							</span>
						</div>
					</div>
				</template>
				<template v-else>
					<div class="guest-avatar" aria-hidden="true">
						<v-icon size="small" :icon="mdiAccountOutline" />
					</div>
					<div class="user-main">
						<div class="user-heading">
							<span class="name">{{ user.name }}</span>
						</div>
					</div>
					<div class="guest-meta">
						<span v-if="getRoleIcon(user.role)">
							<v-icon
								size="x-small"
								class="role"
								:aria-label="
									userLabel(
										'room.users.role-aria',
										user,
										$t(`roles.${user.role}`),
									)
								"
								:icon="getRoleIcon(user.role)"
							/>
							<v-tooltip activator="parent" location="top">
								<span>{{ $t(`roles.${user.role}`) }}</span>
							</v-tooltip>
						</span>
						<span v-if="getPlayerStatusIcon(user.status)">
							<v-icon
								size="x-small"
								class="player-status"
								:aria-label="
									userLabel(
										'room.users.player-status-aria',
										user,
										$t(`room.users.player-status.${user.status}`),
									)
								"
								:icon="getPlayerStatusIcon(user.status)"
							/>
							<v-tooltip activator="parent" location="top">
								<span>{{ $t(`room.users.player-status.${user.status}`) }}</span>
							</v-tooltip>
						</span>
						<span v-if="isUserMuted(user)" class="muted-label">
							{{ $t("room.users.muted") }}
						</span>
					</div>
				</template>

				<div v-if="!isSelf(user) && hasUserActions(user)" class="user-actions-wrap">
					<v-menu
						:model-value="menuUserId === user.id"
						@update:model-value="open => updateUserMenu(user.id, open)"
						location="bottom end"
						:offset="6"
						:max-width="320"
						:max-height="360"
						scroll-strategy="reposition"
					>
						<template #activator="{ props: menuProps }">
							<v-btn
								class="user-actions"
								variant="text"
								size="small"
								:aria-label="$t('common.more')"
								v-bind="menuProps"
							>
								<v-icon size="small" :icon="mdiWrench" />
								<v-icon
									size="small"
									style="margin-left: 4px"
									:icon="mdiChevronDown"
								/>
							</v-btn>
						</template>
						<v-list>
							<div class="user-promotion">
								<div v-for="role in 4" :key="user.role + role">
									<v-list-item
										@click="promoteUser(user.id, role)"
										v-if="canUserBePromotedTo(user, role)"
									>
										{{
											$t(
												user.role > role
													? "room.users.demote-to"
													: "room.users.promote-to",
												{ role: $t(`roles.${role}`) },
											)
										}}
									</v-list-item>
								</div>
							</div>
							<template v-if="canSelfMuteUser(user)">
								<v-list-item
									v-if="isUserMuted(user)"
									@click="unmuteUser(user.id)"
									data-cy="user-unmute"
								>
									<v-list-item-title>
										{{ $t("room.users.unmute") }}
									</v-list-item-title>
								</v-list-item>
								<template v-else>
									<v-list-item
										v-for="duration in MUTE_DURATIONS"
										:key="duration.seconds"
										@click="muteUser(user.id, duration.seconds)"
										:data-cy="`user-mute-${duration.seconds}`"
									>
										<v-list-item-title>
											{{ $t(duration.labelKey) }}
										</v-list-item-title>
									</v-list-item>
								</template>
							</template>
							<v-list-item
								v-if="canTransferOwnership(user)"
								@click="requestOwnershipTransfer(user)"
								data-cy="user-transfer-ownership"
							>
								<v-list-item-title>
									{{ $t("room.users.transfer-ownership") }}
								</v-list-item-title>
							</v-list-item>
							<v-list-item @click="kickUser(user.id)" v-if="canSelfKickUser(user)">
								<v-list-item-title>
									{{ $t("room.users.kick") }}
								</v-list-item-title>
							</v-list-item>
						</v-list>
					</v-menu>
				</div>
			</div>
			<div class="nobody-here" v-if="users.length === 1">
				{{ $t("room.users.empty") }}
			</div>
		</div>
		<ReportDialog
			v-model="reportOpen"
			target-type="user"
			:target-id="reportTarget"
			:target-label="reportTarget"
		/>
	</v-card>
</template>

<script lang="ts" setup>
import {
	mdiWrench,
	mdiChevronDown,
	mdiStar,
	mdiChevronUp,
	mdiThumbUp,
	mdiProgressDownload,
	mdiCheckBold,
	mdiExclamation,
	mdiPencilOutline,
	mdiAccountOutline,
} from "@mdi/js";
import { ref, inject, watch, onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import ReportDialog from "@/components/ReportDialog.vue";
import UserAvatar from "@/components/UserAvatar.vue";
import UserProfileCard from "@/components/UserProfileCard.vue";
import { type ClientId, PlayerStatus, type RoomUserInfo } from "ott-common/models/types";
import { USERNAME_LENGTH_MAX } from "ott-common/constants";
import { Role } from "ott-common/models/types";
import { ROLE_NAMES } from "ott-common/permissions";
import { useUsersStore, useAppStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { canKickUser, canMuteUser } from "ott-common/userutils";
import { useGrants } from "./composables/grants";
import { serverErrorMessage } from "@/util/server-error";

const props = defineProps<{
	users: RoomUserInfo[];
}>();

const emit = defineEmits<{
	"transfer-ownership": [user: RoomUserInfo];
}>();

const MUTE_DURATIONS = [
	{ seconds: 300 as const, labelKey: "room.users.mute-5m" },
	{ seconds: 900 as const, labelKey: "room.users.mute-15m" },
	{ seconds: 3600 as const, labelKey: "room.users.mute-1h" },
];

const { t } = useI18n();
const router = useRouter();
const usersStore = useUsersStore();
const appStore = useAppStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const debugMode = inject("debugMode", false);
const menuUserId = ref<ClientId | null>(null);
const reportOpen = ref(false);
const reportTarget = ref("");

function openReport(username: string) {
	menuUserId.value = null;
	reportTarget.value = username;
	reportOpen.value = true;
}
watch(
	() => props.users.map(user => user.id),
	ids => {
		if (menuUserId.value && !ids.includes(menuUserId.value)) {
			menuUserId.value = null;
		}
	},
);
watch(
	() => appStore.fullscreen,
	() => {
		menuUserId.value = null;
	},
);

function updateUserMenu(id: ClientId, open: boolean) {
	if (open) {
		menuUserId.value = id;
	} else if (menuUserId.value === id) {
		menuUserId.value = null;
	}
}

const now = ref(Date.now());
let nowTimer: ReturnType<typeof setInterval> | null = null;
onMounted(() => {
	nowTimer = setInterval(() => {
		now.value = Date.now();
	}, 30_000);
});
onUnmounted(() => {
	if (nowTimer !== null) {
		clearInterval(nowTimer);
	}
});

const inputUsername = ref("");
const showEditName = ref(false);
const setUsernameLoading = ref(false);
const setUsernameFailureText = ref("");

function openEditName() {
	if (!inputUsername.value) {
		inputUsername.value = appStore.user ? appStore.user.username : (appStore.username ?? "");
	}
	showEditName.value = !showEditName.value;
}

async function onEditNameChange() {
	setUsernameLoading.value = true;
	try {
		await API.post("/user", { username: inputUsername.value });
		showEditName.value = false;
		setUsernameFailureText.value = "";
		roomapi.notify("usernameChanged");
	} catch (err) {
		console.error("Failed to change the username", err);
		setUsernameFailureText.value = serverErrorMessage(err.response?.data?.error);
	}
	setUsernameLoading.value = false;
}

function isSelf(user: RoomUserInfo): boolean {
	return user.id === usersStore.you.id;
}

function goToProfile(user: RoomUserInfo) {
	void router.push(`/u/${encodeURIComponent(user.name)}`);
}

function isPrivilegedRole(role: Role): boolean {
	return role !== Role.RegisteredUser && role !== Role.UnregisteredUser;
}

/** Screen readers need a full localized sentence, not an English template mix. */
function userLabel(key: string, user: RoomUserInfo, detail: string): string {
	const name = isSelf(user) ? t("room.users.you") : user.name;
	return t(key, { name, detail }) as string;
}

/** Gets the appropriate permission name for the role and promotion/demotion. */
function roleToPermission(role: Role, demote = false) {
	const r = {
		[Role.Administrator]: "admin",
		[Role.Moderator]: "moderator",
		[Role.TrustedUser]: "trusted-user",
	}[role];
	return `manage-users.${demote ? "de" : "pro"}mote-${r}`;
}

function getUserCssClasses(user: RoomUserInfo) {
	const cls = ["user", `role-${ROLE_NAMES[user.role]}`];
	if (user.isLoggedIn) {
		cls.push("registered");
	}
	return cls.join(" ");
}

function canUserBePromotedTo(user: RoomUserInfo, role: Role): boolean {
	if (user.role === role) {
		return false;
	}
	if (user.role === Role.UnregisteredUser || role === Role.UnregisteredUser) {
		return false;
	}
	if (role > Role.RegisteredUser) {
		// check for promote
		return granted(roleToPermission(role));
	}
	if (user.role >= Role.RegisteredUser) {
		// check for demote
		return granted(roleToPermission(user.role, true));
	}

	return false;
}

function canSelfKickUser(user: RoomUserInfo): boolean {
	const you = usersStore.users.get(usersStore.you.id);
	if (!you) {
		return false;
	}
	return granted("manage-users.kick") && canKickUser(you.role, user.role);
}

function isUserMuted(user: RoomUserInfo): boolean {
	return user.mutedUntil !== undefined && user.mutedUntil !== null && user.mutedUntil > now.value;
}

function canSelfMuteUser(user: RoomUserInfo): boolean {
	const you = usersStore.users.get(usersStore.you.id);
	if (!you) {
		return false;
	}
	return granted("manage-users.mute") && canMuteUser(you.role, user.role);
}

function canTransferOwnership(user: RoomUserInfo): boolean {
	const you = usersStore.users.get(usersStore.you.id);
	return you?.role === Role.Owner && user.isLoggedIn && !isSelf(user);
}

function hasUserActions(user: RoomUserInfo): boolean {
	if (canSelfKickUser(user) || canSelfMuteUser(user) || canTransferOwnership(user)) {
		return true;
	}
	for (let role = 1; role <= 4; role++) {
		if (canUserBePromotedTo(user, role)) {
			return true;
		}
	}
	return false;
}

function getRoleIcon(role: Role) {
	return {
		[Role.Owner]: mdiStar,
		[Role.Administrator]: mdiStar,
		[Role.Moderator]: mdiChevronUp,
		[Role.TrustedUser]: mdiThumbUp,
	}[role];
}

function getPlayerStatusIcon(status: PlayerStatus) {
	return {
		[PlayerStatus.buffering]: mdiProgressDownload,
		[PlayerStatus.ready]: mdiCheckBold,
		[PlayerStatus.error]: mdiExclamation,
	}[status];
}

function promoteUser(clientId: ClientId, role: Role) {
	roomapi.promoteUser(clientId, role);
}

function kickUser(clientId: ClientId) {
	roomapi.kickUser(clientId);
}

function muteUser(clientId: ClientId, durationSeconds: 300 | 900 | 3600) {
	roomapi.muteUser(clientId, "mute", durationSeconds);
}

function unmuteUser(clientId: ClientId) {
	roomapi.muteUser(clientId, "unmute");
}

function requestOwnershipTransfer(user: RoomUserInfo) {
	menuUserId.value = null;
	emit("transfer-ownership", user);
}
</script>

<style lang="scss" scoped>
.user-list-body {
	display: flex;
	flex-direction: column;
	gap: 0.45rem;
	padding: 0 0.75rem 0.75rem;
}

.user {
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 0.65rem;
	min-width: 0;
	padding: 0.3rem 0.2rem;

	.name {
		min-width: 0;
		overflow-wrap: anywhere;
		font-size: 0.9rem;
		font-weight: 600;
		line-height: 1.3;
	}

	.user-main {
		display: flex;
		min-width: 0;
		flex: 1;
		flex-direction: column;
		gap: 0.2rem;
	}

	.user-heading {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.35rem;
		min-width: 0;
	}

	.user-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.2rem 0.65rem;
		color: var(--muted-foreground);
		font-size: 0.72rem;
		line-height: 1.35;
	}

	.role-label,
	.status-label {
		display: inline-flex;
		align-items: center;
		gap: 0.22rem;
	}

	.role-label.privileged {
		color: var(--primary);
	}

	.role,
	.player-status {
		flex: 0 0 auto;
	}

	.muted-label {
		color: var(--warning, #f59e0b);
		font-weight: 600;
	}

	&.registered {
		border: 1px solid var(--line);
		border-radius: var(--r-md);
		background: var(--surface-2, var(--card));
		padding: 0.55rem 0.55rem 0.55rem 0.65rem;
		transition:
			border-color 180ms var(--ease-cinema),
			background-color 180ms var(--ease-cinema);

		&:hover {
			border-color: var(--line-strong);
			background: color-mix(in srgb, var(--surface-2, var(--card)) 88%, var(--primary) 12%);
		}
	}

	&.guest {
		gap: 0.55rem;
		padding: 0.35rem 0.3rem;

		.name {
			font-weight: 500;
			opacity: 0.86;
		}
	}
}

.you-badge {
	border: 1px solid color-mix(in srgb, var(--primary) 65%, transparent);
	border-radius: 999px;
	padding: 0.02rem 0.4rem;
	color: var(--primary);
	font-size: 0.65rem;
	line-height: 1.45;
}

.member-avatar-trigger {
	display: inline-flex;
	flex: 0 0 auto;
	border: 0;
	border-radius: 999px;
	background: transparent;
	padding: 0;
	cursor: pointer;
}

.member-avatar-trigger:focus-visible {
	outline: 2px solid var(--primary);
	outline-offset: 2px;
}

.guest-avatar {
	display: inline-flex;
	width: 2.25rem;
	height: 2.25rem;
	flex: 0 0 auto;
	align-items: center;
	justify-content: center;
	border: 1px dashed var(--line-strong);
	border-radius: 999px;
	background: color-mix(in srgb, var(--surface-2, var(--card)) 70%, transparent);
	color: var(--muted-foreground);
}

.guest-meta {
	display: inline-flex;
	align-items: center;
	gap: 0.35rem;
	flex: 0 0 auto;
	color: var(--muted-foreground);

	> span {
		display: inline-flex;
	}
}

.user-actions-wrap {
	flex: 0 0 auto;
}

.user-actions {
	min-width: 0;
	height: 28px;
	padding: 0 4px;
}

.nobody-here {
	padding: 0.45rem 0.25rem;
	font-style: italic;
	opacity: 0.6;
	font-size: 0.85rem;
}

.user-promotion {
	display: flex;
	flex-direction: column-reverse;
}
</style>
