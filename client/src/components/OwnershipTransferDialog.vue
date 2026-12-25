<template>
	<UiDialog
		:model-value="dialogOpen"
		max-width="480"
		:persistent="true"
		:no-click-animation="true"
		class="ownership-transfer-dialog"
	>
		<UiCard v-if="incomingOffer" data-cy="ownership-transfer-offer">
			<UiCardTitle>{{ $t("ownership-transfer.offer-title") }}</UiCardTitle>
			<UiCardText>
				<p>
					{{ $t("ownership-transfer.offer-text", { name: incomingOffer.from.name }) }}
				</p>
				<p class="hint">{{ $t("ownership-transfer.offer-warning") }}</p>
				<p class="countdown" data-cy="ownership-transfer-countdown">
					{{ $t("ownership-transfer.expires-in", { seconds: remainingSeconds }) }}
				</p>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton variant="text" @click="declineOffer" data-cy="ownership-transfer-decline">
					{{ $t("ownership-transfer.decline") }}
				</UiButton>
				<UiButton
					color="primary"
					variant="flat"
					@click="acceptOffer"
					data-cy="ownership-transfer-accept"
				>
					{{ $t("ownership-transfer.accept") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
		<UiCard v-else-if="outgoingOffer" data-cy="ownership-transfer-waiting">
			<UiCardTitle>
				{{
					$t("ownership-transfer.waiting-title", {
						name: outgoingOffer.to?.name ?? "",
					})
				}}
			</UiCardTitle>
			<UiCardText>
				<p>{{ $t("ownership-transfer.waiting-text") }}</p>
				<p class="countdown" data-cy="ownership-transfer-countdown">
					{{ $t("ownership-transfer.expires-in", { seconds: remainingSeconds }) }}
				</p>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton variant="text" @click="cancelOffer" data-cy="ownership-transfer-cancel">
					{{ $t("ownership-transfer.cancel-offer") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
		<UiCard v-else-if="confirmTarget" data-cy="ownership-transfer-confirm">
			<UiCardTitle>
				{{
					$t("ownership-transfer.confirm-title", {
						name: confirmTarget.name,
					})
				}}
			</UiCardTitle>
			<UiCardText>
				<p>{{ $t("ownership-transfer.confirm-text") }}</p>
			</UiCardText>
			<UiCardActions>
				<UiSpacer />
				<UiButton
					variant="text"
					@click="confirmTarget = null"
					data-cy="ownership-transfer-confirm-cancel"
				>
					{{ $t("ownership-transfer.cancel") }}
				</UiButton>
				<UiButton
					color="primary"
					variant="flat"
					@click="sendOffer"
					data-cy="ownership-transfer-send"
				>
					{{ $t("ownership-transfer.confirm-action") }}
				</UiButton>
			</UiCardActions>
		</UiCard>
	</UiDialog>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ServerMessage, ServerMessageOwnershipTransfer } from "ott-common/models/messages";
import { Role, type RoomUserInfo } from "ott-common/models/types";
import { ToastStyle } from "@/models/toast";
import { useConnection } from "@/plugins/connection";
import { useToastStore, useUsersStore } from "@/store";
import { useRoomApi } from "@/util/roomapi";

const { t } = useI18n();
const connection = useConnection();
const roomapi = useRoomApi(connection);
const usersStore = useUsersStore();
const toastStore = useToastStore();

const confirmTarget = ref<RoomUserInfo | null>(null);
const incomingOffer = ref<ServerMessageOwnershipTransfer | null>(null);
const outgoingOffer = ref<ServerMessageOwnershipTransfer | null>(null);

const dialogOpen = computed(
	() =>
		confirmTarget.value !== null ||
		incomingOffer.value !== null ||
		outgoingOffer.value !== null,
);
const activeOffer = computed(() => incomingOffer.value ?? outgoingOffer.value);
const now = ref(Date.now());
let countdownTimer: ReturnType<typeof setInterval> | undefined;

const remainingSeconds = computed(() => {
	const expiresAt = activeOffer.value?.expiresAt;
	if (expiresAt === undefined) {
		return 0;
	}
	return Math.max(0, Math.ceil((expiresAt - now.value) / 1000));
});

function stopCountdown(): void {
	if (countdownTimer !== undefined) {
		clearInterval(countdownTimer);
		countdownTimer = undefined;
	}
}

function startCountdown(): void {
	now.value = Date.now();
	if (countdownTimer !== undefined) {
		return;
	}
	countdownTimer = setInterval(() => {
		now.value = Date.now();
	}, 500);
}

function clearDialogs(): void {
	confirmTarget.value = null;
	incomingOffer.value = null;
	outgoingOffer.value = null;
	stopCountdown();
}

watch(
	() => incomingOffer.value !== null || outgoingOffer.value !== null,
	active => {
		if (active) {
			startCountdown();
		} else {
			stopCountdown();
		}
	},
);

function toast(content: string, style: ToastStyle = ToastStyle.Neutral): void {
	toastStore.addToast({ content, style, duration: 5000 });
}

function onOwnershipTransfer(message: ServerMessage): void {
	if (message.action !== "ownership-transfer") {
		return;
	}
	const msg = message as ServerMessageOwnershipTransfer;
	const selfId = usersStore.you.id;

	if (msg.state === "offered") {
		if (msg.to?.id === selfId) {
			outgoingOffer.value = null;
			confirmTarget.value = null;
			incomingOffer.value = msg;
		} else if (msg.from.id === selfId) {
			confirmTarget.value = null;
			incomingOffer.value = null;
			outgoingOffer.value = msg;
		}
		return;
	}

	const involved = msg.from.id === selfId || msg.to?.id === selfId;
	if (!involved) {
		return;
	}

	if (msg.state === "accepted") {
		clearDialogs();
		if (msg.to?.id === selfId) {
			toast(t("ownership-transfer.accepted-you"), ToastStyle.Success);
		} else {
			toast(
				t("ownership-transfer.accepted", { name: msg.to?.name ?? "" }),
				ToastStyle.Success,
			);
		}
	} else if (msg.state === "declined") {
		if (msg.to?.id === selfId) {
			incomingOffer.value = null;
			stopCountdown();
		} else {
			clearDialogs();
			toast(t("ownership-transfer.declined", { name: msg.to?.name ?? "" }));
		}
	} else if (msg.state === "cancelled") {
		if (msg.to?.id === selfId) {
			clearDialogs();
			toast(t("ownership-transfer.cancelled"));
		} else {
			clearDialogs();
		}
	} else if (msg.state === "expired") {
		clearDialogs();
		toast(t("ownership-transfer.expired"));
	}
}

onMounted(() => {
	connection.addMessageHandler("ownership-transfer", onOwnershipTransfer);
});

onUnmounted(() => {
	connection.removeMessageHandler("ownership-transfer", onOwnershipTransfer);
	stopCountdown();
});

/** Open the confirmation dialog for an ownership transfer target. */
function offer(target: RoomUserInfo): void {
	if (usersStore.self?.role !== Role.Owner) {
		return;
	}
	confirmTarget.value = target;
}

function sendOffer(): void {
	const target = confirmTarget.value;
	if (!target) {
		return;
	}
	confirmTarget.value = null;
	roomapi.transferOwnership("offer", target.id);
}

function cancelOffer(): void {
	roomapi.transferOwnership("cancel");
}

function acceptOffer(): void {
	roomapi.transferOwnership("accept");
}

function declineOffer(): void {
	roomapi.transferOwnership("decline");
}

defineExpose({ offer });
</script>

<style lang="scss" scoped>
.ownership-transfer-dialog {
	.hint {
		margin-top: 8px;
		color: var(--muted-foreground);
		font-size: 0.82rem;
	}

	.countdown {
		margin-top: 10px;
		color: var(--primary);
		font-family: var(--font-mono);
		font-size: 0.85rem;
	}
}
</style>
