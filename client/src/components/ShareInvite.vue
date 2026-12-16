<template>
	<div class="share-invite">
		<v-card class="invite-card">
			<v-card-title>
				{{ $t("share-invite.title") }}
			</v-card-title>
			<v-card-text>
				<span v-if="!appStore.fullscreen">{{ $t("share-invite.text") }}</span>
				<v-text-field
					readonly
					variant="outlined"
					hide-details="auto"
					:class="copySuccess ? 'text-success' : ''"
					ref="inviteLinkText"
					:autofocus="autofocus"
					:value="inviteLink"
					:title="inviteLink"
					:aria-label="$t('share-invite.title')"
					:append-icon="mdiClipboardOutline"
					:messages="copySuccess ? $t('share-invite.copied') : ''"
					:error-messages="copyError ? $t('share-invite.copy-failed') : ''"
					@focus="onFocusHighlightText"
					@click:control="onFocusHighlightText"
					@click:append="copyInviteLink"
					data-cy="share-invite-link"
				/>
			</v-card-text>
			<slot></slot>
		</v-card>
	</div>
</template>

<script lang="ts" setup>
import { mdiClipboardOutline } from "@mdi/js";
import { ref, computed } from "vue";
import { useRoomStore, useAppStore } from "@/store";
import { useCopyFromTextbox } from "./composables";
import { inviteLink as buildInviteLink } from "@/util/room-invite";

defineProps<{ autofocus?: boolean }>();
const roomStore = useRoomStore();
const appStore = useAppStore();

const inviteLinkText = ref();

function selectLink() {
	const input = inviteLinkText.value?.$el?.querySelector("input");
	input?.focus({ preventScroll: true });
	input?.select();
}
defineExpose({ selectLink });

function getInviteLink() {
	return buildInviteLink(window.location.href, roomStore.name, appStore.shortUrl);
}
const inviteLink = computed(getInviteLink);

function onFocusHighlightText(e) {
	// Events can bubble from elements that are not the text input.
	if (typeof e.target?.select === "function") {
		e.target.select();
	}
}

const {
	copy: copyInviteLink,
	copySuccess,
	copyError,
} = useCopyFromTextbox(inviteLink, inviteLinkText);
</script>

<style scoped lang="scss">
.invite-card {
	border: 1px solid var(--line-strong);
	border-radius: var(--r-lg);

	:deep(.v-input__append [role="button"]) {
		width: 44px;
		height: 44px;
		padding: 10px;
	}
}

:global(.player-fullscreen .room-invite-dialog .invite-card) {
	background: color-mix(in srgb, var(--card) 85%, transparent);
}

@media (max-height: 400px), (max-width: 400px) {
	.invite-card {
		.v-card-text {
			padding: 4px 14px;
		}
		.v-card-title {
			font-size: 1rem;
		}
	}
}
</style>
