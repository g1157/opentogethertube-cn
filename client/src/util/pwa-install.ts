import { ref } from "vue";

/** Chromium's deferred install prompt; other browsers never fire this event. */
export interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let listening = false;
let onBeforeInstallPrompt: ((event: Event) => void) | null = null;
let onAppInstalled: (() => void) | null = null;

/** Reactive flag for the Help page's optional install button. */
export const pwaInstallAvailable = ref(false);

/**
 * Captures the browser's install prompt as early as possible. The event only fires once per
 * page load and is lost if no listener is registered before it, so main.ts calls this before
 * settings finish loading. Browsers without the event (iOS Safari, Firefox) keep showing the
 * manual "Add to Home Screen" instructions instead.
 */
export function installPwaInstallPrompt(): void {
	if (listening || typeof window === "undefined") {
		return;
	}
	listening = true;
	onBeforeInstallPrompt = (event: Event) => {
		event.preventDefault();
		deferredPrompt = event as BeforeInstallPromptEvent;
		pwaInstallAvailable.value = true;
	};
	onAppInstalled = () => {
		deferredPrompt = null;
		pwaInstallAvailable.value = false;
	};
	window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
	window.addEventListener("appinstalled", onAppInstalled);
}

/** Already running from the home screen or desktop install: no need to prompt again. */
export function isStandalonePwa(): boolean {
	if (typeof window === "undefined") {
		return false;
	}
	const displayMode =
		typeof window.matchMedia === "function"
			? window.matchMedia("(display-mode: standalone)").matches
			: false;
	const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
	return displayMode || iosStandalone;
}

/** Shows the browser install prompt, if one is still available. */
export async function promptPwaInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
	const promptEvent = deferredPrompt;
	if (!promptEvent) {
		return "unavailable";
	}
	deferredPrompt = null;
	pwaInstallAvailable.value = false;
	try {
		await promptEvent.prompt();
		const choice = await promptEvent.userChoice;
		return choice.outcome;
	} catch {
		return "dismissed";
	}
}

/** Test seam: clears the captured prompt and removes the window listeners. */
export function resetPwaInstallPromptForTests(): void {
	deferredPrompt = null;
	pwaInstallAvailable.value = false;
	if (listening && typeof window !== "undefined") {
		if (onBeforeInstallPrompt) {
			window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
		}
		if (onAppInstalled) {
			window.removeEventListener("appinstalled", onAppInstalled);
		}
	}
	listening = false;
	onBeforeInstallPrompt = null;
	onAppInstalled = null;
}
