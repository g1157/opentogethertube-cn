import { ref } from "vue";
import {
	createRouter,
	createWebHistory,
	type RouteLocation,
	type RouteRecordRaw,
} from "vue-router";
import { isOfficialSite } from "./util/misc";

const ROUTE_LOADING_DELAY_MS = 120;
const CHUNK_RELOAD_STORAGE_KEY = "ott:chunk-reload";
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const TRAILING_SLASH_RE = /\/$/;
const CHUNK_ERROR_RE =
	/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError/i;

const loadRoomView = () => import("./views/Room.vue");

let roomPreloadPromise: Promise<unknown> | null = null;

/** Warm the Room route chunk ahead of navigation; safe to call repeatedly on hover/idle. */
export function preloadRoomView(): void {
	if (import.meta.env.MODE === "test" || roomPreloadPromise) {
		return;
	}
	roomPreloadPromise = loadRoomView().catch(() => {
		// Allow a later attempt if a transient offline blip broke the prefetch.
		roomPreloadPromise = null;
	});
}

/** True only when an async route navigation has been pending longer than ROUTE_LOADING_DELAY_MS. */
export const isRouteLoading = ref(false);

export const routes: RouteRecordRaw[] = [
	{
		path: "/",
		name: "home",
		component: () => import("@/views/Home.vue"),
	},
	{
		path: "/rooms",
		name: "room-list",
		component: () => import("./views/RoomList.vue"),
	},
	{
		path: "/my-rooms",
		name: "my-rooms",
		component: () => import("./views/MyRooms.vue"),
	},
	{
		path: "/account",
		name: "account",
		component: () => import("./views/Account.vue"),
	},
	{
		path: "/u/:username",
		name: "user-profile",
		component: () => import("./views/UserProfile.vue"),
	},
	{
		path: "/room/:roomId",
		name: "room",
		component: loadRoomView,
	},
	{
		path: "/attribution",
		name: "attribution",
		component: () => import("./views/Attribution.vue"),
	},
	{
		path: "/help",
		name: "help",
		component: () => import("./views/Help.vue"),
	},
	{
		path: "/r/:roomId",
		redirect: redirectToRoom,
	},
	{
		path: "/rooms/:roomId",
		redirect: redirectToRoom,
	},
	{
		path: "/passwordreset",
		name: "password-reset",
		component: () => import("./views/PasswordReset.vue"),
	},
	{
		path: "/:catchAll(.*)",
		name: "not-found",
		component: () => import("./views/NotFound.vue"),
	},
];

function redirectToRoom(to: RouteLocation) {
	return { name: "room", params: { roomId: to.params.roomId } };
}

// FIXME: only render on official site
if (import.meta.env.DEV || isOfficialSite()) {
	routes.push({
		path: "/privacypolicy",
		name: "privacypolicy",
		component: () => import("./views/Privacy.vue"),
	});
}

if (import.meta.env.DEV) {
	routes.push({
		path: "/playground",
		name: "playground",
		component: () => import("./views/dev/Playground.vue"),
	});
	routes.push({
		path: "/themes",
		name: "themes",
		component: () => import("./views/dev/ThemeTester.vue"),
	});
}

export const router = createRouter({
	history: createWebHistory(import.meta.env.BASE_URL),
	routes,
	scrollBehavior(_to, _from, savedPosition) {
		return savedPosition ?? { top: 0 };
	},
});

let loadingTimer: ReturnType<typeof setTimeout> | null = null;
let navSeq = 0;

function startRouteLoading() {
	const seq = ++navSeq;
	if (loadingTimer !== null) {
		clearTimeout(loadingTimer);
	}
	loadingTimer = setTimeout(() => {
		loadingTimer = null;
		if (seq === navSeq) {
			isRouteLoading.value = true;
		}
	}, ROUTE_LOADING_DELAY_MS);
}

function finishRouteLoading() {
	navSeq++;
	if (loadingTimer !== null) {
		clearTimeout(loadingTimer);
		loadingTimer = null;
	}
	isRouteLoading.value = false;
}

export function isChunkLoadError(error: unknown): boolean {
	if (!error) {
		return false;
	}
	const message = error instanceof Error ? error.message : String(error);
	return CHUNK_ERROR_RE.test(message);
}

/**
 * Recover once from a stale asset hash after a new deployment by performing a full navigation,
 * guarded by a short cooldown in sessionStorage so offline failures never loop.
 */
export function tryRecoverChunkError(
	targetUrl?: string,
	navigate: (url: string) => void = url => window.location.assign(url),
): boolean {
	if (typeof window === "undefined") {
		return false;
	}
	const destination = targetUrl || window.location.href;
	try {
		const raw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as { url?: string; ts?: number };
			if (
				parsed.url === destination &&
				typeof parsed.ts === "number" &&
				Date.now() - parsed.ts < CHUNK_RELOAD_COOLDOWN_MS
			) {
				return false;
			}
		}
		window.sessionStorage.setItem(
			CHUNK_RELOAD_STORAGE_KEY,
			JSON.stringify({ url: destination, ts: Date.now() }),
		);
	} catch {
		// Storage may be unavailable in restricted contexts; still avoid looping silently.
	}
	navigate(destination);
	return true;
}

router.beforeEach((to, from) => {
	console.log("Navigation: ", { to, from });
	startRouteLoading();
});

router.afterEach(() => {
	finishRouteLoading();
});

router.onError((error, to) => {
	finishRouteLoading();
	if (isChunkLoadError(error)) {
		const base = import.meta.env.BASE_URL.replace(TRAILING_SLASH_RE, "");
		const target = to?.fullPath ? `${base}${to.fullPath}` : undefined;
		tryRecoverChunkError(target);
	}
});

if (typeof window !== "undefined") {
	window.addEventListener("vite:preloadError", event => {
		if (tryRecoverChunkError()) {
			event.preventDefault();
		}
	});
}
