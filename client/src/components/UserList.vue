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
					<v-tooltip
						location="top"
						:open-delay="220"
						:close-delay="80"
						content-class="member-tooltip"
					>
						<template #activator="{ props: tooltipProps }">
							<button
								type="button"
								class="member-avatar-trigger"
								v-bind="tooltipProps"
								:aria-label="
									$t('room.users.profile', {
										name: isSelf(user) ? $t('room.users.you') : user.name,
									})
								"
							>
								<UserAvatar :name="user.name" :src="user.avatarUrl" />
							</button>
						</template>
						<div
							class="member-popover"
							:style="{ '--profile-hue': avatarHue(user.name) }"
							data-cy="member-popover"
						>
							<div class="member-popover-banner" aria-hidden="true"></div>
							<div class="member-popover-main">
								<div class="member-popover-head">
									<div class="member-popover-avatar">
										<UserAvatar
											:name="user.name"
											:src="user.avatarUrl"
											size="lg"
										/>
									</div>
									<div class="member-popover-identity">
										<div class="member-popover-name-row">
											<strong>{{ user.name }}</strong>
											<span v-if="isSelf(user)" class="you-badge">{{
												$t("room.users.you")
											}}</span>
										</div>
										<div class="member-popover-tags">
											<span
												class="role-pill"
												:class="{
													privileged: isPrivilegedRole(user.role),
												}"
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
												v-if="user.status !== PlayerStatus.none"
												class="status-pill"
											>
												<v-icon
													size="x-small"
													class="player-status"
													:icon="getPlayerStatusIcon(user.status)"
												/>
												{{ $t(`room.users.player-status.${user.status}`) }}
											</span>
										</div>
									</div>
								</div>
								<p class="member-popover-bio" :class="{ empty: !user.bio }">
									{{ user.bio || $t("room.users.no-bio") }}
								</p>
								<dl class="member-popover-stats">
									<div class="member-stat">
										<dt>
											<v-icon :icon="mdiClockOutline" size="x-small" />
											{{ $t("room.users.in-room") }}
										</dt>
										<dd>{{ formatRoomDuration(user.joinedAt) }}</dd>
									</div>
									<div class="member-stat">
										<dt>
											<v-icon :icon="mdiCalendarOutline" size="x-small" />
											{{ $t("room.users.member-since") }}
										</dt>
										<dd>{{ formatMemberSince(user.memberSince) }}</dd>
									</div>
									<div v-if="debugMode" class="member-stat wide">
										<dt>{{ $t("room.users.member-id") }}</dt>
										<dd class="mono">{{ user.id }}</dd>
									</div>
								</dl>
								<p v-if="isSelf(user)" class="member-popover-note">
									{{ $t("room.users.this-is-you") }}
								</p>
							</div>
						</div>
					</v-tooltip>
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
	mdiClockOutline,
	mdiCalendarOutline,
} from "@mdi/js";
import { ref, inject, watch, onMounted, onUnmounted } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import UserAvatar from "@/components/UserAvatar.vue";
import { type ClientId, PlayerStatus, type RoomUserInfo } from "ott-common/models/types";
import { USERNAME_LENGTH_MAX } from "ott-common/constants";
import { Role } from "ott-common/models/types";
import { ROLE_NAMES } from "ott-common/permissions";
import { useStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { canKickUser } from "ott-common/userutils";
import { useGrants } from "./composables/grants";
import { serverErrorMessage } from "@/util/server-error";
import { avatarHue } from "@/util/avatar";

const props = defineProps<{
	users: RoomUserInfo[];
}>();

const { t, locale } = useI18n();
const store = useStore();
const roomapi = useRoomApi(useConnection());
const granted = useGrants();
const debugMode = inject("debugMode", false);
const menuUserId = ref<ClientId | null>(null);
watch(
	() => props.users.map(user => user.id),
	ids => {
		if (menuUserId.value && !ids.includes(menuUserId.value)) {
			menuUserId.value = null;
		}
	},
);
watch(
	() => store.state.fullscreen,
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

function formatRoomDuration(joinedAt?: number | null): string {
	if (!joinedAt) {
		return "—";
	}
	const minutes = Math.floor(Math.max(0, now.value - joinedAt) / 60_000);
	if (minutes < 1) {
		return t("room.users.duration-under-minute");
	}
	if (minutes < 60) {
		return t("room.users.duration-minutes", { count: minutes });
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		return t("room.users.duration-hours", { hours, minutes: minutes % 60 });
	}
	const days = Math.floor(hours / 24);
	if (days < 30) {
		return t("room.users.duration-days", { count: days });
	}
	return t("room.users.duration-months", { count: Math.floor(days / 30) });
}

function formatMemberSince(timestamp?: number | null): string {
	if (!timestamp) {
		return "—";
	}
	return new Intl.DateTimeFormat(locale.value, {
		year: "numeric",
		month: "short",
	}).format(new Date(timestamp));
}

const inputUsername = ref("");
const showEditName = ref(false);
const setUsernameLoading = ref(false);
const setUsernameFailureText = ref("");

function openEditName() {
	if (!inputUsername.value) {
		inputUsername.value = store.state.user
			? store.state.user.username
			: (store.state.username ?? "");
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
	return user.id === store.state.users.you.id;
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
	const you = store.state.users.users.get(store.state.users.you.id);
	if (!you) {
		return false;
	}
	return granted("manage-users.kick") && canKickUser(you.role, user.role);
}

function hasUserActions(user: RoomUserInfo): boolean {
	if (canSelfKickUser(user)) {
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

:global(.v-overlay__content.member-tooltip) {
	max-width: min(22rem, 92vw) !important;
	overflow: hidden;
	padding: 0 !important;
	border-radius: 16px !important;
	background: transparent !important;
	box-shadow: none !important;
}

.member-popover {
	width: min(22rem, 92vw);
	overflow: hidden;
	border: 1px solid var(--line-strong);
	border-radius: 16px;
	background: var(--card);
	color: var(--foreground);
	text-align: left;
	box-shadow: 0 18px 48px rgb(0 0 0 / 45%);
}

.member-popover-banner {
	position: relative;
	z-index: 0;
	height: 3.25rem;
	background:
		radial-gradient(circle at 18% 120%, hsl(var(--profile-hue) 70% 55% / 55%), transparent 56%),
		radial-gradient(
			circle at 88% -20%,
			hsl(calc(var(--profile-hue) + 55) 65% 50% / 40%),
			transparent 50%
		),
		linear-gradient(
			135deg,
			hsl(var(--profile-hue) 42% 24%),
			hsl(calc(var(--profile-hue) + 38) 36% 16%)
		);

	&::after {
		position: absolute;
		inset: 0;
		background-image: linear-gradient(
			115deg,
			transparent 0 45%,
			rgb(255 255 255 / 7%) 45% 47%,
			transparent 47% 100%
		);
		content: "";
	}
}

.member-popover-main {
	position: relative;
	z-index: 1;
	padding: 0 0.95rem 0.9rem;
}

.member-popover-head {
	display: flex;
	align-items: flex-end;
	gap: 0.75rem;
	margin-top: -1.7rem;
}

.member-popover-avatar {
	line-height: 0;
	border-radius: 999px;
	padding: 3px;
	background: var(--card);
	box-shadow: 0 4px 14px rgb(0 0 0 / 35%);
}

.member-popover-identity {
	display: flex;
	min-width: 0;
	flex: 1;
	flex-direction: column;
	gap: 0.25rem;
	padding-bottom: 0.1rem;

	strong {
		overflow-wrap: anywhere;
		font-size: 0.98rem;
		line-height: 1.25;
	}
}

.member-popover-name-row {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 0.4rem;
}

.member-popover-tags {
	display: flex;
	flex-wrap: wrap;
	gap: 0.35rem;
}

.role-pill,
.status-pill {
	display: inline-flex;
	align-items: center;
	gap: 0.22rem;
	border-radius: 999px;
	padding: 0.08rem 0.45rem;
	font-size: 0.68rem;
	line-height: 1.45;
}

.role-pill {
	background: color-mix(in srgb, var(--foreground) 8%, transparent);
	color: var(--muted-foreground);

	&.privileged {
		background: color-mix(in srgb, var(--primary) 14%, transparent);
		color: var(--primary);
	}
}

.status-pill {
	background: color-mix(in srgb, var(--foreground) 8%, transparent);
	color: var(--muted-foreground);
}

.member-popover-bio {
	margin: 0.65rem 0 0;
	color: var(--foreground);
	font-size: 0.8rem;
	line-height: 1.55;
	overflow-wrap: anywhere;
	white-space: pre-wrap;

	&.empty {
		color: var(--muted-foreground);
		font-style: italic;
	}
}

.member-popover-stats {
	display: grid;
	grid-template-columns: 1fr 1fr;
	gap: 0.5rem;
	margin: 0.6rem 0 0;
}

.member-stat {
	min-width: 0;
	border: 1px solid var(--line);
	border-radius: 0.65rem;
	background: color-mix(in srgb, var(--surface-2, var(--card)) 76%, transparent);
	padding: 0.45rem 0.55rem;

	dt {
		display: flex;
		align-items: center;
		gap: 0.28rem;
		margin: 0;
		color: var(--muted-foreground);
		font-size: 0.66rem;
	}

	dd {
		margin: 0.2rem 0 0;
		color: var(--foreground);
		font-size: 0.78rem;
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	&.wide {
		display: flex;
		grid-column: 1 / -1;
		align-items: center;
		gap: 0.5rem;

		dt {
			margin: 0;
			white-space: nowrap;
		}

		dd {
			margin: 0;
		}
	}

	.mono {
		font-family: var(--font-mono);
		font-size: 0.66rem;
		font-weight: 500;
	}
}

.member-popover-note {
	margin: 0.5rem 0 0;
	color: var(--primary);
	font-size: 0.7rem;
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
