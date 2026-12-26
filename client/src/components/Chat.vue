<template>
	<div
		:class="{
			'chat': true,
			'activated': activated,
			'docked': docked,
			'below-video': belowVideo,
			'keyboard-open': keyboardOpen,
			'controls-hidden': !controlsVisible,
		}"
	>
		<div class="chat-header" v-if="activated && !docked">
			<UiButton
				icon
				size="x-small"
				variant="text"
				@click="setActivated(false)"
				data-cy="chat-deactivate"
				:aria-label="$t('chat.close')"
			>
				<UiIcon :icon="mdiChevronDown" />
			</UiButton>
			<h4>{{ $t("chat.title") }}</h4>
		</div>
		<template v-if="activated && !docked && !belowVideo">
			<div
				class="chat-resize-handle chat-resize-handle--width"
				role="separator"
				aria-orientation="vertical"
				:aria-label="$t('chat.resize-width')"
				:title="$t('chat.resize')"
				tabindex="0"
				data-cy="chat-resize-width"
				@pointerdown="onResizeStart($event, 'width')"
				@pointermove="onResizeMove"
				@pointerup="onResizeEnd"
				@pointercancel="onResizeEnd"
				@dblclick="emit('reset-chat-size')"
				@keydown="onResizeKeydown($event, 'width')"
			>
				<span class="chat-resize-grip" aria-hidden="true"></span>
			</div>
			<div
				class="chat-resize-handle chat-resize-handle--height"
				role="separator"
				aria-orientation="horizontal"
				:aria-label="$t('chat.resize-height')"
				:title="$t('chat.resize')"
				tabindex="0"
				data-cy="chat-resize-height"
				@pointerdown="onResizeStart($event, 'height')"
				@pointermove="onResizeMove"
				@pointerup="onResizeEnd"
				@pointercancel="onResizeEnd"
				@dblclick="emit('reset-chat-size')"
				@keydown="onResizeKeydown($event, 'height')"
			>
				<span class="chat-resize-grip" aria-hidden="true"></span>
			</div>
		</template>
		<!-- A log region announces new messages to screen readers, but only while chat is
		     open: the floating overlay fires on every message of a busy room. -->
		<div
			v-show="!belowVideo || activated"
			ref="messages"
			@scroll="onScroll"
			class="messages grow"
			role="log"
			:aria-label="$t('chat.title')"
			:aria-live="activated ? 'polite' : 'off'"
			aria-relevant="additions"
		>
			<div class="grow"><!-- Spacer --></div>
			<div v-if="activated && visibleChatMessages.length === 0" class="chat-empty">
				<p>{{ $t("chat.empty") }}</p>
				<p class="hint">{{ $t("chat.empty-hint") }}</p>
			</div>
			<transition-group name="message">
				<ChatMsg
					v-for="entry in visibleChatMessages"
					:key="entry.key"
					:msg="entry.message"
					:sent-at="entry.message.timestamp ?? entry.receivedAt"
					:recent="isRecent(entry)"
					@link-click="emit('link-click', $event)"
				/>
			</transition-group>
		</div>
		<div v-if="!stickToBottom && (!belowVideo || activated)" class="to-bottom">
			<UiButton
				size="x-small"
				icon
				color="surface"
				variant="elevated"
				:aria-label="$t('chat.to-bottom')"
				@click="forceToBottom"
			>
				<UiIcon :icon="mdiChevronDoubleDown" />
			</UiButton>
		</div>
		<Transition name="input" @after-enter="enforceStickToBottom">
			<div v-if="activated && isMuted" class="chat-muted" role="status" data-cy="chat-muted">
				{{ $t("chat.muted", { time: muteRemainingLabel }) }}
			</div>
		</Transition>
		<Transition name="input" @after-enter="enforceStickToBottom">
			<form class="input-box" v-if="activated" @submit.prevent="onSubmit">
				<UiMenu
					v-if="emojiMenuAvailable"
					location="top start"
					:offset="8"
					:close-on-content-click="false"
					:attach="emojiMenuAttach"
					content-class="cinema-glass-menu"
				>
					<template #activator="{ props: activatorProps }">
						<UiButton
							v-bind="activatorProps"
							icon
							size="small"
							variant="text"
							:disabled="isMuted"
							:aria-label="$t('chat.emoji.open')"
							data-cy="chat-emoji"
						>
							<UiIcon :icon="mdiEmoticonHappyOutline" />
						</UiButton>
					</template>
					<ChatEmojiPanel @select="insertEmojiText" />
				</UiMenu>
				<UiMenu
					v-if="showReactionsTrigger"
					v-model="reactionsMenuOpen"
					location="top start"
					:offset="8"
					:attach="emojiMenuAttach"
					content-class="cinema-glass-menu"
				>
					<template #activator="{ props: reactionProps }">
						<UiButton
							v-bind="reactionProps"
							icon
							size="small"
							variant="text"
							:disabled="isMuted"
							:aria-label="$t('room.reactions.open')"
							:title="$t('room.reactions.open')"
							data-cy="chat-reactions-trigger"
						>
							<UiIcon :icon="mdiHeartOutline" />
						</UiButton>
					</template>
					<div
						class="quiet-reaction-bar"
						role="group"
						:aria-label="$t('room.reactions.open')"
						data-cy="chat-reactions-bar"
					>
						<button
							v-for="item in reactionOptions"
							:key="item.kind"
							type="button"
							class="quiet-reaction-btn"
							:aria-label="$t(`room.reactions.${item.kind}`)"
							:title="$t(`room.reactions.${item.kind}`)"
							:data-cy="`chat-reaction-${item.kind}`"
							@mousedown.prevent
							@click="onSendReaction(item.kind)"
						>
							{{ item.glyph }}
						</button>
					</div>
				</UiMenu>
				<UiInput
					variant="solo"
					density="compact"
					single-line
					hide-details
					:maxlength="MAX_CHAT_MESSAGE_LENGTH"
					:disabled="isMuted"
					:placeholder="$t('chat.type-here')"
					@keydown="onInputKeyDown"
					@compositionstart="composing = true"
					@compositionend="composing = false"
					@blur="composing = false"
					v-model="inputValue"
					autocomplete="off"
					enterkeyhint="send"
					ref="chatInput"
					data-cy="chat-input"
				/>
				<UiButton
					type="button"
					icon
					size="small"
					variant="text"
					color="primary"
					:aria-label="$t('chat.send')"
					:disabled="!canSend"
					data-cy="chat-send"
					@mousedown.prevent
					@click="sendMessage"
				>
					<UiIcon :icon="mdiSend" />
				</UiButton>
			</form>
		</Transition>
		<ChatPortraitBar
			v-if="belowVideo && !activated && !docked"
			:latest-recent-message="latestRecentMessage"
			:unread-count="unreadCount"
			@activate="setActivated(true)"
		/>
		<div class="manual-activate" v-if="!activated && !docked && !belowVideo">
			<UiButton
				variant="flat"
				icon
				size="x-small"
				class="manual-activate-btn"
				@click="setActivated(true)"
				data-cy="chat-activate"
				:aria-label="
					unreadCount > 0
						? `${$t('chat.open')} (${$t('chat.unread-messages', { count: unreadCount })})`
						: $t('chat.open')
				"
			>
				<UiIcon :icon="mdiCommentOutline" />
			</UiButton>
			<span
				v-if="unreadCount > 0"
				class="manual-activate-badge"
				data-cy="chat-activate-unread"
				aria-hidden="true"
			>
				{{ unreadCount > 99 ? "99+" : unreadCount }}
			</span>
		</div>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiChevronDown,
	mdiChevronDoubleDown,
	mdiCommentOutline,
	mdiEmoticonHappyOutline,
	mdiHeartOutline,
	mdiSend,
} from "@mdi/js";
import { useResizeObserver } from "@vueuse/core";
import { computed, ref, type Ref, nextTick, onMounted, onUnmounted, watch } from "vue";
import type { ChatMessage } from "ott-common/models/types";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import type {
	QuietReactionKind,
	ServerMessageChat,
	ServerMessageChatHistory,
} from "ott-common/models/messages";
import { isEdgePreview } from "@/edge-preview";
import { useSfx } from "@/plugins/sfx";
import { useSettingsStore, useAppStore, useBlocksStore, useUsersStore } from "@/store";
import { insertEmoji } from "@/util/chat-emoji";
import ChatEmojiPanel from "./ChatEmojiPanel.vue";
import ChatPortraitBar from "./ChatPortraitBar.vue";
import ChatMsg from "./ChatMsg.vue";
import { MAX_CHAT_MESSAGE_LENGTH } from "ott-common/constants";

const props = withDefaults(
	defineProps<{
		controlsVisible?: boolean;
		draft?: string;
		docked?: boolean;
		belowVideo?: boolean;
		keyboardOpen?: boolean;
		reactionsEnabled?: boolean;
	}>(),
	{
		controlsVisible: true,
		docked: false,
		belowVideo: false,
		keyboardOpen: false,
		reactionsEnabled: false,
	},
);
type ChatResizeAxis = "width" | "height";
const emit = defineEmits<{
	"link-click": [text: string];
	"activation-change": [activated: boolean];
	"update:draft": [draft: string];
	"send-reaction": [reaction: QuietReactionKind];
	"chat-resize-start": [event: PointerEvent, axis: ChatResizeAxis];
	"chat-resize-move": [event: PointerEvent];
	"chat-resize-end": [event: PointerEvent];
	"chat-resize-keydown": [event: KeyboardEvent, axis: ChatResizeAxis];
	"reset-chat-size": [];
}>();

function onResizeStart(event: PointerEvent, axis: ChatResizeAxis) {
	if (event.button !== 0) {
		return;
	}
	(event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
	emit("chat-resize-start", event, axis);
	event.preventDefault();
}

function onResizeMove(event: PointerEvent) {
	emit("chat-resize-move", event);
}

function onResizeEnd(event: PointerEvent) {
	(event.currentTarget as HTMLElement | null)?.releasePointerCapture?.(event.pointerId);
	emit("chat-resize-end", event);
}

function onResizeKeydown(event: KeyboardEvent, axis: ChatResizeAxis) {
	emit("chat-resize-keydown", event, axis);
}

const connection = useConnection();
const roomapi = useRoomApi(connection);
const settingsStore = useSettingsStore();
const appStore = useAppStore();
const blocksStore = useBlocksStore();
const usersStore = useUsersStore();
const overlayDurationMs = computed(() => settingsStore.chatOverlaySeconds * 1000);
const reactionsMenuOpen = ref(false);
const showReactionsTrigger = computed(
	() => props.reactionsEnabled && settingsStore.quietReactionsEnabled && !isEdgePreview,
);
function onSendReaction(kind: QuietReactionKind): void {
	reactionsMenuOpen.value = false;
	if (isMuted.value) {
		return;
	}
	emit("send-reaction", kind);
}
const reactionOptions: ReadonlyArray<{ kind: QuietReactionKind; glyph: string }> = [
	{ kind: "heart", glyph: "❤️" },
	{ kind: "laugh", glyph: "😂" },
	{ kind: "wow", glyph: "😮" },
	{ kind: "clap", glyph: "👏" },
	{ kind: "popcorn", glyph: "🍿" },
];

const localDraft = ref("");
function updateDraft(draft: string) {
	localDraft.value = draft;
	emit("update:draft", draft);
}
const inputValue = computed({
	get: () => props.draft ?? localDraft.value,
	set: updateDraft,
});
const composing = ref(false);
const now = ref(Date.now());
let muteTimer: ReturnType<typeof setInterval> | undefined;
const mutedUntil = computed(() => usersStore.self?.mutedUntil ?? null);
const muteRemainingSeconds = computed(() => {
	const until = mutedUntil.value;
	return until !== null && until > now.value ? Math.ceil((until - now.value) / 1000) : 0;
});
const isMuted = computed(() => muteRemainingSeconds.value > 0);
const muteRemainingLabel = computed(() => {
	const seconds = muteRemainingSeconds.value;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
});
function stopMuteTimer(): void {
	if (muteTimer !== undefined) {
		clearInterval(muteTimer);
		muteTimer = undefined;
	}
}
function updateMuteTimer(): void {
	now.value = Date.now();
	stopMuteTimer();
	if (mutedUntil.value !== null && mutedUntil.value > now.value) {
		muteTimer = setInterval(() => {
			now.value = Date.now();
			if (mutedUntil.value === null || mutedUntil.value <= now.value) {
				stopMuteTimer();
			}
		}, 1000);
	}
}
watch(mutedUntil, updateMuteTimer, { immediate: true });
const canSend = computed(() => inputValue.value.trim() !== "" && !isMuted.value);
const stickToBottom = ref(true);
/**
 * When chat is activated, all messages are shown. and the
 * user can scroll through message history, type in chat, etc.
 * When chat is NOT activated, when messages are received,
 * they appear for the configured duration, measured from receipt.
 */
const activated = ref(props.docked);
interface ReceivedChatMessage {
	id: number;
	/** Stable key shared by history and live copies of the same message. */
	key: string;
	message: ChatMessage;
	receivedAt: number;
}
// Expiring the overlay never removes messages from the expanded chat history.
const chatMessages = ref<ReceivedChatMessage[]>([]);
const visibleChatMessages = computed(() =>
	chatMessages.value.filter(entry => !blocksStore.isBlockedChatMessage(entry.message)),
);
const unreadCount = ref(0);
const visibilityTime = ref(Date.now());
let nextMessageId = 0;
let expirationTimer: ReturnType<typeof setTimeout> | undefined;
const messages = ref<HTMLDivElement | null>(null);
const chatInput: Ref<HTMLInputElement | undefined> = ref();
let focusRequest = 0;
let disposed = false;
let scrollFrame: number | null = null;
function scheduleChatScroll() {
	if (!stickToBottom.value || scrollFrame !== null || disposed) {
		return;
	}
	if (typeof requestAnimationFrame !== "function") {
		void nextTick(enforceStickToBottom);
		return;
	}
	scrollFrame = requestAnimationFrame(() => {
		scrollFrame = null;
		enforceStickToBottom();
	});
}

useResizeObserver(messages, () => {
	if (activated.value && stickToBottom.value) {
		enforceStickToBottom();
	}
});

onMounted(() => {
	connection.addMessageHandler("chat", onChatReceived);
	connection.addMessageHandler("chat-history", onChatHistoryReceived);
	if (activated.value) {
		emit("activation-change", true);
	}
});

onUnmounted(() => {
	disposed = true;
	if (scrollFrame !== null) {
		cancelAnimationFrame(scrollFrame);
	}
	focusRequest++;
	connection.removeMessageHandler("chat", onChatReceived);
	connection.removeMessageHandler("chat-history", onChatHistoryReceived);
	clearTimeout(expirationTimer);
	stopMuteTimer();
	emit("activation-change", false);
});

function setActivated(value: boolean): void {
	if (disposed) {
		return;
	}
	if (props.docked && !value) {
		return;
	}
	focusRequest++;
	activated.value = value;
	emit("activation-change", value);
	if (value) {
		unreadCount.value = 0;
		// Opening chat to read must not raise the mobile keyboard.
		void nextTick(enforceStickToBottom);
	} else {
		chatInput.value?.blur();
		composing.value = false;
		forceToBottom();
	}
}

watch(
	() => props.docked,
	docked => {
		if (docked) {
			if (!activated.value) {
				setActivated(true);
			}
		} else if (activated.value) {
			// Leaving the docked sidebar (switching it back to notes, or closing it) must
			// not summon the floating chat overlay: chat collapses to its usual button.
			setActivated(false);
		}
	},
);

function focusChatInput(): void {
	const input = chatInputElement();
	if (input) {
		input.focus({ preventScroll: true });
	} else {
		chatInput.value?.focus();
	}
}

function activateAndFocus(): void {
	setActivated(true);
	const request = focusRequest;
	void nextTick().then(() => {
		if (!disposed && activated.value && request === focusRequest) {
			focusChatInput();
		}
	});
}

defineExpose({ setActivated, activateAndFocus, enforceStickToBottom, activated });

const sfx = useSfx();
// Keep the rendered history bounded: an all-day watch party would otherwise grow
// the transition-group DOM without limit and degrade scrolling and re-renders.
const MAX_CHAT_MESSAGES = 200;
function messageTimestamp(entry: ReceivedChatMessage): number {
	return entry.message.timestamp ?? entry.receivedAt;
}
function trimChatMessages(): void {
	if (chatMessages.value.length > MAX_CHAT_MESSAGES) {
		chatMessages.value.splice(0, chatMessages.value.length - MAX_CHAT_MESSAGES);
	}
}
function onChatReceived(msg: ServerMessageChat): void {
	const key = msg.id ? `chat:${msg.id}` : `local:${nextMessageId}`;
	if (msg.id && chatMessages.value.some(entry => entry.key === key)) {
		return;
	}
	chatMessages.value.push({
		id: nextMessageId++,
		key,
		message: msg,
		receivedAt: Date.now(),
	});
	trimChatMessages();
	if (blocksStore.isBlockedChatMessage(msg)) {
		return;
	}
	if (!activated.value) {
		unreadCount.value++;
	}
	updateMessageVisibility();
	scheduleChatScroll();
	if (settingsStore.sfxEnabled) {
		void sfx.play("pop");
	}
}

function onChatHistoryReceived(msg: ServerMessageChatHistory): void {
	if (msg.messages.length === 0) {
		return;
	}
	const existing = new Set(chatMessages.value.map(entry => entry.key));
	const additions: ReceivedChatMessage[] = [];
	for (const message of msg.messages) {
		const key = `chat:${message.id}`;
		if (existing.has(key)) {
			continue;
		}
		existing.add(key);
		additions.push({
			id: nextMessageId++,
			key,
			message: { ...message },
			receivedAt: 0,
		});
	}
	if (additions.length === 0) {
		return;
	}
	chatMessages.value.push(...additions);
	chatMessages.value.sort((a, b) => messageTimestamp(a) - messageTimestamp(b) || a.id - b.id);
	trimChatMessages();
	scheduleChatScroll();
}

function isRecent(entry: ReceivedChatMessage): boolean {
	return (
		overlayDurationMs.value > 0 &&
		entry.receivedAt + overlayDurationMs.value > visibilityTime.value
	);
}

const latestRecentMessage = computed<ReceivedChatMessage | null>(() => {
	for (let i = visibleChatMessages.value.length - 1; i >= 0; i--) {
		const entry = visibleChatMessages.value[i];
		if (isRecent(entry)) {
			return entry;
		}
	}
	return null;
});

function updateMessageVisibility() {
	clearTimeout(expirationTimer);
	expirationTimer = undefined;
	visibilityTime.value = Date.now();
	const next = visibleChatMessages.value.find(isRecent);
	if (next) {
		expirationTimer = setTimeout(
			updateMessageVisibility,
			next.receivedAt + overlayDurationMs.value - visibilityTime.value,
		);
	}
}

// Apply duration changes to message ages, rather than restarting their countdowns.
watch(overlayDurationMs, updateMessageVisibility);

/**
 * Performs the necessary actions to enact the stickToBottom behavior.
 */
function enforceStickToBottom() {
	const div = messages.value as HTMLDivElement;
	if (!div) {
		return;
	}
	if (stickToBottom.value) {
		div.scrollTop = div.scrollHeight;
	}
}

// Soft keyboards are unreliable: an IME swallows Enter while composing, and dismissing the
// keyboard can leave the composition flag set, which used to silence every later Enter. The
// composer therefore sends from its own button too, and touch devices keep it open after a
// send — collapsing it drops focus and the keyboard, and the panel is what the next tap hits.
const TOUCH_PRIMARY_QUERY = "(hover: none) and (pointer: coarse)";

function isTouchPrimaryDevice(): boolean {
	return (
		typeof window.matchMedia === "function" && window.matchMedia(TOUCH_PRIMARY_QUERY).matches
	);
}

// Keep the emoji panel available on both pointer and touch devices so mobile users can pick
// multiple emojis directly inside the composer.
const emojiMenuAvailable = computed(() => true);

// A native fullscreen element renders only its own subtree, so the panel has to open inside
// the player while it is fullscreen or it never appears; otherwise it teleports to the body.
const emojiMenuAttach = computed(() => (appStore.fullscreen ? ".player-fullscreen" : false));

/** The underlying <input> behind the Vuetify field, for reading and restoring the caret. */
function chatInputElement(): HTMLInputElement | null {
	const root = (chatInput.value as unknown as { $el?: HTMLElement } | undefined)?.$el;
	return root?.querySelector("input") ?? null;
}

/**
 * Inserts an emoji where the caret is and puts it back afterwards. The field keeps focus,
 * so the panel never interrupts "type, Enter, send" and the mobiles keyboard does not close.
 */
function insertEmojiText(emoji: string): void {
	const input = chatInputElement();
	const isTouch = isTouchPrimaryDevice();
	const useSelection =
		input &&
		input.selectionStart !== null &&
		input.selectionEnd !== null &&
		(!isTouch || document.activeElement === input);
	const result = insertEmoji(
		inputValue.value,
		emoji,
		useSelection ? { start: input.selectionStart!, end: input.selectionEnd! } : null,
		MAX_CHAT_MESSAGE_LENGTH,
	);
	inputValue.value = result.value;
	if (!isTouch || document.activeElement === input) {
		void nextTick().then(() => {
			if (disposed || !activated.value) {
				return;
			}
			input?.setSelectionRange(result.caret, result.caret);
			if (!isTouch) {
				focusChatInput();
			}
		});
	}
}

function sendMessage(): void {
	if (isMuted.value) {
		return;
	}
	if (inputValue.value.trim() !== "") {
		roomapi.chat(inputValue.value);
	}
	inputValue.value = "";
	stickToBottom.value = true;
	if (props.docked || isTouchPrimaryDevice()) {
		composing.value = false;
		void nextTick().then(() => {
			if (!disposed && activated.value) {
				focusChatInput();
			}
		});
	} else {
		setActivated(false);
	}
}

// Mobile keyboards can deliver their "send" action as an implicit form submission instead of
// a keydown, so the composer submits too; composing still means "pick a candidate", not "send".
function onSubmit(): void {
	if (!composing.value) {
		sendMessage();
	}
}

function onInputKeyDown(e: KeyboardEvent): void {
	if (
		!activated.value ||
		disposed ||
		e.defaultPrevented ||
		composing.value ||
		e.isComposing ||
		e.keyCode === 229 ||
		e.ctrlKey ||
		e.altKey ||
		e.metaKey ||
		e.shiftKey
	) {
		return;
	}
	// Some soft keyboards report Enter as an unidentified key and only fill in keyCode.
	const submit = e.key === "Enter" || e.code === "NumpadEnter" || e.keyCode === 13;
	if (!submit && e.key !== "Escape") {
		return;
	}
	e.preventDefault();
	e.stopPropagation();
	if (e.repeat) {
		return;
	}
	if (submit) {
		sendMessage();
	} else if (props.docked) {
		chatInput.value?.blur();
		composing.value = false;
	} else {
		setActivated(false);
	}
}

function onScroll() {
	const div = messages.value as HTMLDivElement;
	if (!div) {
		return;
	}
	const distToBottom = div.scrollHeight - div.clientHeight - div.scrollTop;
	stickToBottom.value = distToBottom <= 4;
}

function forceToBottom() {
	stickToBottom.value = true;
	enforceStickToBottom();
}
</script>

<style lang="scss" scoped>
.chat {
	position: relative;
	display: flex;
	flex-direction: column;
	margin: 2px;
	padding: 2px;
	transition: background-color 0.2s ease;
	pointer-events: none;
	height: 100%;

	&.activated {
		background: rgba(var(--v-theme-background), $alpha: 0.86);
		backdrop-filter: blur(8px);
		border-radius: 8px;
		pointer-events: auto;
	}

	&.docked {
		margin: 0;
		padding: 8px 10px 10px;
		background: transparent;
		backdrop-filter: none;
		border-radius: 0;
		pointer-events: auto;
	}

	&.below-video {
		margin: 0;
		padding: 0;
		height: auto;
		pointer-events: auto;
	}

	&.below-video.activated {
		height: 100%;
		padding: 6px 12px max(8px, env(safe-area-inset-bottom));
		background: var(--card);
		border-top: 1px solid var(--line-strong);
		border-radius: 0;
		backdrop-filter: none;
		box-shadow: none;
	}

	&.below-video.activated.keyboard-open {
		padding-bottom: 8px;
	}

	@media screen and (max-width: 959px) {
		&.activated:not(.docked):not(.below-video) {
			margin: 0;
			padding: 8px 12px max(8px, env(safe-area-inset-bottom));
			background: var(--card);
			border-top: 1px solid var(--line-strong);
			border-radius: 12px 12px 0 0;
			box-shadow: 0 -8px 28px rgb(0 0 0 / 45%);
		}
	}

	&.controls-hidden:not(.activated) .manual-activate {
		visibility: hidden;
		pointer-events: none;
	}
}

.activated {
	.message {
		opacity: 1;

		&.recent {
			background: transparent;
			transition-duration: 0.2s;
		}
	}

	.messages {
		overflow-y: auto;
		pointer-events: auto;
	}
}

.chat-resize-handle {
	position: absolute;
	z-index: 6;
	display: flex;
	align-items: center;
	justify-content: center;
	opacity: 0.4;
	touch-action: none;
	transition:
		opacity 150ms ease,
		background-color 150ms ease;

	&:hover,
	&:focus-visible {
		background: color-mix(in srgb, var(--primary) 18%, transparent);
		opacity: 1;
		outline: none;
	}
}

.chat-resize-handle--width {
	top: 36px;
	bottom: 8px;
	left: 0;
	width: 12px;
	cursor: col-resize;
}

.chat-resize-handle--height {
	top: 0;
	right: 8px;
	left: 36px;
	height: 12px;
	cursor: row-resize;
}

.chat-resize-grip {
	display: block;
	border-radius: 999px;
	background: var(--line-strong);
}

.chat-resize-handle--width .chat-resize-grip {
	width: 3px;
	height: 34px;
}

.chat-resize-handle--height .chat-resize-grip {
	width: 34px;
	height: 3px;
}

@media screen and (max-width: 959px) {
	.chat-resize-handle {
		display: none;
	}
}

.chat-header {
	display: flex;
	flex-direction: row;
	align-items: center;
	gap: 6px;
	padding-bottom: 4px;
	border-bottom: 1px solid var(--line-strong);

	h4 {
		margin: 0;
		font-size: 0.9rem;
	}
}

.chat-muted {
	flex-shrink: 0;
	margin-top: 4px;
	padding: 4px 8px;
	border-radius: 6px;
	background: color-mix(in srgb, var(--warning, #f59e0b) 16%, transparent);
	color: var(--warning, #f59e0b);
	font-size: 0.78rem;
	line-height: 1.35;
}

.input-box {
	display: flex;
	align-items: center;
	gap: 4px;
	justify-self: end;
	flex-shrink: 0;
	height: 40px;

	// The row is exactly as tall as the field's control: without hiding the details area the
	// wrapper grows an empty 22px block and the field drifts above the buttons.
	.ott-field {
		flex: 1 1 auto;
		min-width: 0;
	}
	.ott-btn {
		flex: 0 0 auto;
	}
}

.grow {
	display: flex;
	flex-grow: 1;
}

.messages {
	display: flex;
	flex-direction: column;
	flex-basis: 0;
	min-height: 0;

	margin-top: 4px;

	overflow: hidden;
	overscroll-behavior: contain;
	pointer-events: none;

	align-items: baseline;
}

.manual-activate {
	position: relative;
	display: flex;
	align-self: flex-end;
	justify-self: end;
	pointer-events: auto;
}

.manual-activate-btn {
	position: relative;
	background: rgb(12 10 8 / 68%) !important;
	color: #fff !important;
	border: 1px solid rgb(255 255 255 / 14%);
}

@media (pointer: coarse) {
	.manual-activate-btn {
		min-width: 40px;
		min-height: 40px;
	}
}

.manual-activate-badge {
	position: absolute;
	top: -5px;
	right: -5px;
	min-width: 16px;
	height: 16px;
	padding: 0 4px;
	border-radius: 999px;
	background: var(--primary);
	color: var(--primary-foreground, #111);
	font-family: var(--font-mono);
	font-size: 0.62rem;
	font-weight: 700;
	line-height: 16px;
	text-align: center;
	pointer-events: none;
	box-shadow: 0 1px 4px rgb(0 0 0 / 45%);
}

.chat-empty {
	align-self: center;
	margin: 0 auto 12px;
	padding: 8px 12px;
	color: var(--muted-foreground);
	font-size: 0.875rem;
	text-align: center;
	opacity: 0.85;

	p {
		margin: 0;
	}

	.hint {
		margin-top: 4px;
		font-size: 0.75rem;
	}
}

.to-bottom {
	display: flex;
	justify-content: start;
	width: 100%;
	pointer-events: none;
	margin: 6px 0;
	position: absolute;
	bottom: 44px;
	left: 8px;
	z-index: 4;

	.ott-btn {
		pointer-events: auto;
		position: relative;
	}
}

// Transition animation
.message-enter-active,
.message-leave-active {
	transition:
		opacity 0.2s ease,
		transform 0.2s ease;
}
.message-enter-from,
.message-leave-to {
	opacity: 0;
	transform: translateX(-16px);
}
.message-move {
	transition: transform 0.2s ease;
}

.input-enter-active,
.input-leave-active {
	transition:
		opacity 0.2s ease,
		transform 0.2s ease;
}
.input-enter-from,
.input-leave-to {
	opacity: 0;
	transform: translateY(8px);
}

.quiet-reaction-bar {
	display: inline-flex;
	align-items: center;
	gap: 2px;
	padding: 4px 6px;
	border: 1px solid var(--glass-border, var(--line-strong));
	border-radius: var(--r-pill);
	background: var(--glass-bg, var(--popover));
	backdrop-filter: var(--glass-blur, blur(14px));
	box-shadow: var(--glass-shadow);
}

.quiet-reaction-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 34px;
	height: 34px;
	border: 0;
	border-radius: 50%;
	background: transparent;
	font-size: 1.05rem;
	line-height: 1;
	cursor: pointer;
	transition:
		background-color 140ms ease,
		transform 140ms ease;

	&:hover,
	&:focus-visible {
		background: color-mix(in srgb, var(--foreground) 10%, transparent);
		transform: scale(1.1);
	}
}

@media (pointer: coarse) {
	.quiet-reaction-btn {
		width: 40px;
		height: 40px;
	}
}

@media (prefers-reduced-motion: reduce) {
	.chat,
	.message-enter-active,
	.message-leave-active,
	.message-move,
	.input-enter-active,
	.input-leave-active,
	.quiet-reaction-btn {
		transition: none;
	}
}
</style>
