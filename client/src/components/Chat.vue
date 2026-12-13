<template>
	<div
		:class="{
			'chat': true,
			'activated': activated,
			'docked': docked,
			'controls-hidden': !controlsVisible,
		}"
	>
		<div class="chat-header" v-if="activated && !docked">
			<v-btn
				icon
				size="x-small"
				variant="text"
				@click="setActivated(false)"
				data-cy="chat-deactivate"
				:aria-label="$t('chat.close')"
			>
				<v-icon :icon="mdiChevronDown" />
			</v-btn>
			<h4>{{ $t("chat.title") }}</h4>
		</div>
		<!-- A log region announces new messages to screen readers, but only while chat is
		     open: the floating overlay fires on every message of a busy room. -->
		<div
			ref="messages"
			@scroll="onScroll"
			class="messages grow"
			role="log"
			:aria-label="$t('chat.title')"
			:aria-live="activated ? 'polite' : 'off'"
			aria-relevant="additions"
		>
			<div class="grow"><!-- Spacer --></div>
			<div v-if="activated && chatMessages.length === 0" class="chat-empty">
				<p>{{ $t("chat.empty") }}</p>
				<p class="hint">{{ $t("chat.empty-hint") }}</p>
			</div>
			<transition-group name="message">
				<ChatMsg
					v-for="entry in chatMessages"
					:key="entry.id"
					:msg="entry.message"
					:recent="isRecent(entry)"
					@link-click="emit('link-click', $event)"
				/>
			</transition-group>
		</div>
		<div v-if="!stickToBottom" class="to-bottom">
			<v-btn
				size="x-small"
				icon
				color="surface"
				variant="elevated"
				:aria-label="$t('chat.to-bottom')"
				@click="forceToBottom"
			>
				<v-icon :icon="mdiChevronDoubleDown" />
				<span v-if="unreadCount > 0" class="unread-badge">{{
					unreadCount > 99 ? "99+" : unreadCount
				}}</span>
			</v-btn>
		</div>
		<Transition name="input" @after-enter="enforceStickToBottom">
			<form class="input-box" v-if="activated" @submit.prevent="onSubmit">
				<v-menu
					v-if="emojiMenuAvailable"
					location="top"
					:offset="6"
					:close-on-content-click="false"
					:attach="emojiMenuAttach"
				>
					<template #activator="{ props: activatorProps }">
						<v-btn
							v-bind="activatorProps"
							icon
							size="small"
							variant="text"
							:aria-label="$t('chat.emoji.open')"
							data-cy="chat-emoji"
						>
							<v-icon :icon="mdiEmoticonHappyOutline" />
						</v-btn>
					</template>
					<ChatEmojiPanel @select="insertEmojiText" />
				</v-menu>
				<v-text-field
					variant="solo"
					density="compact"
					single-line
					hide-details
					:maxlength="MAX_CHAT_MESSAGE_LENGTH"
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
				<v-btn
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
					<v-icon :icon="mdiSend" />
				</v-btn>
			</form>
		</Transition>
		<div class="manual-activate" v-if="!activated && !docked">
			<v-btn
				variant="flat"
				icon
				size="x-small"
				class="manual-activate-btn"
				@click="setActivated(true)"
				data-cy="chat-activate"
				:aria-label="$t('chat.open')"
			>
				<v-icon :icon="mdiCommentOutline" />
				<span v-if="unreadCount > 0" class="unread-badge" data-cy="chat-unread">{{
					unreadCount > 99 ? "99+" : unreadCount
				}}</span>
			</v-btn>
		</div>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiChevronDown,
	mdiChevronDoubleDown,
	mdiCommentOutline,
	mdiEmoticonHappyOutline,
	mdiSend,
} from "@mdi/js";
import { computed, ref, type Ref, nextTick, onMounted, onUnmounted, watch } from "vue";
import type { ChatMessage } from "ott-common/models/types";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import type { ServerMessageChat } from "ott-common/models/messages";
import { useSfx } from "@/plugins/sfx";
import { useStore } from "@/store";
import { insertEmoji } from "@/util/chat-emoji";
import ChatEmojiPanel from "./ChatEmojiPanel.vue";
import ChatMsg from "./ChatMsg.vue";
import { MAX_CHAT_MESSAGE_LENGTH } from "ott-common/constants";

const props = withDefaults(
	defineProps<{ controlsVisible?: boolean; draft?: string; docked?: boolean }>(),
	{
		controlsVisible: true,
		docked: false,
	},
);
const emit = defineEmits(["link-click", "activation-change", "update:draft"]);

const connection = useConnection();
const roomapi = useRoomApi(connection);
const store = useStore();
const overlayDurationMs = computed(() => store.state.settings.chatOverlaySeconds * 1000);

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
const canSend = computed(() => inputValue.value.trim() !== "");
const stickToBottom = ref(true);
/**
 * When chat is activated, all messages are shown. and the
 * user can scroll through message history, type in chat, etc.
 * When chat is NOT activated, when messages are received,
 * they appear for the configured duration, measured from receipt.
 */
const activated = ref(props.docked);
const unreadCount = ref(0);
interface ReceivedChatMessage {
	id: number;
	message: ChatMessage;
	receivedAt: number;
}
// Expiring the overlay never removes messages from the expanded chat history.
const chatMessages = ref<ReceivedChatMessage[]>([]);
const visibilityTime = ref(Date.now());
let nextMessageId = 0;
let expirationTimer: ReturnType<typeof setTimeout> | undefined;
const messages = ref();
const chatInput: Ref<HTMLInputElement | undefined> = ref();
let focusRequest = 0;
let disposed = false;

onMounted(() => {
	connection.addMessageHandler("chat", onChatReceived);
});

onUnmounted(() => {
	disposed = true;
	focusRequest++;
	connection.removeMessageHandler("chat", onChatReceived);
	clearTimeout(expirationTimer);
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
		if (docked && !activated.value) {
			setActivated(true);
		}
	},
);

function activateAndFocus(): void {
	setActivated(true);
	const request = focusRequest;
	void nextTick().then(() => {
		if (!disposed && activated.value && request === focusRequest) {
			chatInput.value?.focus();
		}
	});
}

defineExpose({ setActivated, activateAndFocus, activated });

const sfx = useSfx();
// Keep the rendered history bounded: an all-day watch party would otherwise grow
// the transition-group DOM without limit and degrade scrolling and re-renders.
const MAX_CHAT_MESSAGES = 200;
function onChatReceived(msg: ServerMessageChat): void {
	chatMessages.value.push({ id: nextMessageId++, message: msg, receivedAt: Date.now() });
	if (chatMessages.value.length > MAX_CHAT_MESSAGES) {
		chatMessages.value.splice(0, chatMessages.value.length - MAX_CHAT_MESSAGES);
	}
	if (!activated.value || !stickToBottom.value) {
		unreadCount.value++;
	}
	updateMessageVisibility();
	nextTick(enforceStickToBottom);
	if (store.state.settings.sfxEnabled) {
		void sfx.play("pop");
	}
}

function isRecent(entry: ReceivedChatMessage): boolean {
	return (
		overlayDurationMs.value > 0 &&
		entry.receivedAt + overlayDurationMs.value > visibilityTime.value
	);
}

function updateMessageVisibility() {
	clearTimeout(expirationTimer);
	expirationTimer = undefined;
	visibilityTime.value = Date.now();
	const next = chatMessages.value.find(isRecent);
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

// Mobile keyboards carry their own emoji, so the panel is for pointer devices; it stays
// available whenever the composer is open.
const emojiMenuAvailable = computed(() => !isTouchPrimaryDevice());

// A native fullscreen element renders only its own subtree, so the panel has to open inside
// the player while it is fullscreen or it never appears; otherwise it teleports to the body.
const emojiMenuAttach = computed(() => (store.state.fullscreen ? ".player-fullscreen" : false));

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
	const result = insertEmoji(
		inputValue.value,
		emoji,
		input && input.selectionStart !== null && input.selectionEnd !== null
			? { start: input.selectionStart, end: input.selectionEnd }
			: null,
		MAX_CHAT_MESSAGE_LENGTH,
	);
	inputValue.value = result.value;
	void nextTick().then(() => {
		if (disposed || !activated.value) {
			return;
		}
		input?.setSelectionRange(result.caret, result.caret);
		chatInput.value?.focus();
	});
}

function sendMessage(): void {
	if (inputValue.value.trim() !== "") {
		roomapi.chat(inputValue.value);
	}
	inputValue.value = "";
	stickToBottom.value = true;
	unreadCount.value = 0;
	if (props.docked || isTouchPrimaryDevice()) {
		composing.value = false;
		void nextTick().then(() => {
			if (!disposed && activated.value) {
				chatInput.value?.focus();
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
	if (stickToBottom.value && activated.value) {
		unreadCount.value = 0;
	}
}

function forceToBottom() {
	stickToBottom.value = true;
	unreadCount.value = 0;
	enforceStickToBottom();
}

watch(
	[() => chatMessages.value.length, activated],
	() => {
		if (stickToBottom.value) {
			void nextTick(enforceStickToBottom);
		}
	},
	{ flush: "post" },
);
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

	@media screen and (max-width: 959px) {
		&.activated:not(.docked) {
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

.input-box {
	display: flex;
	align-items: center;
	gap: 4px;
	justify-self: end;
	flex-shrink: 1;
	height: 40px;

	// The row is exactly as tall as the field's control: without hiding the details area the
	// wrapper grows an empty 22px block and the field drifts above the buttons.
	.v-text-field {
		flex: 1 1 auto;
		min-width: 0;
	}
	.v-btn {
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

	margin-top: 4px;

	overflow: hidden;
	pointer-events: none;

	align-items: baseline;
}

.manual-activate {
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

.unread-badge {
	position: absolute;
	top: -5px;
	right: -5px;
	min-width: 16px;
	height: 16px;
	padding: 0 4px;
	border-radius: 999px;
	background: var(--primary);
	color: var(--primary-foreground);
	font-family: var(--font-mono);
	font-size: 0.62rem;
	font-weight: 700;
	line-height: 16px;
	text-align: center;
	pointer-events: none;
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

	.v-btn {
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

@media (prefers-reduced-motion: reduce) {
	.chat,
	.message-enter-active,
	.message-leave-active,
	.message-move,
	.input-enter-active,
	.input-leave-active {
		transition: none;
	}
}
</style>
