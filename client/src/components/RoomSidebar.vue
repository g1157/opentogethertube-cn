<template>
	<div
		class="sidebar-resizer"
		:class="{ 'is-dragging': isResizing }"
		role="separator"
		aria-orientation="vertical"
		:aria-label="$t('room.sidebar.resize')"
		:title="$t('room.sidebar.resize')"
		:aria-valuemin="minWidth"
		:aria-valuemax="maxWidth"
		:aria-valuenow="activeWidth ?? 340"
		tabindex="0"
		data-cy="sidebar-resizer"
		@pointerdown="$emit('resize-start', $event)"
		@pointermove="$emit('resize-move', $event)"
		@pointerup="$emit('resize-end', $event)"
		@pointercancel="$emit('resize-end', $event)"
		@dblclick="$emit('reset-width')"
		@keydown="$emit('resize-keydown', $event)"
	>
		<span class="sidebar-resizer-pill" aria-hidden="true"></span>
	</div>
	<aside class="notes-sidebar" data-cy="notes-sidebar">
		<div class="notes-sidebar-header">
			<div
				class="sidebar-switcher"
				role="tablist"
				:aria-label="$t('room.tabs.label')"
				@keydown="onTabKey"
			>
				<button
					type="button"
					role="tab"
					:id="`${tabIdPrefix}-tab-chat`"
					:aria-controls="`${tabIdPrefix}-panel-chat`"
					class="sidebar-tab-btn"
					:class="{ 'is-active': sidebarTab === 'chat' }"
					:aria-selected="sidebarTab === 'chat'"
					:tabindex="sidebarTab === 'chat' ? 0 : -1"
					data-cy="sidebar-tab-chat"
					@click="$emit('update:sidebarTab', 'chat')"
				>
					{{ $t("room.sidebar.chat") }}
				</button>
				<button
					type="button"
					role="tab"
					:id="`${tabIdPrefix}-tab-members`"
					:aria-controls="`${tabIdPrefix}-panel-members`"
					class="sidebar-tab-btn"
					:class="{ 'is-active': sidebarTab === 'members' }"
					:aria-selected="sidebarTab === 'members'"
					:tabindex="sidebarTab === 'members' ? 0 : -1"
					data-cy="sidebar-tab-members"
					@click="$emit('update:sidebarTab', 'members')"
				>
					{{ $t("room.sidebar.members") }}
					<span class="sidebar-tab-badge">{{ users.length }}</span>
				</button>
				<button
					v-if="showNotesTab"
					type="button"
					role="tab"
					:id="`${tabIdPrefix}-tab-notes`"
					:aria-controls="`${tabIdPrefix}-panel-notes`"
					class="sidebar-tab-btn"
					:class="{ 'is-active': sidebarTab === 'notes' }"
					:aria-selected="sidebarTab === 'notes'"
					:tabindex="sidebarTab === 'notes' ? 0 : -1"
					data-cy="sidebar-tab-notes"
					@click="$emit('update:sidebarTab', 'notes')"
				>
					{{ $t("room.sidebar.notes") }}
					<span v-if="notesCount > 0" class="sidebar-tab-badge">{{ notesCount }}</span>
				</button>
			</div>
			<UiButton
				icon
				size="x-small"
				variant="text"
				:aria-label="$t('room.sidebar.collapse')"
				data-cy="notes-collapse"
				@click="$emit('collapse')"
			>
				<UiIcon :icon="mdiChevronDoubleRight" />
				<UiTooltip activator="parent" location="left">
					{{ $t("room.sidebar.collapse") }}
				</UiTooltip>
			</UiButton>
		</div>
		<div class="notes-sidebar-body">
			<div
				ref="chatTarget"
				:id="`${tabIdPrefix}-panel-chat`"
				role="tabpanel"
				:aria-labelledby="`${tabIdPrefix}-tab-chat`"
				class="sidebar-chat-target"
				v-show="sidebarTab === 'chat'"
			></div>
			<div
				v-show="sidebarTab === 'members'"
				:id="`${tabIdPrefix}-panel-members`"
				role="tabpanel"
				:aria-labelledby="`${tabIdPrefix}-tab-members`"
				class="sidebar-members-pane"
				data-cy="sidebar-members"
			>
				<UserList :users="users" />
			</div>
			<div
				v-if="showNotesTab && sidebarTab === 'notes'"
				:id="`${tabIdPrefix}-panel-notes`"
				role="tabpanel"
				:aria-labelledby="`${tabIdPrefix}-tab-notes`"
			>
				<RoomNotes />
			</div>
		</div>
	</aside>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, ref, useId } from "vue";
import { mdiChevronDoubleRight } from "@mdi/js";
import type { RoomUserInfo } from "ott-common/models/types";
import UserList from "@/components/UserList.vue";
import type { RoomSidebarTab } from "@/components/composables/room-sidebar";

const RoomNotes = defineAsyncComponent(() => import("@/components/RoomNotes.vue"));

const props = defineProps<{
	sidebarTab: RoomSidebarTab;
	showNotesTab: boolean;
	notesCount: number;
	users: RoomUserInfo[];
	isResizing: boolean;
	activeWidth: number | null;
	minWidth: number;
	maxWidth: number;
}>();

const emit = defineEmits<{
	"update:sidebarTab": [tab: RoomSidebarTab];
	"collapse": [];
	"resize-start": [event: PointerEvent];
	"resize-move": [event: PointerEvent];
	"resize-end": [event: PointerEvent];
	"reset-width": [];
	"resize-keydown": [event: KeyboardEvent];
}>();

const tabIdPrefix = useId();
const availableTabs = computed<RoomSidebarTab[]>(() =>
	props.showNotesTab ? ["chat", "members", "notes"] : ["chat", "members"],
);

function onTabKey(event: KeyboardEvent) {
	if (event.altKey || event.ctrlKey || event.metaKey) {
		return;
	}
	const items = availableTabs.value;
	const index = items.indexOf(props.sidebarTab);
	if (index < 0) {
		return;
	}
	let next: number;
	switch (event.key) {
		case "Home":
			next = 0;
			break;
		case "End":
			next = items.length - 1;
			break;
		case "ArrowLeft":
			next = (index + items.length - 1) % items.length;
			break;
		case "ArrowRight":
			next = (index + 1) % items.length;
			break;
		default:
			return;
	}
	event.preventDefault();
	event.stopPropagation();
	emit("update:sidebarTab", items[next]);
	const nav = event.currentTarget as HTMLElement;
	nav.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
}

const chatTarget = ref<HTMLDivElement | null>(null);

defineExpose({
	chatTarget,
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: shared room layout selectors -->
<style lang="scss">
.sidebar-resizer {
	position: absolute;
	inset: 0 auto 0 -16px;
	z-index: 6;
	width: 14px;
	display: flex;
	align-items: center;
	justify-content: center;
	cursor: col-resize;
	touch-action: none;

	// Always show a faint grip so the width is discoverably draggable; stronger on hover.
	.sidebar-resizer-pill {
		opacity: 0.45;
	}

	&:hover .sidebar-resizer-pill,
	&:focus-visible .sidebar-resizer-pill,
	&.is-dragging .sidebar-resizer-pill {
		opacity: 0.95;
		height: 56px;
		background: var(--primary);
	}
}

.sidebar-resizer-pill {
	width: 3px;
	height: 36px;
	border-radius: 999px;
	background: var(--line-strong);
	opacity: 0;
	transition:
		opacity 0.15s,
		height 0.15s,
		background-color 0.15s;
}

// Notes dock next to the video on desktop: same height as the player row, scrolled inside.
.notes-sidebar {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-height: 0;
	overflow: hidden;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow: var(--surface-highlight);
}

.notes-sidebar-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 8px 8px 8px 10px;
	border-bottom: 1px solid var(--line);
	color: var(--text-dim);
	font-size: 12px;
	letter-spacing: 0.02em;
}

.sidebar-switcher {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px;
	border: 1px solid var(--line);
	border-radius: 7px;
	background: var(--surface-2);
}

.sidebar-tab-btn {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 4px 10px;
	border: 0;
	border-radius: 5px;
	background: transparent;
	color: var(--muted-foreground);
	font-family: var(--font-body);
	font-size: 0.78rem;
	font-weight: 600;
	cursor: pointer;
	transition:
		background-color 0.15s ease,
		color 0.15s ease;

	&.is-active {
		background: var(--card);
		color: var(--primary);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.16);
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 1px;
	}
}

.sidebar-tab-badge {
	padding: 0 5px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--primary) 16%, transparent);
	color: var(--primary);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.notes-sidebar-body {
	position: relative;
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
}

.sidebar-chat-target {
	height: 100%;
}

.sidebar-members-pane {
	height: 100%;
	padding: 8px;
	overflow-y: auto;

	.ott-card {
		border: 0;
		background: transparent;
		box-shadow: none;
	}
}
</style>
