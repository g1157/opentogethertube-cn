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
		<v-list-item v-for="user in users" :key="user.id">
			<div :class="getUserCssClasses(user)">
				<span class="name">{{ user.name }}</span>
				<v-chip class="user-chip" v-if="debugMode" size="x-small">
					{{ user.id }}
				</v-chip>
				<v-chip
					class="user-chip"
					size="x-small"
					color="primary"
					variant="outlined"
					v-if="user.id === store.state.users.you.id"
				>
					{{ $t("room.users.you") }}
				</v-chip>
				<span>
					<v-icon
						size="x-small"
						class="role"
						:aria-label="
							userLabel('room.users.role-aria', user, $t(`roles.${user.role}`))
						"
						v-if="!!getRoleIcon(user.role)"
						:icon="getRoleIcon(user.role)"
					/>
					<v-tooltip activator="parent" location="top">
						<span>{{ $t(`roles.${user.role}`) }}</span>
					</v-tooltip>
				</span>
				<span>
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
						v-if="!!getPlayerStatusIcon(user.status)"
						:icon="getPlayerStatusIcon(user.status)"
					/>
					<v-tooltip activator="parent" location="top">
						<span>{{ $t(`room.users.player-status.${user.status}`) }}</span>
					</v-tooltip>
				</span>

				<v-spacer />

				<div v-if="user.id !== store.state.users.you.id && hasUserActions(user)">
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
								variant="flat"
								:aria-label="$t('common.more')"
								v-bind="menuProps"
							>
								<v-icon size="small" :icon="mdiWrench" />
								<v-icon
									size="small"
									style="margin-left: 5px"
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
		</v-list-item>
		<v-list-item class="nobody-here" v-if="users.length === 1">
			{{ $t("room.users.empty") }}
		</v-list-item>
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
} from "@mdi/js";
import { ref, inject, watch } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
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

const props = defineProps<{
	users: RoomUserInfo[];
}>();

const { t } = useI18n();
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

/** Screen readers need a full localized sentence, not an English template mix. */
function userLabel(key: string, user: RoomUserInfo, detail: string): string {
	const name = user.id === store.state.users.you.id ? t("room.users.you") : user.name;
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
.user {
	display: flex;
	flex-direction: row;
	align-items: center;
	min-width: 0;

	.name {
		opacity: 0.92;
		font-style: normal;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	> div:last-child {
		flex-shrink: 0;
	}

	.role,
	.player-status,
	.user-chip {
		margin: 0 3px;
	}

	&.registered {
		.name {
			opacity: 1;
			font-style: normal;
		}
	}

	&.role-owner {
		.role {
			color: rgb(var(--v-theme-primary));
		}
	}
}

.nobody-here {
	font-style: italic;
	opacity: 0.6;
	font-size: 0.9em;
}

.user-promotion {
	display: flex;
	flex-direction: column-reverse;
}
</style>
