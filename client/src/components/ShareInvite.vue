<template>
	<div class="share-invite">
		<v-card>
			<v-card-title>
				{{ $t("share-invite.title") }}
			</v-card-title>
			<v-card-text>
				{{ $t("share-invite.text") }}
				<v-text-field
					readonly
					variant="outlined"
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
import { useStore } from "@/store";
import { useCopyFromTextbox } from "./composables";
import { inviteLink as buildInviteLink } from "@/util/room-invite";

defineProps<{ autofocus?: boolean }>();
const store = useStore();

const inviteLinkText = ref();

function getInviteLink() {
	return buildInviteLink(window.location.href, store.state.room.name, store.state.shortUrl);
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

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss"></style>
