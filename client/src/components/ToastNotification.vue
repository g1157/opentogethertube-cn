<template>
	<v-sheet :color="color" class="toast" elevation="12" aria-live="polite">
		<v-icon class="toast-icon" v-if="!!icon" :icon="icon" />
		<span class="toast-content">
			<ProcessedText :text="toast.content" :show-add-queue-tooltip="false" />
		</span>
		<div
			class="bar"
			v-if="!persistent"
			:style="{ 'animation-duration': `${toast.duration}ms` }"
		></div>
		<div class="toast-actions">
			<v-btn variant="text" v-if="undoable && !isEdgePreview" @click="undo">
				{{ $t("common.undo") }}
			</v-btn>
			<v-btn
				variant="text"
				@click="close"
				size="x-small"
				icon
				:aria-label="$t('common.close')"
			>
				<v-icon :icon="mdiClose" />
			</v-btn>
		</div>
	</v-sheet>
</template>

<script lang="ts" setup>
import { isEdgePreview } from "@/edge-preview";
import { mdiClose, mdiCheckBold, mdiAlertCircle } from "@mdi/js";
import { ref, toRefs, onMounted, onUnmounted, watch, type Ref, computed } from "vue";
import { type Toast, ToastStyle } from "@/models/toast";
import { RoomRequestType } from "ott-common/models/messages";
import { API } from "@/common-http";
import toasts from "@/util/toast";
import { useRoomStore } from "@/store";
import ProcessedText from "./ProcessedText.vue";
import axios from "axios";
import { serverErrorMessage } from "@/util/server-error";

const props = defineProps<{ toast: Toast; number?: number; persistent?: boolean }>();

const { toast } = toRefs(props);
const roomStore = useRoomStore();
const closeTimeoutId: Ref<ReturnType<typeof setTimeout> | null> = ref(null);

function clearCloseTimer() {
	if (closeTimeoutId.value) {
		clearTimeout(closeTimeoutId.value);
		closeTimeoutId.value = null;
	}
}

function scheduleAutoClose() {
	clearCloseTimer();
	// The review view holds notices open until they are closed on purpose.
	if (!props.persistent && toast.value.duration) {
		closeTimeoutId.value = setTimeout(() => {
			close();
		}, toast.value.duration);
	}
}

onMounted(() => {
	scheduleAutoClose();
});

watch(
	() => props.persistent,
	(persistent, wasPersistent) => {
		// Notices that mounted while the review view was expanded never armed a timer.
		// Start their countdown once the stack collapses back to normal mode.
		if (wasPersistent && !persistent && closeTimeoutId.value === null) {
			scheduleAutoClose();
		}
	},
);

onUnmounted(() => {
	clearCloseTimer();
});

const color = computed(() => {
	if (toast.value.style === ToastStyle.Success) {
		return "success";
	} else if (toast.value.style === ToastStyle.Error) {
		return "error";
	} else if (toast.value.style === ToastStyle.Important) {
		return "warning";
	}
	return undefined;
});

const icon = computed(() => {
	if (toast.value.style === ToastStyle.Success) {
		return mdiCheckBold;
	} else if (toast.value.style === ToastStyle.Error) {
		return mdiAlertCircle;
	}
	return undefined;
});

const undoable = computed(() => {
	if (!toast.value.event) {
		return false;
	}
	const eventType = toast.value.event.request.type;
	return (
		eventType === RoomRequestType.SeekRequest ||
		eventType === RoomRequestType.SkipRequest ||
		eventType === RoomRequestType.AddRequest ||
		eventType === RoomRequestType.RemoveRequest
	);
});

async function undo() {
	try {
		await API.post(`/room/${roomStore.name}/undo`, {
			data: { event: toast.value.event },
		});
		close();
	} catch (err) {
		console.error("Failed to undo the room event", err);
		toasts.add({
			style: ToastStyle.Error,
			content: serverErrorMessage(
				axios.isAxiosError(err) ? err.response?.data?.error : undefined,
			),
			duration: 4000,
		});
	}
}

function close() {
	toasts.remove(toast.value.id);
}
</script>

<style lang="scss" scoped>
$toast-height: 48px; // $snackbar-wrapper-min-height;
$toast-height-multiline: 68px; // vuetify.$snackbar-multi-line-wrapper-min-height;
$toast-min-width: 344px; // $snackbar-wrapper-min-width;
$toast-max-width: 672px; // $snackbar-wrapper-max-width;
$toast-margin: 8px; // vuetify.$snackbar-wrapper-margin;
$toast-padding: 0; // vuetify.$snackbar-wrapper-padding;
$toast-content-padding: 14px 16px;

@keyframes toast_timer {
	0% {
		transform: scaleX(1);
	}
	100% {
		transform: scaleX(0);
	}
}

.toast {
	position: relative;
	display: inline-flex;
	min-height: $toast-height;
	margin: $toast-margin;
	padding: $toast-padding;
	min-width: $toast-min-width;
	max-width: $toast-max-width;
	align-items: center;
	border-radius: 4px;

	.toast-icon {
		margin-left: 10px;
	}

	.toast-content {
		padding: $toast-content-padding;
	}

	.toast-actions {
		display: flex;
		align-items: center;
		margin-left: auto;
	}

	.bar {
		display: block;
		position: absolute;
		width: 100%;
		background: white;
		height: 4px;
		right: 0;
		bottom: 0;
		transform-origin: right center;
		will-change: transform;

		animation-name: toast_timer;
		animation-timing-function: linear;
		animation-fill-mode: forwards;
	}
}

// Phones: the 344px minimum is a 360px screen's whole width, and the room notices
// ("X added a video", "skipped 30s") are long enough to wrap — so a single toast used
// to cover a third of the picture. Keep the card compact and let it sit against the
// screen edge instead. A coarse pointer catches the landscape case as well, where the
// viewport is wider than the phone breakpoint but the screen is still a phone's.
@media (max-width: 800px), (pointer: coarse) {
	.toast {
		min-width: 0;
		max-width: calc(100vw - 12px);
		min-height: 0;
		margin: 3px 6px;
		font-size: 0.82rem;

		.toast-icon {
			margin-left: 8px;
		}

		.toast-content {
			padding: 7px 10px;
			line-height: 1.3;
		}

		.toast-actions .v-btn {
			min-width: 0;
			height: 28px;
			width: 28px;
		}

		.bar {
			height: 2px;
		}
	}
}
</style>
