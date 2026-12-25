<template>
	<UiMenu
		v-if="isVisible"
		v-model="open"
		location="bottom start"
		:offset="8"
		:max-width="300"
		:close-on-content-click="false"
		scroll-strategy="reposition"
	>
		<template #activator="{ props: activatorProps }">
			<button
				type="button"
				class="presence-pill"
				:class="`tone-${summaryTone}`"
				v-bind="activatorProps"
				:aria-label="summaryAriaLabel"
				data-cy="room-presence-pill"
			>
				<span class="presence-avatars" aria-hidden="true">
					<UserAvatar
						v-for="viewer in visibleAvatars"
						:key="viewer.id"
						:name="viewer.name"
						:src="viewer.avatarUrl"
						size="sm"
						class="presence-avatar"
					/>
					<span v-if="overflowCount > 0" class="presence-overflow">
						+{{ overflowCount }}
					</span>
				</span>
				<span class="presence-dot" aria-hidden="true"></span>
				<span class="presence-text">{{ summaryText }}</span>
			</button>
		</template>

		<div class="presence-popover" data-cy="room-presence-popover">
			<div class="presence-popover-head">
				<strong>{{ $t("room.presence.title", { count: viewers.length }) }}</strong>
				<div class="presence-popover-head-actions">
					<span class="presence-popover-summary" :class="`tone-${summaryTone}`">
						{{ summaryText }}
					</span>
					<UiButton
						variant="text"
						icon
						size="x-small"
						:aria-label="$t('common.close')"
						data-cy="presence-popover-close"
						@click="open = false"
					>
						<UiIcon :icon="mdiClose" />
					</UiButton>
				</div>
			</div>
			<ul class="presence-list">
				<li v-for="viewer in viewers" :key="viewer.id" class="presence-row">
					<UserAvatar :name="viewer.name" :src="viewer.avatarUrl" size="sm" />
					<span class="presence-name">
						{{ viewer.name }}
						<em v-if="viewer.id === selfId" class="presence-self">
							({{ $t("room.presence.you") }})
						</em>
					</span>
					<span class="presence-state" :class="`state-${viewer.status}`">
						{{ statusLabel(viewer.status) }}
					</span>
				</li>
			</ul>
			<div class="presence-popover-footer">
				<button
					type="button"
					class="presence-popover-footer-btn"
					data-cy="presence-open-members"
					@click="openMembers"
				>
					{{ $t("room.presence.manage-members") }}
				</button>
			</div>
		</div>
	</UiMenu>
</template>

<script lang="ts" setup>
import { mdiClose } from "@mdi/js";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { PlayerStatus, type RoomUserInfo } from "ott-common/models/types";
import { useRoomStore, useUsersStore } from "@/store";
import UserAvatar from "@/components/UserAvatar.vue";

const MAX_AVATARS = 4;

const props = withDefaults(
	defineProps<{
		sidebarOpen?: boolean;
	}>(),
	{
		sidebarOpen: false,
	},
);

const emit = defineEmits<{
	"open-members": [];
}>();

const usersStore = useUsersStore();
const roomStore = useRoomStore();
const { t } = useI18n();

const open = ref(false);
const selfId = computed(() => usersStore.you.id);
const viewers = computed<RoomUserInfo[]>(() => Array.from(usersStore.users.values()));
const visibleAvatars = computed(() => viewers.value.slice(0, MAX_AVATARS));
const overflowCount = computed(() => Math.max(0, viewers.value.length - MAX_AVATARS));

const hasSource = computed(() => Boolean(roomStore.currentSource?.id));
const isVisible = computed(
	() => viewers.value.length > 0 && (hasSource.value || !props.sidebarOpen),
);

watch(isVisible, visible => {
	if (!visible) {
		open.value = false;
	}
});

function openMembers(): void {
	open.value = false;
	emit("open-members");
}
const bufferingCount = computed(
	() => viewers.value.filter(u => u.status === PlayerStatus.buffering).length,
);
const errorCount = computed(
	() => viewers.value.filter(u => u.status === PlayerStatus.error).length,
);

const summaryTone = computed<"ok" | "buffering" | "error" | "idle">(() => {
	if (!hasSource.value) {
		return "idle";
	}
	if (errorCount.value > 0) {
		return "error";
	}
	if (bufferingCount.value > 0) {
		return "buffering";
	}
	return "ok";
});

const summaryText = computed(() => {
	if (!hasSource.value) {
		return t("room.presence.online-count", { count: viewers.value.length });
	}
	if (errorCount.value > 0) {
		return t("room.presence.issue-count", { count: errorCount.value });
	}
	if (bufferingCount.value > 0) {
		return t("room.presence.buffering-count", { count: bufferingCount.value });
	}
	return t("room.presence.all-synced", { count: viewers.value.length });
});

const summaryAriaLabel = computed(() =>
	t("room.presence.aria", { count: viewers.value.length, status: summaryText.value }),
);

function statusLabel(status: PlayerStatus): string {
	switch (status) {
		case PlayerStatus.ready:
			return t("room.presence.status.ready");
		case PlayerStatus.buffering:
			return t("room.presence.status.buffering");
		case PlayerStatus.error:
			return t("room.presence.status.error");
		default:
			return t("room.presence.status.idle");
	}
}
</script>

<style lang="scss" scoped>
.presence-pill {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-height: 36px;
	padding: 4px 10px 4px 6px;
	border: 1px solid var(--line);
	border-radius: var(--r-pill);
	background: var(--card);
	color: var(--foreground);
	font: inherit;
	font-size: 0.78rem;
	cursor: pointer;
	transition: border-color 150ms ease;

	&:hover,
	&:focus-visible {
		border-color: var(--line-strong);
	}
}

.presence-avatars {
	display: inline-flex;
	align-items: center;
}

.presence-avatar {
	border: 2px solid var(--card);
	margin-inline-start: -6px;

	&:first-child {
		margin-inline-start: 0;
	}
}

.presence-overflow {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-width: 22px;
	height: 22px;
	margin-inline-start: -4px;
	padding: 0 5px;
	border: 1px solid var(--line-strong);
	border-radius: var(--r-pill);
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-size: 0.68rem;
	font-variant-numeric: tabular-nums;
}

.presence-dot {
	width: 7px;
	height: 7px;
	border-radius: 50%;
	background: var(--muted-foreground);
}

.tone-ok .presence-dot {
	background: rgb(var(--v-theme-success));
}

.tone-buffering .presence-dot {
	background: rgb(var(--v-theme-warning));
}

.tone-error .presence-dot {
	background: rgb(var(--v-theme-error));
}

.presence-pill.tone-buffering .presence-dot {
	animation: presence-pulse 1.4s ease-in-out infinite;
}

@keyframes presence-pulse {
	0%,
	100% {
		opacity: 1;
	}
	50% {
		opacity: 0.45;
	}
}

.presence-popover {
	width: min(280px, 88vw);
	padding: 12px;
	border: 1px solid var(--glass-border);
	border-radius: var(--glass-radius);
	background: var(--glass-bg);
	box-shadow: var(--glass-shadow);
	backdrop-filter: var(--glass-blur);
}

.presence-popover-head {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding-bottom: 8px;
	margin-bottom: 8px;
	border-bottom: 1px solid var(--line);
	font-size: 0.84rem;
	color: var(--foreground);
}

.presence-popover-head-actions {
	display: inline-flex;
	align-items: center;
	gap: 4px;
}

.presence-popover-summary {
	color: var(--muted-foreground);
	font-size: 0.76rem;
	font-weight: 500;
}

.presence-popover-footer {
	margin-top: 8px;
	padding-top: 8px;
	border-top: 1px solid var(--line);
}

.presence-popover-footer-btn {
	width: 100%;
	min-height: 32px;
	padding: 6px 10px;
	border: 1px solid var(--line);
	border-radius: var(--r-md);
	background: var(--card);
	color: var(--foreground);
	font: inherit;
	font-size: 0.78rem;
	font-weight: 500;
	cursor: pointer;
	transition:
		border-color 150ms ease,
		background-color 150ms ease;

	&:hover,
	&:focus-visible {
		border-color: var(--line-strong);
		background: color-mix(in srgb, var(--foreground) 6%, var(--card));
	}
}

.presence-list {
	display: grid;
	gap: 6px;
	max-height: 220px;
	overflow: auto;
	margin: 0;
	padding: 0;
	list-style: none;
}

.presence-row {
	display: flex;
	align-items: center;
	gap: 8px;
}

.presence-name {
	flex: 1;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.presence-self {
	font-style: normal;
	color: var(--muted-foreground);
}

.presence-state {
	flex: none;
	font-size: 0.72rem;
	color: var(--muted-foreground);

	&.state-ready {
		color: rgb(var(--v-theme-success));
	}

	&.state-buffering {
		color: rgb(var(--v-theme-warning));
	}

	&.state-error {
		color: rgb(var(--v-theme-error));
	}
}

@media (prefers-reduced-motion: reduce) {
	.presence-pill.tone-buffering .presence-dot {
		animation: none;
	}
}

@media (pointer: coarse) {
	.presence-pill {
		min-height: 40px;
	}
}

@media (max-width: 719px) {
	.presence-avatars {
		display: none;
	}
}
</style>
