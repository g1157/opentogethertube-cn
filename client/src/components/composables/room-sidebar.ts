import { computed, ref, watch, type ComputedRef, type Ref } from "vue";
import { useAppStore, useNotesStore, useRoomStore, useSettingsStore, useUsersStore } from "@/store";
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from "@/stores/settings";
import { isEdgePreview } from "@/edge-preview";

export type RoomSidebarTab = "chat" | "members" | "notes";

export interface UseRoomSidebarOptions {
	hasRoomSync: Ref<boolean>;
	mdAndUp: Ref<boolean>;
	videoSideEl: Readonly<Ref<HTMLDivElement | null>>;
}

export function clampSidebarWidth(width: number, maxWidth = MAX_SIDEBAR_WIDTH): number {
	return Math.round(Math.min(maxWidth, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

export function useRoomSidebar(options: UseRoomSidebarOptions) {
	const appStore = useAppStore();
	const notesStore = useNotesStore();
	const roomStore = useRoomStore();
	const settingsStore = useSettingsStore();
	const usersStore = useUsersStore();
	const { hasRoomSync, mdAndUp, videoSideEl } = options;

	// Notes are append-only and only permanent rooms have storage for them. The edge
	// preview does not implement the note requests yet, so hide the tab there.
	const showNotesTab = computed(
		() => !isEdgePreview && hasRoomSync.value && !roomStore.isTemporary,
	);
	// Desktop docks the companion sidebar (chat, members, and notes for permanent rooms)
	// next to the video for EVERY room including temporary rooms.
	const notesPanelOpen = computed(() => settingsStore.notesPanelOpen);
	const showNotesSidebar = computed(
		() => hasRoomSync.value && mdAndUp.value && !appStore.fullscreen && notesPanelOpen.value,
	);
	const showNotesExpandButton = computed(
		() => hasRoomSync.value && mdAndUp.value && !appStore.fullscreen && !notesPanelOpen.value,
	);
	const showNotesTabButton = computed(() => showNotesTab.value && !mdAndUp.value);
	const canToggleSidebar = computed(
		() => hasRoomSync.value && mdAndUp.value && !appStore.fullscreen,
	);

	function setNotesPanelOpen(open: boolean) {
		settingsStore.update({ notesPanelOpen: open });
	}

	// Companion sidebar defaults to Chat so every room (including temporary rooms) opens
	// with an unobstructed, persistent chat experience.
	const sidebarTab = ref<RoomSidebarTab>("chat");
	watch(showNotesTab, available => {
		if (!available && sidebarTab.value === "notes") {
			sidebarTab.value = "chat";
		}
	});

	const roomUsersList = computed(() => Array.from(usersStore.users.values()));
	const notesCount = computed(() => notesStore.notes.length);
	const chatDockedInSidebar: ComputedRef<boolean> = computed(
		() => showNotesSidebar.value && sidebarTab.value === "chat",
	);

	const isResizingSidebar = ref(false);
	const draggingSidebarWidth = ref<number | null>(null);
	let resizeStartX = 0;
	let resizeStartWidth = 340;
	let resizeMaxWidth = MAX_SIDEBAR_WIDTH;
	const activeSidebarWidth = computed(
		() => draggingSidebarWidth.value ?? settingsStore.sidebarWidth,
	);

	function onSidebarResizeStart(e: PointerEvent) {
		if (e.button !== 0 || !showNotesSidebar.value) {
			return;
		}
		const side = videoSideEl.value;
		const stageWidth = side?.parentElement?.getBoundingClientRect().width ?? 0;
		resizeStartWidth = side ? side.getBoundingClientRect().width : 340;
		resizeMaxWidth =
			stageWidth > 0
				? Math.min(
						MAX_SIDEBAR_WIDTH,
						Math.max(MIN_SIDEBAR_WIDTH, Math.floor(stageWidth * 0.45)),
					)
				: MAX_SIDEBAR_WIDTH;
		resizeStartX = e.clientX;
		isResizingSidebar.value = true;
		draggingSidebarWidth.value = clampSidebarWidth(resizeStartWidth, resizeMaxWidth);
		(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
		e.preventDefault();
	}

	function onSidebarResizeMove(e: PointerEvent) {
		if (!isResizingSidebar.value) {
			return;
		}
		draggingSidebarWidth.value = clampSidebarWidth(
			resizeStartWidth + (resizeStartX - e.clientX),
			resizeMaxWidth,
		);
	}

	function onSidebarResizeEnd(e: PointerEvent) {
		if (!isResizingSidebar.value) {
			return;
		}
		isResizingSidebar.value = false;
		(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId);
		const finalWidth = draggingSidebarWidth.value;
		draggingSidebarWidth.value = null;
		if (finalWidth !== null) {
			settingsStore.update({ sidebarWidth: finalWidth });
		}
	}

	function resetSidebarWidth() {
		draggingSidebarWidth.value = null;
		settingsStore.update({ sidebarWidth: null });
	}

	function onSidebarResizeKeydown(e: KeyboardEvent) {
		if (e.key === "Home") {
			e.preventDefault();
			resetSidebarWidth();
			return;
		}
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") {
			return;
		}
		e.preventDefault();
		const current =
			activeSidebarWidth.value ?? videoSideEl.value?.getBoundingClientRect().width ?? 340;
		const delta = e.key === "ArrowLeft" ? 16 : -16;
		settingsStore.update({
			sidebarWidth: clampSidebarWidth(current + delta),
		});
	}

	function toggleSidebar() {
		if (canToggleSidebar.value) {
			setNotesPanelOpen(!notesPanelOpen.value);
		}
	}

	function switchSidebarTab(tab: RoomSidebarTab) {
		if (!canToggleSidebar.value) {
			return;
		}
		if (tab === "notes" && !showNotesTab.value) {
			return;
		}
		setNotesPanelOpen(true);
		sidebarTab.value = tab;
	}

	return {
		showNotesTab,
		notesPanelOpen,
		showNotesSidebar,
		showNotesExpandButton,
		showNotesTabButton,
		canToggleSidebar,
		setNotesPanelOpen,
		sidebarTab,
		roomUsersList,
		notesCount,
		chatDockedInSidebar,
		isResizingSidebar,
		activeSidebarWidth,
		MIN_SIDEBAR_WIDTH,
		MAX_SIDEBAR_WIDTH,
		onSidebarResizeStart,
		onSidebarResizeMove,
		onSidebarResizeEnd,
		resetSidebarWidth,
		onSidebarResizeKeydown,
		toggleSidebar,
		switchSidebarTab,
	};
}
