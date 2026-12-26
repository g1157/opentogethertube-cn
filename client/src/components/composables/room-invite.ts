import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import { useAppStore, useRoomStore, useToastStore } from "@/store";
import {
	canShareInviteData,
	configuredPublicOrigin,
	inviteLink,
	shareInviteLink,
	type InviteShareData,
} from "@/util/room-invite";
import { ToastStyle } from "@/models/toast";

export interface InviteCardHandle {
	selectLink(): void;
}

export interface UseRoomInviteOptions {
	hasRoomSync: Ref<boolean>;
	t: (key: string, params?: Record<string, unknown>) => string;
	inviteCard: Ref<InviteCardHandle | null>;
}

export function useRoomInvite(options: UseRoomInviteOptions) {
	const appStore = useAppStore();
	const roomStore = useRoomStore();
	const toastStore = useToastStore();
	const { hasRoomSync, t, inviteCard } = options;

	const showInvite = ref(false);
	const roomLink = computed(() =>
		hasRoomSync.value && roomStore.name
			? inviteLink(
					window.location.href,
					roomStore.name,
					appStore.shortUrl,
					configuredPublicOrigin(),
				)
			: "",
	);
	const shareData = computed<InviteShareData>(() => {
		const roomTitle = roomStore.title.trim();
		return {
			title: roomTitle
				? t("share-invite.share-title", { title: roomTitle })
				: t("share-invite.share-title-generic"),
			text: roomTitle
				? t("share-invite.share-text", { title: roomTitle })
				: t("share-invite.share-text-generic"),
			url: roomLink.value,
		};
	});
	const canShare = computed(() => canShareInviteData(shareData.value));
	const headerInviteCopied = ref(false);
	let headerInviteTimer: ReturnType<typeof setTimeout> | undefined;
	let inviteAttempt = 0;

	function resetInvite() {
		inviteAttempt++;
		clearTimeout(headerInviteTimer);
		headerInviteCopied.value = false;
		showInvite.value = false;
	}

	watch(roomLink, resetInvite, { flush: "sync" });
	onUnmounted(resetInvite);

	function openInvite() {
		if (roomLink.value) {
			showInvite.value = true;
			inviteCard.value?.selectLink();
		}
	}

	async function shareRoom() {
		if (!canShare.value) {
			openInvite();
			return;
		}
		const attempt = ++inviteAttempt;
		const outcome = await shareInviteLink(shareData.value);
		if (outcome === "shared" || outcome === "aborted") {
			return;
		}
		if (attempt === inviteAttempt) {
			openInvite();
		}
	}

	async function copyRoomInvite() {
		if (!roomLink.value) {
			return;
		}
		const attempt = ++inviteAttempt;
		try {
			await navigator.clipboard.writeText(roomLink.value);
		} catch {
			if (attempt === inviteAttempt) {
				openInvite();
			}
			return;
		}
		if (attempt !== inviteAttempt) {
			return;
		}
		headerInviteCopied.value = true;
		clearTimeout(headerInviteTimer);
		headerInviteTimer = setTimeout(() => {
			headerInviteCopied.value = false;
		}, 2000);
		toastStore.addToast({
			style: ToastStyle.Success,
			content: t("share-invite.copied"),
			duration: 3000,
		});
	}

	return {
		showInvite,
		roomLink,
		canShare,
		headerInviteCopied,
		openInvite,
		shareRoom,
		copyRoomInvite,
	};
}
