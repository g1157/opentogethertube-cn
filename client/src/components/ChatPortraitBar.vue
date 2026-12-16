<template>
	<button
		type="button"
		class="portrait-chat-bar"
		data-cy="chat-activate"
		:aria-label="$t('chat.open')"
		@click="emit('activate')"
	>
		<v-icon :icon="mdiCommentOutline" size="18" class="portrait-chat-icon" aria-hidden="true" />
		<span
			class="portrait-chat-preview"
			:class="{ 'is-recent': !!latestRecentMessage }"
			data-cy="portrait-chat-preview"
		>
			<template v-if="latestRecentMessage">
				<strong class="portrait-chat-sender">{{
					latestRecentMessage.message.from.name
				}}</strong>
				<span class="portrait-chat-text">{{ latestRecentMessage.message.text }}</span>
			</template>
			<span v-else class="portrait-chat-placeholder">{{
				$t("chat.portrait-bar-placeholder")
			}}</span>
		</span>
		<span
			v-if="unreadCount > 0"
			class="portrait-chat-unread"
			data-cy="chat-unread-count"
			:aria-label="$t('chat.unread-messages', { count: unreadCount })"
		>
			{{ unreadCount > 99 ? "99+" : unreadCount }}
		</span>
		<v-icon :icon="mdiChevronUp" size="18" class="portrait-chat-chevron" aria-hidden="true" />
	</button>
</template>

<script lang="ts" setup>
import { mdiChevronUp, mdiCommentOutline } from "@mdi/js";
import type { ChatMessage } from "ott-common/models/types";

export interface RecentChatEntry {
	message: ChatMessage;
}

defineProps<{
	latestRecentMessage: RecentChatEntry | null;
	unreadCount: number;
}>();

const emit = defineEmits<{
	activate: [];
}>();
</script>

<style lang="scss" scoped>
.portrait-chat-bar {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	min-height: 42px;
	padding: 6px 12px;
	border: 1px solid var(--line);
	border-radius: var(--r-md, 8px);
	background: var(--card);
	color: var(--foreground);
	font: inherit;
	font-size: 0.85rem;
	text-align: left;
	cursor: pointer;
	transition:
		border-color 0.15s ease,
		background-color 0.15s ease;

	&:hover,
	&:focus-visible {
		border-color: var(--line-strong);
		background: var(--surface-2, var(--card));
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 2px;
	}
}

.portrait-chat-icon,
.portrait-chat-chevron {
	flex: 0 0 auto;
	color: var(--muted-foreground);
}

.portrait-chat-preview {
	flex: 1 1 0;
	min-width: 0;
	display: flex;
	align-items: baseline;
	gap: 6px;
	overflow: hidden;
	white-space: nowrap;

	&.is-recent {
		color: var(--foreground);
	}
}

.portrait-chat-sender {
	flex: 0 0 auto;
	max-width: 40%;
	overflow: hidden;
	text-overflow: ellipsis;
	font-weight: 600;
}

.portrait-chat-text {
	flex: 1 1 0;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
}

.portrait-chat-placeholder {
	overflow: hidden;
	text-overflow: ellipsis;
	color: var(--muted-foreground);
}

.portrait-chat-unread {
	flex: 0 0 auto;
	min-width: 20px;
	padding: 0 6px;
	border-radius: 999px;
	background: var(--primary);
	color: var(--primary-foreground, #fff);
	font-family: var(--font-mono);
	font-size: 0.72rem;
	font-weight: 600;
	line-height: 20px;
	text-align: center;
}
</style>
