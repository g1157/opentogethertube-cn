<template>
	<v-sheet
		:color="color"
		class="toast"
		:class="{ 'toast--neutral': !color }"
		:role="toast.style === ToastStyle.Error ? 'alert' : 'status'"
		:aria-live="toast.style === ToastStyle.Error ? 'assertive' : 'polite'"
	>
		<v-icon class="toast-icon" v-if="!!icon" :icon="icon" aria-hidden="true" />
		<span class="toast-content">
			<ProcessedText :text="toast.content" :show-add-queue-tooltip="false" />
		</span>
		<div
			class="bar"
			v-if="!persistent && toast.duration"
			:style="{ 'animation-duration': `${toast.duration}ms` }"
		></div>
		<div class="toast-actions">
			<v-btn
				variant="text"
				size="small"
				class="toast-undo-btn"
				v-if="undoable && !isEdgePreview"
				:loading="undoing"
				@click="undo"
			>
				{{ $t("common.undo") }}
			</v-btn>
			<v-btn
				variant="text"
				@click="close"
				size="small"
				density="compact"
				icon
				class="toast-close-btn"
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
import { ref, toRefs, onMounted, onUnmounted, type Ref, computed, watch } from "vue";
import { type Toast, ToastStyle } from "@/models/toast";
import { RoomRequestType } from "ott-common/models/messages";
import { API } from "@/common-http";
import toasts from "@/util/toast";
import { useStore } from "@/store";
import ProcessedText from "./ProcessedText.vue";
import axios from "axios";
import { serverErrorMessage } from "@/util/server-error";

const props = defineProps<{ toast: Toast; number?: number; persistent?: boolean }>();

const { toast } = toRefs(props);
const store = useStore();
const closeTimeoutId: Ref<ReturnType<typeof setTimeout> | null> = ref(null);
const undoing = ref(false);

function scheduleCloseIfNeeded() {
	if (closeTimeoutId.value !== null || props.persistent || !toast.value.duration) {
		return;
	}
	closeTimeoutId.value = setTimeout(() => {
		closeTimeoutId.value = null;
		close();
	}, toast.value.duration);
}

onMounted(() => {
	// The review view holds newly revealed notices open until they are closed or collapsed.
	scheduleCloseIfNeeded();
});

watch(
	() => props.persistent,
	persistent => {
		if (!persistent) {
			scheduleCloseIfNeeded();
		}
	},
);

onUnmounted(() => {
	if (closeTimeoutId.value) {
		clearTimeout(closeTimeoutId.value);
		closeTimeoutId.value = null;
	}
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
	if (undoing.value) {
		return;
	}
	undoing.value = true;
	try {
		await API.post(`/room/${encodeURIComponent(store.state.room.name)}/undo`, {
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
	} finally {
		undoing.value = false;
	}
}

function close() {
	toasts.remove(toast.value.id);
}
</script>

<style lang="scss" scoped>
$toast-height: 46px;
$toast-min-width: 320px;
$toast-max-width: 640px;
$toast-margin: 6px 8px;
$toast-content-padding: 12px 14px;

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
	padding: 0 4px 0 0;
	min-width: $toast-min-width;
	max-width: $toast-max-width;
	align-items: center;
	border-radius: var(--radius-lg, 8px);
	border: 1px solid var(--line-strong);
	box-shadow: var(--shadow-panel);
	overflow: hidden;

	&.toast--neutral {
		background: color-mix(in srgb, var(--popover) 94%, transparent);
		color: var(--popover-foreground);
		backdrop-filter: blur(12px);
	}

	.toast-icon {
		margin-left: 10px;
		flex-shrink: 0;
	}

	.toast-content {
		padding: $toast-content-padding;
	}

	.toast-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		margin-left: auto;
		flex-shrink: 0;
	}

	.bar {
		display: block;
		position: absolute;
		width: 100%;
		background: currentColor;
		opacity: 0.42;
		height: 3px;
		left: 0;
		right: 0;
		bottom: 0;
		transform-origin: left center;

		animation-name: toast_timer;
		animation-timing-function: linear;
		animation-fill-mode: forwards;
	}
}

@media (prefers-reduced-motion: reduce) {
	.toast .bar {
		animation: none;
		opacity: 0.25;
	}
}

// Phones: the 320px minimum is almost a 360px screen's whole width, and room notices
// wrap easily — keep the card compact and let it sit cleanly against the screen edge.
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

		.toast-actions .toast-close-btn {
			min-width: 0;
			height: 28px;
			width: 28px;
		}

		.toast-actions .toast-undo-btn {
			height: 28px;
			min-width: auto;
			padding: 0 8px;
		}

		.bar {
			height: 2px;
		}
	}
}
</style>
