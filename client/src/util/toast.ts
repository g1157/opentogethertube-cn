import { ref } from "vue";
import type { Toast, ToastLevel } from "@/models/toast";
import { useToastStore } from "@/store";

/**
 * The element fullscreen notices are teleported into. A native fullscreen element only
 * renders its own subtree, so the room player lends its container while it is fullscreen.
 */
export const fullscreenNoticeHost = ref<HTMLElement | null>(null);

/** Fullscreen shows only levels that explain the picture or its playback. */
export const FULLSCREEN_TOAST_LEVELS: ToastLevel[] = ["critical", "content"];

export function toastLevel(toast: Toast): ToastLevel {
	return toast.level ?? "social";
}

export function add(toast: Omit<Toast, "id">): void {
	useToastStore().addToast(toast);
}
export function remove(id: symbol): void {
	useToastStore().removeToast(id);
}

export interface ToastChatOffsetInput {
	viewportWidth: number;
	viewportHeight: number;
	handleTop: number;
	handleBottom: number;
	handleLeft: number;
	handleRight: number;
	stackHeight: number;
	stackWidth: number;
}

const TOAST_EDGE = 12;
const TOAST_HANDLE_GAP = 8;

/**
 * Extra bottom offset that lifts the windowed toast stack above the floating chat
 * handle when the player reaches the bottom of the viewport. Returns 0 when the two do
 * not overlap or when the handle is absent.
 */
export function computeToastChatOffset(input: ToastChatOffsetInput): number {
	const {
		viewportWidth,
		viewportHeight,
		handleTop,
		handleBottom,
		handleLeft,
		handleRight,
		stackHeight,
		stackWidth,
	} = input;
	if (
		viewportWidth <= 0 ||
		viewportHeight <= 0 ||
		stackHeight <= 0 ||
		stackWidth <= 0 ||
		handleRight <= handleLeft ||
		handleBottom <= handleTop
	) {
		return 0;
	}
	const stackRight = viewportWidth - TOAST_EDGE;
	const stackLeft = stackRight - stackWidth;
	const stackBottom = viewportHeight - TOAST_EDGE;
	const stackTop = stackBottom - stackHeight;
	const overlapsX =
		handleLeft < stackRight + TOAST_HANDLE_GAP && handleRight > stackLeft - TOAST_HANDLE_GAP;
	const overlapsY =
		handleBottom > stackTop - TOAST_HANDLE_GAP && handleTop < stackBottom + TOAST_HANDLE_GAP;
	if (!overlapsX || !overlapsY) {
		return 0;
	}
	const desiredBottom = viewportHeight - handleTop + TOAST_HANDLE_GAP;
	return Math.max(0, Math.ceil(desiredBottom - TOAST_EDGE));
}

export default {
	add,
	remove,
};
