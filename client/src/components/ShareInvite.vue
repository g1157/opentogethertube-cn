<template>
	<div class="share-invite">
		<UiCard class="invite-card">
			<UiCardTitle>
				{{ $t("share-invite.title") }}
			</UiCardTitle>
			<UiCardText>
				<span v-if="!appStore.fullscreen">{{ $t("share-invite.text") }}</span>
				<UiInput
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
				<UiButton
					v-if="canShare"
					block
					variant="tonal"
					color="primary"
					class="mt-3"
					:prepend-icon="mdiShareVariant"
					:loading="sharing"
					data-cy="share-invite-system"
					@click="shareInvite"
				>
					{{ $t("share-invite.share") }}
				</UiButton>
				<p v-if="shareError" class="share-error" role="alert">
					{{ $t("share-invite.share-failed") }}
				</p>
			</UiCardText>
			<slot></slot>
		</UiCard>
	</div>
</template>

<script lang="ts" setup>
import { mdiClipboardOutline, mdiShareVariant } from "@mdi/js";
import { ref, computed } from "vue";
import { useI18n } from "vue-i18n";
import { useRoomStore, useAppStore } from "@/store";
import { useCopyFromTextbox } from "./composables";
import {
	canShareInviteData,
	configuredPublicOrigin,
	inviteLink as buildInviteLink,
	shareInviteLink,
	type InviteShareData,
} from "@/util/room-invite";

defineProps<{ autofocus?: boolean }>();
const roomStore = useRoomStore();
const appStore = useAppStore();
const { t } = useI18n();

const inviteLinkText = ref();

function selectLink() {
	const input = inviteLinkText.value?.$el?.querySelector("input");
	input?.focus({ preventScroll: true });
	input?.select();
}
defineExpose({ selectLink });

function getInviteLink() {
	return buildInviteLink(
		window.location.href,
		roomStore.name,
		appStore.shortUrl,
		configuredPublicOrigin(),
	);
}
const inviteLink = computed(getInviteLink);

const shareData = computed<InviteShareData>(() => {
	const roomTitle = roomStore.title.trim();
	return {
		title: roomTitle
			? t("share-invite.share-title", { title: roomTitle })
			: t("share-invite.share-title-generic"),
		text: roomTitle
			? t("share-invite.share-text", { title: roomTitle })
			: t("share-invite.share-text-generic"),
		url: inviteLink.value,
	};
});
const canShare = computed(() => canShareInviteData(shareData.value));
const sharing = ref(false);
const shareError = ref(false);

async function shareInvite() {
	if (sharing.value) {
		return;
	}
	shareError.value = false;
	sharing.value = true;
	try {
		const outcome = await shareInviteLink(shareData.value);
		if (outcome === "failed" || outcome === "unsupported") {
			shareError.value = true;
		}
	} finally {
		sharing.value = false;
	}
}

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

	:deep(.ott-input-append [role="button"]) {
		width: 44px;
		height: 44px;
		padding: 10px;
	}
}

.share-error {
	margin: 8px 0 0;
	color: rgb(var(--v-theme-error));
	font-size: 0.875rem;
}

:global(.player-fullscreen .room-invite-dialog .invite-card) {
	background: color-mix(in srgb, var(--card) 85%, transparent);
}

@media (max-height: 400px), (max-width: 400px) {
	.invite-card {
		.ott-card-text {
			padding: 4px 14px;
		}
		.ott-card-title {
			font-size: 1rem;
		}
	}
}
</style>
