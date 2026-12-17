import { createPinia, setActivePinia, type Pinia } from "pinia";

/**
 * The application Pinia instance. Created once at module load so utilities called outside
 * of a component setup can still resolve stores through the active Pinia.
 */
export const pinia: Pinia = createPinia();
setActivePinia(pinia);

/** Create an isolated Pinia instance for tests and make it the active one. */
export function createTestPinia(): Pinia {
	const testPinia = createPinia();
	setActivePinia(testPinia);
	return testPinia;
}

export { useAppStore } from "@/stores/app";
export { useBlocksStore } from "@/stores/blocks";
export { useEventsStore } from "@/stores/events";
export { useMiscStore } from "@/stores/misc";
export { useNotesStore } from "@/stores/notes";
export { useRoomStore, attachServerClock, type RoomState, type RoomStore } from "@/stores/room";
export {
	useSettingsStore,
	type SettingsState,
	type DefaultRoomSettings,
} from "@/stores/settings";
export { useToastStore, type ToastState } from "@/stores/toast";
export { useUsersStore, waitForToken, type UsersState } from "@/stores/users";
