import { computed, ref } from "vue";
import { defineStore } from "pinia";
import type { RoomNote } from "ott-common/models/messages";
import type { OttResponseBody } from "ott-common/models/rest-api";
import type { ChatMessage } from "ott-common/models/types";
import { API } from "@/common-http";
import { useAppStore } from "@/stores/app";

/**
 * The signed-in account's blocked usernames. Loaded once per login and kept in sync by
 * block/unblock actions so every room surface can filter locally.
 */
export const useBlocksStore = defineStore("blocks", () => {
	const usernames = ref<string[]>([]);
	const loadedFor = ref<string | null>(null);
	let pending: { username: string; promise: Promise<void> } | null = null;

	const lowerSet = computed(() => new Set(usernames.value.map(name => name.toLowerCase())));

	function isBlocked(username: string): boolean {
		return lowerSet.value.has(username.toLowerCase());
	}

	function reset() {
		usernames.value = [];
		loadedFor.value = null;
		pending = null;
	}

	function add(username: string) {
		const trimmed = username.trim();
		if (!trimmed || isBlocked(trimmed)) {
			return;
		}
		usernames.value = [...usernames.value, trimmed];
	}

	function remove(username: string) {
		const target = username.toLowerCase();
		usernames.value = usernames.value.filter(name => name.toLowerCase() !== target);
	}

	async function loadBlocks(force = false): Promise<void> {
		const appStore = useAppStore();
		const current = appStore.user?.username ?? null;
		if (!current) {
			reset();
			return;
		}
		if (!force && loadedFor.value === current) {
			return;
		}
		if (!force && pending?.username === current) {
			return pending.promise;
		}
		const promise = (async () => {
			try {
				const resp = await API.get<OttResponseBody<{ data: string[] }>>("/user/blocks");
				if ((useAppStore().user?.username ?? null) !== current) {
					return;
				}
				const list =
					resp.data.success && Array.isArray(resp.data.data) ? resp.data.data : [];
				usernames.value = [...new Set(list)];
				loadedFor.value = current;
			} catch (error) {
				console.warn("Could not load blocked users", error);
			}
		})();
		pending = { username: current, promise };
		try {
			await promise;
		} finally {
			if (pending?.promise === promise) {
				pending = null;
			}
		}
	}

	async function blockUser(username: string): Promise<void> {
		const name = encodeURIComponent(username);
		const resp = await API.post<OttResponseBody>(`/user/blocks/${name}`);
		if (!resp.data.success) {
			throw new Error("Block request failed");
		}
		add(username);
	}

	async function unblockUser(username: string): Promise<void> {
		const name = encodeURIComponent(username);
		const resp = await API.delete<OttResponseBody>(`/user/blocks/${name}`);
		if (!resp.data.success) {
			throw new Error("Block request failed");
		}
		remove(username);
	}

	function isBlockedChatMessage(message: ChatMessage): boolean {
		return message.from.isLoggedIn && isBlocked(message.from.name);
	}

	function isBlockedNote(note: RoomNote): boolean {
		return note.authorIsLoggedIn === true && isBlocked(note.authorName);
	}

	return {
		usernames,
		loadedFor,
		isBlocked,
		loadBlocks,
		blockUser,
		unblockUser,
		// Backwards-compatible short aliases used by existing callers/tests.
		load: loadBlocks,
		block: blockUser,
		unblock: unblockUser,
		add,
		remove,
		reset,
		isBlockedChatMessage,
		isBlockedNote,
	};
});
