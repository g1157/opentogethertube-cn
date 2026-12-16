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

export default {
	add,
	remove,
};
