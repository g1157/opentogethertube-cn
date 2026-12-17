// Minimal service worker: it exists so the browser can offer to install the site as an
// app (Chrome requires a fetch handler), and it caches only the content-hashed bundle.
//
// Everything else - navigations, the API, the WebSocket, and the media itself - always
// goes to the network, so a deploy can never come back as a stale page. Caches belong to
// this app's scope; activating must not delete another app's same-origin storage.
const CACHE_PREFIX = `ott-assets:${self.registration.scope}:`;
const CACHE = `${CACHE_PREFIX}v3`;
const ASSETS_PATH = new URL("assets/", self.registration.scope).pathname;
const ROOT_SCOPE = new URL(self.registration.scope).pathname === "/";
const MAX_CACHE_ENTRIES = 128;
// An SPA's 200 HTML fallback is not a bundle. Unknown types stay network-only too.
const ASSET_CONTENT_TYPE =
	/^(?:text\/(?:css|javascript)|application\/(?:javascript|x-javascript|json|wasm|octet-stream|font-woff)|image\/[a-z0-9.+-]+|font\/[a-z0-9.+-]+)$/i;

// All Cache handles here point to the same versioned asset cache.
let trimming;
let dirty = false;
async function trimAssets(cache) {
	try {
		while (dirty) {
			dirty = false;
			const keys = await cache.keys();
			await Promise.all(
				keys
					.slice(0, Math.max(0, keys.length - MAX_CACHE_ENTRIES))
					.map(key => cache.delete(key)),
			);
		}
	} finally {
		trimming = undefined;
	}
}
async function storeAsset(cache, request, response) {
	try {
		await cache.put(request, response);
		dirty = true;
		if (!trimming) {
			trimming = trimAssets(cache);
		}
		await trimming;
	} catch {
		// A quota or storage failure must not turn a successful network load into a failure.
	}
}

self.addEventListener("install", () => {
	void self.skipWaiting();
});

async function removeOldCaches() {
	const names = await caches.keys();
	await Promise.all(
		names
			.filter(
				name =>
					(name.startsWith(CACHE_PREFIX) && name !== CACHE) ||
					(ROOT_SCOPE && name === "ott-assets-v1"),
			)
			.map(name => caches.delete(name)),
	);
}

self.addEventListener("activate", event => {
	event.waitUntil(
		removeOldCaches()
			.catch(() => undefined)
			.then(() => self.clients.claim()),
	);
});

self.addEventListener("fetch", event => {
	const request = event.request;
	if (request.method !== "GET") {
		return;
	}
	const url = new URL(request.url);
	// The bundle's file names carry their content hash, so a hit is always the current
	// build's own asset; anything else is left to the network.
	if (url.origin !== self.location.origin || !url.pathname.startsWith(ASSETS_PATH)) {
		return;
	}
	event.respondWith(
		(async () => {
			let cache;
			try {
				cache = await caches.open(CACHE);
				const hit = await cache.match(request);
				if (hit) {
					return hit;
				}
			} catch {
				return fetch(request);
			}
			const response = await fetch(request);
			const contentType = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
			if (response.ok && ASSET_CONTENT_TYPE.test(contentType)) {
				event.waitUntil(storeAsset(cache, request, response.clone()));
			}
			return response;
		})(),
	);
});

// Web Push: the payload is produced by server/push.ts. `data.url` is an absolute path
// (already including any base URL), so clicking focuses an existing tab and navigates it.
self.addEventListener("push", event => {
	let payload = {};
	try {
		payload = event.data ? event.data.json() : {};
	} catch {
		payload = { body: event.data ? event.data.text() : "" };
	}
	const icon = new URL("pwa-192.png", self.location.origin).href;
	const options = {
		body: payload.body || "",
		icon,
		badge: icon,
		tag: payload.tag,
		data: { url: payload.url || "/", type: payload.type },
	};
	event.waitUntil(
		self.registration.showNotification(payload.title || "OpenTogetherTube", options),
	);
});

self.addEventListener("notificationclick", event => {
	event.notification.close();
	const data = event.notification.data || {};
	let target;
	try {
		target = new URL(data.url || "/", self.location.origin).href;
	} catch {
		target = self.location.origin;
	}
	event.waitUntil(
		(async () => {
			const windows = await self.clients.matchAll({
				type: "window",
				includeUncontrolled: true,
			});
			const targetOrigin = new URL(target).origin;
			for (const client of windows) {
				if (new URL(client.url).origin !== targetOrigin) {
					continue;
				}
				await client.focus();
				if (client.url !== target && typeof client.navigate === "function") {
					try {
						await client.navigate(target);
					} catch {
						// Navigation can be refused; focusing the existing tab is still useful.
					}
				}
				return;
			}
			await self.clients.openWindow(target);
		})(),
	);
});
