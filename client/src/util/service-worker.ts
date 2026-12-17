/**
 * Registers the installability service worker (see `client/public/sw.js`).
 *
 * Production only: in development a worker would sit between the dev server and the app
 * and fight HMR, and one left over from a preview build would keep serving it stale files.
 * The worker itself only caches the content-hashed bundle, so a deploy is never stale.
 */
function registerServiceWorker(): void {
	const configuredBase = import.meta.env.BASE_URL || "/";
	const base = configuredBase.endsWith("/") ? configuredBase : `${configuredBase}/`;
	void navigator.serviceWorker.register(`${base}sw.js`).catch(err => {
		console.warn("Service worker registration failed:", err);
	});
}

export function installServiceWorker(): void {
	if (
		typeof window === "undefined" ||
		typeof document === "undefined" ||
		typeof navigator === "undefined" ||
		!("serviceWorker" in navigator)
	) {
		return;
	}
	// main.ts awaits settings and language loading before calling this. On a fast or cached
	// first load the window load event may already have fired, so waiting for it would skip
	// registration forever.
	if (document.readyState === "complete") {
		registerServiceWorker();
		return;
	}
	window.addEventListener("load", registerServiceWorker, { once: true });
}
