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
					density="compact"
					:class="copySuccess ? 'text-success' : ''"
					ref="inviteLinkText"
					:model-value="inviteLink"
					:title="inviteLink"
					:aria-label="$t('share-invite.title')"
					:append-icon="copySuccess ? mdiCheck : mdiClipboardOutline"
					:messages="copySuccess ? $t('share-invite.copied') : ''"
					:error-messages="copyError ? $t('share-invite.copy-failed') : ''"
					@focus="onFocusHighlightText"
					@click:control="onFocusHighlightText"
					@click:append="copyInviteLink"
					data-cy="share-invite-link"
				/>
			</v-card-text>
		</v-card>
	</div>
</template>

<script lang="ts" setup>
import { mdiCheck, mdiClipboardOutline } from "@mdi/js";
import { ref, computed } from "vue";
import { useRoute } from "vue-router";
import { useStore } from "@/store";
import { useCopyFromTextbox } from "./composables";

function buildInviteLink(
	currentLocation: string,
	roomName: string,
	shortUrl: string | undefined,
): string {
	if (shortUrl !== undefined) {
		return `https://${shortUrl}/${encodeURIComponent(roomName)}`;
	}
	return currentLocation.split("?")[0];
}

const store = useStore();
const route = useRoute();

const inviteLinkText = ref();

const inviteLink = computed(() => {
	// Depend on route.fullPath so navigating between rooms refreshes the URL.
	void route.fullPath;
	return buildInviteLink(window.location.href, store.state.room.name, store.state.shortUrl);
});

function onFocusHighlightText(e: Event) {
	// Events can bubble from elements that are not the text input.
	const target = e.target as HTMLInputElement | null;
	if (typeof target?.select === "function") {
		target.select();
	}
}

const {
	copy: copyInviteLink,
	copySuccess,
	copyError,
} = useCopyFromTextbox(inviteLink, inviteLinkText);
</script>
