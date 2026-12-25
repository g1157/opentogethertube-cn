<template>
	<div class="member-popover" :style="{ '--profile-hue': hue }" data-cy="member-popover">
		<div class="member-popover-banner" aria-hidden="true"></div>
		<div class="member-popover-main">
			<div class="member-popover-head">
				<div class="member-popover-avatar">
					<UserAvatar :name="user.name" :src="user.avatarUrl" size="lg" />
				</div>
				<div class="member-popover-identity">
					<div class="member-popover-name-row">
						<strong>{{ user.name }}</strong>
						<span v-if="isSelf" class="you-badge">{{ $t("room.users.you") }}</span>
					</div>
					<div class="member-popover-tags">
						<span
							class="role-pill"
							:class="{
								privileged: isPrivilegedRole(user.role),
							}"
						>
							<UiIcon
								v-if="getRoleIcon(user.role)"
								size="x-small"
								class="role"
								:icon="getRoleIcon(user.role)"
							/>
							{{ $t(`roles.${user.role}`) }}
						</span>
						<span v-if="user.status !== PlayerStatus.none" class="status-pill">
							<UiIcon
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
						<UiIcon :icon="mdiClockOutline" size="x-small" />
						{{ $t("room.users.in-room") }}
					</dt>
					<dd>{{ formatRoomDuration(user.joinedAt) }}</dd>
				</div>
				<div class="member-stat">
					<dt>
						<UiIcon :icon="mdiCalendarOutline" size="x-small" />
						{{ $t("room.users.member-since") }}
					</dt>
					<dd>{{ formatMemberSince(user.memberSince) }}</dd>
				</div>
				<div v-if="debugMode" class="member-stat wide">
					<dt>{{ $t("room.users.member-id") }}</dt>
					<dd class="mono">{{ user.id }}</dd>
				</div>
			</dl>
			<p v-if="isSelf" class="member-popover-note">
				{{ $t("room.users.this-is-you") }}
			</p>
			<UiButton
				v-if="showProfileLink"
				class="member-popover-action"
				size="small"
				variant="tonal"
				color="primary"
				block
				data-cy="member-view-profile"
				@click="emit('view-profile')"
			>
				{{ $t("room.users.view-profile") }}
			</UiButton>
			<UserModerationActions
				v-if="user.isLoggedIn"
				:username="user.name"
				compact
				@report="emit('report')"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
	mdiCalendarOutline,
	mdiCheckBold,
	mdiChevronUp,
	mdiClockOutline,
	mdiExclamation,
	mdiProgressDownload,
	mdiStar,
	mdiThumbUp,
} from "@mdi/js";
import UserAvatar from "@/components/UserAvatar.vue";
import UserModerationActions from "@/components/UserModerationActions.vue";
import { PlayerStatus, Role, type RoomUserInfo } from "ott-common/models/types";
import { avatarHue } from "@/util/avatar";

const props = withDefaults(
	defineProps<{
		user: RoomUserInfo;
		isSelf: boolean;
		now: number;
		debugMode?: boolean;
	}>(),
	{
		debugMode: false,
	},
);

const emit = defineEmits<{
	"view-profile": [];
	"report": [];
}>();

const { t, locale } = useI18n();
const hue = computed(() => avatarHue(props.user.name));
const showProfileLink = computed(() => props.isSelf || !props.user.profileHidden);

function isPrivilegedRole(role: Role): boolean {
	return role !== Role.RegisteredUser && role !== Role.UnregisteredUser;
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

function formatRoomDuration(joinedAt?: number | null): string {
	if (!joinedAt) {
		return "—";
	}
	const minutes = Math.floor(Math.max(0, props.now - joinedAt) / 60_000);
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
</script>

<style lang="scss" scoped>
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

.member-popover-action {
	margin-top: 0.7rem;
}
</style>
