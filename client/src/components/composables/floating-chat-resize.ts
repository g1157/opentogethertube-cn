import { computed, ref } from "vue";
import type { Store } from "vuex";
import type { FullOTTStoreState } from "@/store";
import {
	MAX_CHAT_HEIGHT,
	MAX_CHAT_WIDTH,
	MIN_CHAT_HEIGHT,
	MIN_CHAT_WIDTH,
} from "@/stores/settings";

export type ChatResizeAxis = "width" | "height";

interface ChatBounds {
	minWidth: number;
	maxWidth: number;
	minHeight: number;
	maxHeight: number;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}

function chatContainerFromEvent(event: Event): HTMLElement | null {
	const target = event.target;
	if (!(target instanceof Element)) {
		return null;
	}
	return target.closest<HTMLElement>(".in-video-chat, .out-video-chat");
}

function boundsFor(container: HTMLElement): ChatBounds {
	const inVideo = container.classList.contains("in-video-chat");
	if (inVideo) {
		const parent = container.parentElement;
		return {
			minWidth: MIN_CHAT_WIDTH,
			maxWidth: parent
				? Math.max(
						MIN_CHAT_WIDTH,
						Math.min(MAX_CHAT_WIDTH, Math.floor(parent.clientWidth - 16)),
					)
				: MAX_CHAT_WIDTH,
			minHeight: MIN_CHAT_HEIGHT,
			maxHeight: parent
				? Math.max(
						MIN_CHAT_HEIGHT,
						Math.min(MAX_CHAT_HEIGHT, Math.floor(parent.clientHeight - 16)),
					)
				: MAX_CHAT_HEIGHT,
		};
	}
	const stage = container.closest<HTMLElement>(".video-container");
	return {
		minWidth: MIN_CHAT_WIDTH,
		maxWidth: stage
			? Math.max(
					MIN_CHAT_WIDTH,
					Math.min(MAX_CHAT_WIDTH, Math.floor(stage.clientWidth * 0.45)),
				)
			: MAX_CHAT_WIDTH,
		minHeight: MIN_CHAT_HEIGHT,
		maxHeight: Math.max(
			MIN_CHAT_HEIGHT,
			Math.min(MAX_CHAT_HEIGHT, Math.floor(window.innerHeight * 0.8)),
		),
	};
}

export function useFloatingChatResize(store: Store<FullOTTStoreState>) {
	const draggingWidth = ref<number | null>(null);
	const draggingHeight = ref<number | null>(null);
	const isResizingChat = ref(false);
	const resizeAxis = ref<ChatResizeAxis>("width");
	const start = ref({ x: 0, y: 0, width: 0, height: 0 });
	const bounds = ref<ChatBounds>({
		minWidth: MIN_CHAT_WIDTH,
		maxWidth: MAX_CHAT_WIDTH,
		minHeight: MIN_CHAT_HEIGHT,
		maxHeight: MAX_CHAT_HEIGHT,
	});

	const activeChatWidth = computed(() => draggingWidth.value ?? store.state.settings.chatWidth);
	const activeChatHeight = computed(
		() => draggingHeight.value ?? store.state.settings.chatHeight,
	);
	const chatSizeStyle = computed<Record<string, string>>(() => {
		const style: Record<string, string> = {};
		if (activeChatWidth.value !== null) {
			style["--chat-width"] = `${activeChatWidth.value}px`;
		}
		if (activeChatHeight.value !== null) {
			style["--chat-height"] = `${activeChatHeight.value}px`;
		}
		return style;
	});

	function commit(axis: ChatResizeAxis, value: number) {
		store.commit(
			"settings/UPDATE",
			axis === "width" ? { chatWidth: value } : { chatHeight: value },
		);
	}

	function onChatResizeStart(event: PointerEvent, axis: ChatResizeAxis) {
		const container = chatContainerFromEvent(event);
		if (!container) {
			return;
		}
		const rect = container.getBoundingClientRect();
		bounds.value = boundsFor(container);
		resizeAxis.value = axis;
		start.value = {
			x: event.clientX,
			y: event.clientY,
			width: rect.width,
			height: rect.height,
		};
		if (axis === "width") {
			draggingWidth.value = Math.round(
				clamp(rect.width, bounds.value.minWidth, bounds.value.maxWidth),
			);
			draggingHeight.value = null;
		} else {
			draggingWidth.value = null;
			draggingHeight.value = Math.round(
				clamp(rect.height, bounds.value.minHeight, bounds.value.maxHeight),
			);
		}
		isResizingChat.value = true;
	}

	function onChatResizeMove(event: PointerEvent) {
		if (!isResizingChat.value) {
			return;
		}
		if (resizeAxis.value === "width") {
			draggingWidth.value = Math.round(
				clamp(
					start.value.width + (start.value.x - event.clientX),
					bounds.value.minWidth,
					bounds.value.maxWidth,
				),
			);
		} else {
			draggingHeight.value = Math.round(
				clamp(
					start.value.height + (start.value.y - event.clientY),
					bounds.value.minHeight,
					bounds.value.maxHeight,
				),
			);
		}
	}

	function onChatResizeEnd() {
		if (!isResizingChat.value) {
			return;
		}
		if (resizeAxis.value === "width" && draggingWidth.value !== null) {
			commit("width", draggingWidth.value);
		}
		if (resizeAxis.value === "height" && draggingHeight.value !== null) {
			commit("height", draggingHeight.value);
		}
		draggingWidth.value = null;
		draggingHeight.value = null;
		isResizingChat.value = false;
	}

	function resetChatSize() {
		store.commit("settings/UPDATE", { chatWidth: null, chatHeight: null });
	}

	function onChatResizeKeydown(event: KeyboardEvent, axis: ChatResizeAxis) {
		if (event.key === "Home") {
			event.preventDefault();
			resetChatSize();
			return;
		}
		const container = chatContainerFromEvent(event);
		if (!container) {
			return;
		}
		const currentBounds = boundsFor(container);
		const rect = container.getBoundingClientRect();
		if (axis === "width") {
			const current = activeChatWidth.value ?? Math.round(rect.width);
			const delta = event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
			if (delta === 0) {
				return;
			}
			event.preventDefault();
			commit("width", clamp(current + delta, currentBounds.minWidth, currentBounds.maxWidth));
		} else {
			const current = activeChatHeight.value ?? Math.round(rect.height);
			const delta = event.key === "ArrowUp" ? 16 : event.key === "ArrowDown" ? -16 : 0;
			if (delta === 0) {
				return;
			}
			event.preventDefault();
			commit(
				"height",
				clamp(current + delta, currentBounds.minHeight, currentBounds.maxHeight),
			);
		}
	}

	return {
		activeChatWidth,
		activeChatHeight,
		chatSizeStyle,
		isResizingChat,
		onChatResizeStart,
		onChatResizeMove,
		onChatResizeEnd,
		onChatResizeKeydown,
		resetChatSize,
	};
}
