<template>
	<UiSheet
		:color="color"
		class="toast"
		:class="{ 'is-paused': paused }"
		elevation="12"
		@mouseenter="pauseAutoClose"
		@mouseleave="resumeAutoClose"
		@focusin="pauseAutoClose"
		@focusout="resumeAutoClose"
	>
		<UiIcon class="toast-icon" v-if="!!icon" :icon="icon" />
		<span class="toast-content">
			<ProcessedText :text="toast.content" :show-add-queue-tooltip="false" />
		</span>
		<div
			class="bar"
			v-if="!persistent"
			:style="{ 'animation-duration': `${toast.duration}ms` }"
		></div>
		<div class="toast-actions">
			<UiButton variant="text" v-if="undoable && !isEdgePreview" @click="undo">
				{{ $t("common.undo") }}
			</UiButton>
			<UiButton
				variant="text"
				@click="close"
				size="x-small"
				icon
				:aria-label="$t('common.close')"
			>
				<UiIcon :icon="mdiClose" />
			</UiButton>
		</div>
	</UiSheet>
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
const remainingMs = ref(0);
const startedAt = ref(0);
const paused = ref(false);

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
		if (remainingMs.value <= 0) {
			remainingMs.value = toast.value.duration;
		}
		startedAt.value = Date.now();
		closeTimeoutId.value = setTimeout(() => {
			close();
		}, remainingMs.value);
	}
}

function pauseAutoClose() {
	if (closeTimeoutId.value === null) {
		return;
	}
	clearCloseTimer();
	remainingMs.value = Math.max(0, remainingMs.value - (Date.now() - startedAt.value));
	paused.value = true;
}

function resumeAutoClose() {
	if (!paused.value) {
		return;
	}
	paused.value = false;
	if (!props.persistent && toast.value.duration && closeTimeoutId.value === null) {
		scheduleAutoClose();
	}
}

onMounted(() => {
	remainingMs.value = toast.value.duration ?? 0;
	scheduleAutoClose();
});

watch(
	() => props.persistent,
	(persistent, wasPersistent) => {
		// Notices that mounted while the review view was expanded never armed a timer.
		// Start their countdown once the stack collapses back to normal mode.
		if (wasPersistent && !persistent && closeTimeoutId.value === null) {
			if (remainingMs.value <= 0) {
				remainingMs.value = toast.value.duration ?? 0;
			}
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
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
	max-width: 100%;
	margin: 0;
	padding: 8px 10px 8px 12px;
	border: 1px solid var(--glass-border);
	border-radius: var(--glass-radius);
	font-size: 0.84rem;

	&:not(.bg-success):not(.bg-error):not(.bg-warning) {
		background: var(--glass-bg);
		backdrop-filter: var(--glass-blur);
		box-shadow: var(--glass-shadow);
		color: var(--popover-foreground, var(--foreground));
	}

	.toast-icon {
		margin-left: 2px;
	}

	.toast-content {
		padding: 6px 10px;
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

	&.is-paused .bar {
		animation-play-state: paused;
	}
}

// Phones: keep the card compact and let it sit against the screen edge instead of
// forcing a desktop-width toast over the picture.
@media (max-width: 800px), (pointer: coarse) {
	.toast {
		min-width: 0;
		max-width: calc(100vw - 12px);
		min-height: 0;
		margin: 3px 6px;
		font-size: 0.82rem;

		.toast-icon {
			margin-left: 0;
		}

		.toast-content {
			padding: 7px 10px;
			line-height: 1.3;
		}

		.toast-actions .ott-btn {
			min-width: 0;
			height: 28px;
			width: 28px;
		}

		.bar {
			height: 2px;
		}
	}
}

@media (pointer: coarse) {
	.toast-actions :deep(.ott-btn) {
		min-width: 40px;
		min-height: 40px;
	}
}
</style>
