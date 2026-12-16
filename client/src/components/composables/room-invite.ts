import { computed, onUnmounted, ref, watch, type Ref } from "vue";
import { useAppStore, useRoomStore, useToastStore } from "@/store";
import { canShareInvite, inviteLink } from "@/util/room-invite";
import { ToastStyle } from "@/models/toast";

export interface InviteCardHandle {
	selectLink(): void;
}

export interface UseRoomInviteOptions {
	hasRoomSync: Ref<boolean>;
	t: (key: string) => string;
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
			? inviteLink(window.location.href, roomStore.name, appStore.shortUrl)
			: "",
	);
	const canShare = computed(() => canShareInvite(roomLink.value));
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
		try {
			await navigator.share({ url: roomLink.value });
		} catch (error) {
			if (
				error &&
				typeof error === "object" &&
				"name" in error &&
				error.name === "AbortError"
			) {
				return;
			}
			if (attempt === inviteAttempt) {
				openInvite();
			}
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
