<template>
	<Teleport :to="teleportTarget" :disabled="teleportTarget === null">
		<transition-group
			appear
			name="toast-list"
			tag="div"
			role="status"
			aria-live="polite"
			aria-atomic="false"
			ref="toastListRef"
			class="toast-list"
			:style="toastListStyle"
			:class="{
				'toast-list--fullscreen': teleportTarget !== null,
				'toast-list--expanded': expanded,
				'toast-list--watching': isWatching,
				'toast-list--top-safe': avoidBottomComposer,
			}"
		>
			<div
				v-if="visibleToasts.length > 1 || hiddenCount > 0 || expanded"
				key="controls"
				class="toast-stack-bar"
			>
				<button
					v-if="!expanded && hiddenCount > 0"
					type="button"
					class="toast-chip-btn toast-more"
					data-cy="toast-more-toggle"
					:aria-label="$t('common.show-notices', { count: hiddenCount })"
					@click="expanded = true"
				>
					{{ $t("common.more-notices", { count: hiddenCount }) }}
					<UiIcon :icon="mdiChevronUp" :size="14" aria-hidden="true" />
				</button>
				<button
					v-else-if="expanded"
					type="button"
					class="toast-chip-btn"
					data-cy="toast-collapse"
					:aria-label="$t('common.collapse-notices')"
					@click="expanded = false"
				>
					{{ $t("common.collapse-notices") }}
					<UiIcon :icon="mdiChevronDown" :size="14" aria-hidden="true" />
				</button>
				<button
					v-if="visibleToasts.length > 1"
					type="button"
					class="toast-chip-btn toast-close-all"
					data-cy="toast-close-all"
					@click="closeAll"
				>
					{{ $t("common.close-all") }}
				</button>
			</div>

			<div v-for="(t, index) in visibleToasts" :key="t.id" class="toast-item">
				<ToastNotification :toast="t" :number="index" :persistent="expanded" />
			</div>
		</transition-group>
	</Teleport>
</template>

<script lang="ts" setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { mdiChevronDown, mdiChevronUp } from "@mdi/js";
import { useMediaQuery } from "@vueuse/core";
import ToastNotification from "@/components/ToastNotification.vue";
import { useRoomStore, useToastStore, useAppStore, useMiscStore } from "@/store";
import {
	FULLSCREEN_TOAST_LEVELS,
	computeToastChatOffset,
	fullscreenNoticeHost,
	toastLevel,
} from "@/util/toast";

/** Two stacked notices are the most a full-screen picture should give up at once. */
const MAX_FULLSCREEN_TOASTS = 2;
/** A burst of room events must not grow the corner stack until it covers the page. */
const MAX_WINDOW_TOASTS = 4;
/** While a video is on screen the stack stays even quieter. */
const MAX_WATCHING_TOASTS = 2;
/** A phone held sideways gets a single compact notice over the picture. */
const MAX_LANDSCAPE_WATCHING_TOASTS = 1;

const roomStore = useRoomStore();
const toastStore = useToastStore();
const appStore = useAppStore();
const miscStore = useMiscStore();

const teleportTarget = computed(() => (appStore.fullscreen ? fullscreenNoticeHost.value : null));

const isWatching = computed(() => !!roomStore.currentSource?.id);
const compactLandscape = useMediaQuery("(orientation: landscape) and (max-height: 540px)");

/** The review view: every pending notice, held open until each one is closed. */
const expanded = ref(false);

const domPortraitChatLocked = ref(false);
let lockObserver: MutationObserver | undefined;

function syncPortraitLock() {
	domPortraitChatLocked.value =
		typeof document !== "undefined" &&
		document.documentElement.classList.contains("ott-portrait-chat-lock");
}

onMounted(() => {
	syncPortraitLock();
	if (typeof MutationObserver !== "undefined") {
		lockObserver = new MutationObserver(syncPortraitLock);
		lockObserver.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ["class"],
		});
	}
});

onUnmounted(() => {
	lockObserver?.disconnect();
	stopChatClearanceLoop();
});

/* The floating chat handle lives in the player, not in the fixed toast layer. When the
   player reaches the bottom of the viewport they share the bottom-right corner, so the
   toast stack measures the handle while any notice is visible and lifts above it. */
const toastListRef = ref<{ $el?: Element } | null>(null);
const chatClearance = ref(0);
const toastListStyle = computed(() => ({
	"--toast-chat-offset": `${chatClearance.value}px`,
}));
let chatClearanceFrame = 0;
let chatClearanceRunning = false;

function updateChatClearance() {
	const root = toastListRef.value?.$el;
	const list = root instanceof HTMLElement ? root : null;
	if (!list || teleportTarget.value !== null || avoidBottomComposer.value) {
		if (chatClearance.value !== 0) {
			chatClearance.value = 0;
		}
		return;
	}
	const handle = document.querySelector<HTMLElement>('[data-cy="chat-activate"]');
	if (!handle) {
		if (chatClearance.value !== 0) {
			chatClearance.value = 0;
		}
		return;
	}
	const handleRect = handle.getBoundingClientRect();
	const listRect = list.getBoundingClientRect();
	const offset = computeToastChatOffset({
		viewportWidth: window.innerWidth,
		viewportHeight: window.innerHeight,
		handleTop: handleRect.top,
		handleBottom: handleRect.bottom,
		handleLeft: handleRect.left,
		handleRight: handleRect.right,
		stackHeight: list.offsetHeight,
		stackWidth: listRect.width,
	});
	if (offset !== chatClearance.value) {
		chatClearance.value = offset;
	}
}

function chatClearanceTick() {
	if (!chatClearanceRunning) {
		return;
	}
	updateChatClearance();
	chatClearanceFrame = requestAnimationFrame(chatClearanceTick);
}

function syncChatClearanceLoop() {
	const shouldRun =
		visibleToasts.value.length > 0 &&
		teleportTarget.value === null &&
		!avoidBottomComposer.value;
	if (shouldRun && !chatClearanceRunning) {
		chatClearanceRunning = true;
		chatClearanceFrame = requestAnimationFrame(chatClearanceTick);
	} else if (!shouldRun && chatClearanceRunning) {
		chatClearanceRunning = false;
		cancelAnimationFrame(chatClearanceFrame);
		if (chatClearance.value !== 0) {
			chatClearance.value = 0;
		}
	}
}

function stopChatClearanceLoop() {
	chatClearanceRunning = false;
	cancelAnimationFrame(chatClearanceFrame);
}

const avoidBottomComposer = computed(
	() =>
		teleportTarget.value === null &&
		(miscStore.portraitChatOpen || domPortraitChatLocked.value),
);

const visibleToasts = computed(() => {
	const notifications = toastStore.notifications;
	if (expanded.value) {
		// The review view is explicit user intent: it shows everything, including the
		// social notices fullscreen would otherwise filter out.
		return notifications;
	}
	if (teleportTarget.value !== null) {
		// Inside the player container only the notices that explain the picture or its playback
		// survive, newest first.
		return notifications
			.filter(notification => FULLSCREEN_TOAST_LEVELS.includes(toastLevel(notification)))
			.slice(-MAX_FULLSCREEN_TOASTS);
	}
	const cap = !isWatching.value
		? MAX_WINDOW_TOASTS
		: compactLandscape.value
			? MAX_LANDSCAPE_WATCHING_TOASTS
			: MAX_WATCHING_TOASTS;
	// Newest first; older cards collapse into the counter instead of stacking upward.
	return notifications.slice(-cap);
});

const hiddenCount = computed(() => {
	if (expanded.value) {
		return 0;
	}
	const hidden = toastStore.notifications.length - visibleToasts.value.length;
	return Math.max(0, hidden);
});

// Leaving the place the list was opened from, or emptying the list, ends the review view.
watch(teleportTarget, () => {
	expanded.value = false;
});
watch(
	() => toastStore.notifications.length,
	length => {
		if (length === 0) {
			expanded.value = false;
		}
	},
);
watch(
	[() => visibleToasts.value.length, teleportTarget, avoidBottomComposer],
	async () => {
		await nextTick();
		syncChatClearanceLoop();
		if (chatClearanceRunning) {
			updateChatClearance();
		}
	},
	{ immediate: true, flush: "post" },
);

function closeAll() {
	toastStore.clearAllToasts();
}
</script>

<style lang="scss" scoped>
.toast-list {
	display: flex;
	flex-direction: column;
	align-items: flex-end;
	gap: 6px;
	position: fixed;
	right: max(12px, env(safe-area-inset-right));
	bottom: calc(max(12px, env(safe-area-inset-bottom)) + var(--toast-chat-offset, 0px));
	max-width: min(360px, calc(100vw - 24px));
	pointer-events: none;
	z-index: 1200;

	.toast,
	button {
		pointer-events: auto;
	}
}

.toast-stack-bar {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

.toast-chip-btn {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	min-height: 28px;
	padding: 4px 10px;
	border: 1px solid var(--glass-border);
	border-radius: var(--r-pill);
	background: var(--glass-bg);
	backdrop-filter: var(--glass-blur);
	color: var(--muted-foreground);
	font: inherit;
	font-size: 0.74rem;
	cursor: pointer;
	transition:
		color 150ms ease,
		border-color 150ms ease;

	&:hover,
	&:focus-visible {
		color: var(--foreground);
		border-color: var(--primary);
	}
}

.toast-list--top-safe {
	top: max(56px, calc(8px + env(safe-area-inset-top)));
	bottom: auto;
}

// define the animations for individual toasts
.toast-list-move {
	transition: all 0.25s ease;
}

/* Inside the player container: quiet, small, and clear of the controls. */
.toast-list--fullscreen {
	position: absolute;
	right: 0.75rem;
	bottom: calc(var(--player-controls-height, 90px) + 0.75rem);
	max-width: 320px;
	z-index: 5;
	font-size: 0.8rem;

	.toast-item {
		max-width: 320px;
	}

	:deep(.toast) {
		max-width: 320px;
		// The base card asks for 344px minimum, which is wider than this cap — on a phone
		// in fullscreen the two fought and the minimum won.
		min-width: 0;
		min-height: 0;
		padding: 6px 10px;
		font-size: 0.82rem;
		background: rgb(0 0 0 / 72%);
		opacity: 0.94;
	}

	:deep(.toast .toast-content) {
		padding: 2px 6px;
		line-height: 1.3;
	}

	:deep(.toast .bar) {
		height: 2px;
	}
}

/* The review view: a bounded, scrollable list instead of an ever-growing stack. */
.toast-list--expanded {
	// An open panel takes pointer input instead of passing taps to the player beneath.
	pointer-events: auto;
	overflow-y: auto;
	overscroll-behavior: contain;
	touch-action: pan-y;
}

.toast-list--expanded.toast-list--fullscreen {
	max-height: min(60vh, calc(100% - var(--player-controls-height, 90px) - 3.5rem));
}

.toast-list--expanded:not(.toast-list--fullscreen) {
	max-height: min(70vh, calc(100vh - 4rem));
}

.toast-list-enter-active,
.toast-list-leave-active {
	transition:
		opacity 0.25s ease,
		transform 0.25s ease;
}
.toast-list-enter-from,
.toast-list-leave-to {
	opacity: 0;
	transform: translateY(24px);
}

// A windowed landscape player ends at the bottom of the viewport. Keep notifications
// near the navigation bar and leave its playback buttons and subtitle line usable.
@media (orientation: landscape) and (max-height: 540px) {
	.toast-list--watching:not(.toast-list--fullscreen) {
		top: max(56px, calc(6px + env(safe-area-inset-top)));
		bottom: auto;
		right: max(8px, env(safe-area-inset-right));
		max-width: min(300px, 42vw);
		max-height: calc(100dvh - 100px - 56px - env(safe-area-inset-bottom));
		pointer-events: auto;
		overflow-y: auto;
		overscroll-behavior: contain;

		.toast-item {
			max-width: 100%;
		}
		:deep(.toast) {
			margin: 2px;
			max-width: calc(100% - 4px);
			min-width: 0;
			min-height: 44px;
			border-radius: 10px;
			font-size: 0.81rem;
		}
		:deep(.toast-content) {
			padding: 6px 10px;
			overflow-wrap: anywhere;
		}
	}
}

@media (pointer: coarse) {
	.toast-chip-btn {
		min-height: 40px;
		padding: 6px 12px;
	}
}
</style>
