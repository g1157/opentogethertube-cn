import { defineStore } from "pinia";
import { ref, watch } from "vue";
import type { NotificationItem } from "ott-common/models/rest-api";
import { API } from "@/common-http";
import { useAppStore } from "./app";

const PAGE = 20;
const REFRESH_MIN_INTERVAL_MS = 30_000;
const RATE_LIMIT_BACKOFF_BASE_MS = 60_000;
const RATE_LIMIT_BACKOFF_MAX_MS = 10 * 60_000;

function responseStatus(error: unknown): unknown {
	if (typeof error !== "object" || error === null) {
		return undefined;
	}
	return (error as { response?: { status?: unknown } }).response?.status;
}

function rateLimitRetryDelay(error: unknown): number | null {
	if (typeof error !== "object" || error === null) {
		return null;
	}
	const response = (
		error as {
			response?: {
				status?: unknown;
				headers?: Record<string, unknown> | { get?: unknown };
			};
		}
	).response;
	if (!response || response.status !== 429) {
		return null;
	}
	const headers = response.headers;
	let raw: unknown;
	if (headers && typeof headers === "object") {
		const getter = (headers as { get?: unknown }).get;
		raw =
			typeof getter === "function"
				? (getter as (name: string) => unknown).call(headers, "retry-after")
				: (headers as Record<string, unknown>)["retry-after"];
	}
	const seconds = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
	return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

export const useInboxStore = defineStore("inbox", () => {
	const app = useAppStore();
	const notifications = ref<NotificationItem[]>([]);
	const unreadCount = ref(0);
	const loading = ref(false);
	const loadingMore = ref(false);
	const hasMore = ref(false);
	const failed = ref(false);
	const sessionExpired = ref(false);
	const readers = ref(0);
	let session: AbortController | undefined;
	let read: AbortController | undefined;
	let writes = 0;
	let reconcile = false;
	let lastLoadedAt = 0;
	let rateLimitFailures = 0;
	let backoffUntil = 0;
	function cancelRead() {
		read?.abort();
		read = undefined;
		loading.value = false;
		loadingMore.value = false;
	}
	async function load(more = false) {
		if (!session || read || writes || (more && !hasMore.value) || Date.now() < backoffUntil) {
			return;
		}
		const controller = new AbortController();
		read = controller;
		const busy = more ? loadingMore : loading;
		busy.value = true;
		failed.value = false;
		const before = notifications.value.at(-1)?.id;
		try {
			const { data } = await API.get<{
				success: boolean;
				notifications: NotificationItem[];
				unreadCount: number;
			}>("/notifications", {
				params: { limit: PAGE, ...(more ? { before } : {}) },
				timeout: 10000,
				signal: controller.signal,
			});
			if (controller.signal.aborted) {
				return;
			}
			if (!data.success || !Array.isArray(data.notifications)) {
				throw new Error("Invalid inbox");
			}
			const rows = data.notifications;
			const ids = new Set(rows.map(row => row.id));
			const current = notifications.value;
			if (more) {
				const known = new Set(current.map(row => row.id));
				notifications.value = current.concat(rows.filter(row => !known.has(row.id)));
				hasMore.value = rows.length === PAGE;
			} else {
				// Retain older pages only when there is overlap, never skip a gap of new arrivals.
				const keep = rows.length === PAGE && current.some(row => ids.has(row.id));
				const tail = keep ? current.filter(row => row.id < rows[rows.length - 1].id) : [];
				notifications.value = rows.concat(tail);
				if (!keep) {
					hasMore.value = rows.length === PAGE;
				}
			}
			unreadCount.value = data.unreadCount;
			lastLoadedAt = Date.now();
			rateLimitFailures = 0;
			backoffUntil = 0;
			sessionExpired.value = false;
		} catch (error) {
			if (!controller.signal.aborted) {
				if (responseStatus(error) === 401) {
					// The HTTP layer already reports an expired session once. Back off quietly
					// instead of painting a generic network error over the transition.
					sessionExpired.value = true;
					backoffUntil = Math.max(backoffUntil, Date.now() + RATE_LIMIT_BACKOFF_BASE_MS);
					return;
				}
				const retryDelay = rateLimitRetryDelay(error);
				if (retryDelay !== null) {
					rateLimitFailures++;
					const fallback = Math.min(
						RATE_LIMIT_BACKOFF_MAX_MS,
						RATE_LIMIT_BACKOFF_BASE_MS * 2 ** (rateLimitFailures - 1),
					);
					const delay =
						retryDelay > 0 ? Math.min(retryDelay, RATE_LIMIT_BACKOFF_MAX_MS) : fallback;
					backoffUntil = Math.max(backoffUntil, Date.now() + delay);
				}
				failed.value = true;
			}
		} finally {
			if (read === controller) {
				read = undefined;
				busy.value = false;
			}
		}
	}
	async function markRead(id?: number) {
		if (!session) {
			return;
		}
		const { signal } = session;
		const targets = notifications.value.filter(
			row => !row.readAt && (id === undefined || row.id === id),
		);
		if (id !== undefined && !targets.length) {
			return;
		}
		cancelRead();
		const now = new Date().toISOString();
		for (const row of targets) {
			row.readAt = now;
		}
		const previous = unreadCount.value;
		unreadCount.value = id === undefined ? 0 : Math.max(0, previous - targets.length);
		writes++;
		try {
			const response = await API.post(
				"/notifications/read",
				id === undefined ? { all: true } : { ids: [id] },
				{ signal, timeout: 8000 },
			);
			if (!response.data.success) {
				throw new Error("Read update rejected");
			}
		} catch {
			if (!signal.aborted) {
				for (const row of targets) {
					row.readAt = null;
				}
				unreadCount.value += id === undefined ? previous : targets.length;
				reconcile = true;
			}
		} finally {
			if (!signal.aborted) {
				writes--;
				if (!writes && reconcile) {
					reconcile = false;
					void load();
				}
			}
		}
	}
	watch(
		() => (readers.value > 0 ? app.user?.username : undefined),
		(name, _, cleanup) => {
			notifications.value = [];
			unreadCount.value = 0;
			failed.value = false;
			sessionExpired.value = false;
			hasMore.value = false;
			writes = 0;
			reconcile = false;
			lastLoadedAt = 0;
			rateLimitFailures = 0;
			backoffUntil = 0;
			if (!name) {
				return;
			}
			session = new AbortController();
			const refresh = () => {
				if (document.visibilityState !== "visible") {
					return;
				}
				const now = Date.now();
				if (now < backoffUntil) {
					return;
				}
				if (lastLoadedAt > 0 && now - lastLoadedAt < REFRESH_MIN_INTERVAL_MS) {
					return;
				}
				void load();
			};
			void load();
			const timer = setInterval(refresh, 60000);
			window.addEventListener("online", refresh);
			document.addEventListener("visibilitychange", refresh);
			cleanup(() => {
				clearInterval(timer);
				window.removeEventListener("online", refresh);
				document.removeEventListener("visibilitychange", refresh);
				cancelRead();
				session?.abort();
				session = undefined;
			});
		},
		{ flush: "sync" },
	);
	function subscribe() {
		readers.value++;
		return () => {
			readers.value--;
		};
	}
	return {
		notifications,
		unreadCount,
		loading,
		loadingMore,
		hasMore,
		failed,
		sessionExpired,
		load,
		markRead,
		subscribe,
	};
});
