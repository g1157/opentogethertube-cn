<template>
	<v-dialog
		:model-value="modelValue"
		@update:model-value="emit('update:modelValue', $event)"
		max-width="620"
		content-class="ott-cmd-dialog"
		:aria-label="$t('command-palette.open')"
		@after-enter="focusSearch"
	>
		<v-card class="cmd-card" data-cy="command-palette">
			<div class="cmd-search-row">
				<v-icon :icon="mdiMagnify" size="20" class="cmd-search-icon" aria-hidden="true" />
				<input
					ref="searchInput"
					v-model="query"
					type="text"
					class="cmd-input"
					role="combobox"
					aria-expanded="true"
					aria-controls="ott-cmd-listbox"
					:aria-activedescendant="activeItem ? `cmd-item-${activeItem.id}` : undefined"
					:placeholder="$t('command-palette.placeholder')"
					autocomplete="off"
					spellcheck="false"
					data-cy="command-palette-input"
				/>
				<button
					type="button"
					class="cmd-esc"
					:aria-label="$t('common.close')"
					data-cy="command-palette-close"
					@click="emit('update:modelValue', false)"
				>
					ESC
				</button>
			</div>

			<div
				id="ott-cmd-listbox"
				ref="listEl"
				class="cmd-list"
				role="listbox"
				:aria-label="$t('command-palette.open')"
			>
				<p
					v-if="groupedItems.length === 0"
					class="cmd-empty"
					data-cy="command-palette-empty"
				>
					{{ $t("command-palette.empty") }}
				</p>
				<div v-for="group in groupedItems" :key="group.id" class="cmd-group">
					<div class="cmd-group-label">
						{{ $t(`command-palette.groups.${group.id}`) }}
					</div>
					<button
						v-for="item in group.items"
						:id="`cmd-item-${item.id}`"
						:key="item.id"
						type="button"
						role="option"
						class="cmd-item"
						:class="{
							'is-active': !item.disabled && activeItem?.id === item.id,
							'is-disabled': item.disabled,
						}"
						:aria-selected="!item.disabled && activeItem?.id === item.id"
						:aria-disabled="item.disabled ? 'true' : undefined"
						:data-cy="`cmd-item-${item.id}`"
						@mouseenter="!item.disabled && setActiveById(item.id)"
						@click="runItem(item)"
					>
						<v-icon
							:icon="item.icon"
							size="18"
							class="cmd-item-icon"
							aria-hidden="true"
						/>
						<span class="cmd-item-label">{{ item.label }}</span>
						<span v-if="item.subtitle" class="cmd-item-sub">{{ item.subtitle }}</span>
						<kbd v-if="item.shortcut" class="cmd-item-kbd">{{ item.shortcut }}</kbd>
					</button>
				</div>
			</div>

			<div class="cmd-footer">
				<span>{{ $t("command-palette.hint") }}</span>
				<span class="cmd-count">{{ flatItems.length }}</span>
			</div>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
import { mdiMagnify } from "@mdi/js";
import type { QueueItem } from "ott-common/models/video";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore, useRoomStore } from "@/store";
import { useGrants } from "./composables/grants";
import {
	buildRoomCommandItems,
	WHITESPACE_RE,
	type GroupId,
	type PaletteEmit,
	type PaletteItem,
} from "./composables/room-command-catalog";

const props = withDefaults(
	defineProps<{
		modelValue: boolean;
		danmakuAvailable?: boolean;
		captionsSupported?: boolean;
		captionsEnabled?: boolean;
		pipSupported?: boolean;
		voiceAvailable?: boolean;
		voiceJoined?: boolean;
		voiceMuted?: boolean;
		canToggleSidebar?: boolean;
		sidebarOpen?: boolean;
		hasCustomSidebarWidth?: boolean;
		availablePlaybackRates?: number[];
	}>(),
	{
		danmakuAvailable: false,
		captionsSupported: false,
		captionsEnabled: false,
		pipSupported: false,
		voiceAvailable: false,
		voiceJoined: false,
		voiceMuted: false,
		canToggleSidebar: false,
		sidebarOpen: false,
		hasCustomSidebarWidth: false,
		availablePlaybackRates: () => [0.5, 0.75, 1, 1.25, 1.5, 2],
	},
);

const emit = defineEmits<{
	"update:modelValue": [value: boolean];
	"toggle-playback": [];
	"skip": [];
	"seek-to": [seconds: number];
	"seek-delta": [delta: number];
	"step-rate": [direction: -1 | 1];
	"set-rate": [rate: number];
	"adjust-volume": [delta: number];
	"set-volume": [volume: number];
	"toggle-mute": [];
	"toggle-captions": [];
	"toggle-danmaku": [];
	"toggle-pip": [];
	"toggle-layout": [];
	"toggle-fullscreen": [];
	"toggle-stats": [];
	"toggle-chat": [];
	"focus-chat": [];
	"toggle-voice": [];
	"toggle-voice-mute": [];
	"open-shortcuts": [];
	"open-preferences": [];
	"open-room-settings": [];
	"open-emby": [];
	"copy-invite": [];
	"switch-tab": [tab: number];
	"toggle-sidebar": [];
	"switch-sidebar-tab": [tab: "notes" | "chat"];
	"reset-sidebar-width": [];
	"play-queue-item": [video: QueueItem];
	"navigate": [path: string];
}>();

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const { t } = useI18n();
const granted = useGrants();

const query = ref("");
const activeIndex = ref(0);
const searchInput = ref<HTMLInputElement | null>(null);
const listEl = ref<HTMLElement | null>(null);

const allItems = computed<PaletteItem[]>(() =>
	buildRoomCommandItems({
		query: query.value,
		danmakuAvailable: props.danmakuAvailable,
		captionsSupported: props.captionsSupported,
		captionsEnabled: props.captionsEnabled,
		pipSupported: props.pipSupported,
		voiceAvailable: props.voiceAvailable,
		voiceJoined: props.voiceJoined,
		voiceMuted: props.voiceMuted,
		canToggleSidebar: props.canToggleSidebar,
		sidebarOpen: props.sidebarOpen,
		hasCustomSidebarWidth: props.hasCustomSidebarWidth,
		availablePlaybackRates: props.availablePlaybackRates,
		roomStore,
		settingsStore,
		granted,
		t,
		emit: emit as unknown as PaletteEmit,
	}),
);

const filteredItems = computed(() => {
	const needle = query.value.trim().toLocaleLowerCase();
	if (!needle) {
		return allItems.value;
	}
	const tokens = needle.split(WHITESPACE_RE).filter(Boolean);
	return allItems.value.filter(item => {
		if (item.group === "seek") {
			return true;
		}
		const haystack =
			`${item.label} ${item.subtitle ?? ""} ${item.shortcut ?? ""} ${item.keywords ?? ""}`.toLocaleLowerCase();
		return tokens.every(token => haystack.includes(token));
	});
});

const GROUP_ORDER: GroupId[] = ["seek", "playback", "media", "room", "queue", "themes", "nav"];
const groupedItems = computed(() => {
	const buckets = new Map<GroupId, PaletteItem[]>();
	for (const item of filteredItems.value) {
		const list = buckets.get(item.group) ?? [];
		list.push(item);
		buckets.set(item.group, list);
	}
	return GROUP_ORDER.filter(id => buckets.has(id)).map(id => ({
		id,
		items: buckets.get(id) ?? [],
	}));
});

const flatItems = computed(() => groupedItems.value.flatMap(g => g.items));
const activeItem = computed(() => {
	const candidate = flatItems.value[activeIndex.value];
	if (candidate && !candidate.disabled) {
		return candidate;
	}
	return flatItems.value.find(item => !item.disabled) ?? null;
});

function firstEnabledIndex(list: PaletteItem[]): number {
	const idx = list.findIndex(item => !item.disabled);
	return idx >= 0 ? idx : 0;
}

function stepActiveIndex(delta: 1 | -1) {
	const list = flatItems.value;
	if (list.length === 0) {
		return;
	}
	for (let step = 1; step <= list.length; step++) {
		const idx = (activeIndex.value + delta * step + list.length) % list.length;
		if (!list[idx]?.disabled) {
			activeIndex.value = idx;
			scrollActiveIntoView();
			return;
		}
	}
}

function focusSearch() {
	void nextTick().then(() => searchInput.value?.focus());
}

watch(
	() => props.modelValue,
	open => {
		if (open) {
			query.value = "";
			activeIndex.value = firstEnabledIndex(flatItems.value);
			focusSearch();
		}
	},
);

watch(flatItems, list => {
	const current = list[activeIndex.value];
	if (!current || current.disabled) {
		activeIndex.value = firstEnabledIndex(list);
	}
});

function setActiveById(id: string) {
	const idx = flatItems.value.findIndex(item => item.id === id);
	if (idx >= 0 && !flatItems.value[idx]?.disabled) {
		activeIndex.value = idx;
	}
}

function scrollActiveIntoView() {
	void nextTick().then(() => {
		const active = activeItem.value;
		if (!active || !listEl.value) {
			return;
		}
		const el = listEl.value.querySelector<HTMLElement>(`#cmd-item-${CSS.escape(active.id)}`);
		el?.scrollIntoView({ block: "nearest" });
	});
}

function runItem(item: PaletteItem) {
	if (item.disabled) {
		return;
	}
	emit("update:modelValue", false);
	item.run();
}

// The dialog's focus trap parks focus on the overlay content rather than the input, so the
// keys are handled at the window level while the palette is open; that keeps the arrows and
// Enter working no matter where the focus landed.
function onWindowKeyDown(e: KeyboardEvent) {
	if (!props.modelValue) {
		return;
	}
	onKeyDown(e);
}

onMounted(() => window.addEventListener("keydown", onWindowKeyDown));
onUnmounted(() => window.removeEventListener("keydown", onWindowKeyDown));

function onKeyDown(e: KeyboardEvent) {
	if (e.key === "ArrowDown") {
		e.preventDefault();
		stepActiveIndex(1);
	} else if (e.key === "ArrowUp") {
		e.preventDefault();
		stepActiveIndex(-1);
	} else if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
		e.preventDefault();
		if (activeItem.value && !activeItem.value.disabled) {
			runItem(activeItem.value);
		}
	} else if (e.key === "Escape") {
		e.preventDefault();
		emit("update:modelValue", false);
	}
}
</script>

<style lang="scss" scoped>
.cmd-card {
	overflow: hidden;
	border: 1px solid var(--line-strong);
	border-radius: var(--r-lg);
	background: var(--popover);
	box-shadow:
		var(--surface-highlight),
		var(--shadow-panel),
		0 24px 64px rgb(0 0 0 / 0.55);
}

.cmd-search-row {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 12px 16px;
	border-bottom: 1px solid var(--line-strong);
}

.cmd-search-icon {
	color: var(--primary);
	flex-shrink: 0;
}

.cmd-input {
	flex: 1 1 auto;
	min-width: 0;
	border: 0;
	background: transparent;
	color: var(--foreground);
	font-family: var(--font-body);
	font-size: 0.95rem;
	line-height: 1.5;
	outline: none;

	&::placeholder {
		color: var(--muted-foreground);
	}
}

.cmd-esc {
	padding: 2px 6px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.68rem;
	cursor: pointer;
	transition:
		border-color 150ms ease,
		color 150ms ease;

	&:hover,
	&:focus-visible {
		border-color: var(--primary);
		color: var(--foreground);
	}
}

.cmd-list {
	min-height: 0;
	max-height: min(460px, 64dvh);
	overflow-y: auto;
	padding: 6px;
	scrollbar-width: thin;
}

.cmd-empty {
	padding: 28px 16px;
	margin: 0;
	color: var(--muted-foreground);
	text-align: center;
	font-size: 0.9rem;
}

.cmd-group-label {
	padding: 8px 10px 4px;
	color: var(--signal);
	font-family: var(--font-mono);
	font-size: 0.68rem;
	letter-spacing: 0.12em;
	text-transform: uppercase;
}

.cmd-group-label:lang(zh) {
	font-family: var(--font-body);
	font-size: 0.72rem;
	font-weight: 600;
	letter-spacing: 0.04em;
}

.cmd-item {
	min-height: 44px;
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 8px 10px;
	border: 1px solid transparent;
	border-radius: 8px;
	background: transparent;
	color: var(--foreground);
	font-family: var(--font-body);
	font-size: 0.88rem;
	text-align: left;
	cursor: pointer;

	&.is-active {
		background: color-mix(in srgb, var(--primary) 14%, transparent);
		border-color: color-mix(in srgb, var(--primary) 42%, transparent);
	}

	&.is-disabled {
		opacity: 0.48;
		cursor: not-allowed;
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
}

.cmd-item-icon {
	color: var(--muted-foreground);
	flex-shrink: 0;
}

.cmd-item.is-active .cmd-item-icon {
	color: var(--primary);
}

.cmd-item-label {
	flex: 1 1 auto;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cmd-item-sub {
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.74rem;
	flex-shrink: 0;
}

.cmd-item-kbd {
	padding: 1px 6px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.7rem;
	flex-shrink: 0;
}

.cmd-footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 8px 16px;
	border-top: 1px solid var(--line);
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.7rem;
}

.cmd-count {
	font-variant-numeric: tabular-nums;
	opacity: 0.8;
}
@media (max-height: 480px) {
	.cmd-footer {
		display: none;
	}
	.cmd-search-row {
		padding-block: 8px;
	}
}
:global(.player-fullscreen .ott-cmd-dialog .cmd-card) {
	background: color-mix(in srgb, var(--card) 88%, transparent);
}
</style>
