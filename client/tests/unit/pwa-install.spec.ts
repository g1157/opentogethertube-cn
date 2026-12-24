import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	installPwaInstallPrompt,
	isStandalonePwa,
	promptPwaInstall,
	pwaInstallAvailable,
	resetPwaInstallPromptForTests,
} from "@/util/pwa-install";

function installEvent(outcome: "accepted" | "dismissed" = "accepted") {
	const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
		prompt: vi.fn(async () => undefined),
		userChoice: Promise.resolve({ outcome, platform: "web" }),
	});
	return event as Event & {
		prompt: ReturnType<typeof vi.fn>;
		userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
	};
}

describe("PWA install prompt", () => {
	beforeEach(() => {
		resetPwaInstallPromptForTests();
		installPwaInstallPrompt();
	});

	afterEach(() => {
		resetPwaInstallPromptForTests();
		vi.unstubAllGlobals();
	});

	it("captures and defers beforeinstallprompt", async () => {
		const event = installEvent("accepted");
		window.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		expect(pwaInstallAvailable.value).toBe(true);

		await expect(promptPwaInstall()).resolves.toBe("accepted");
		expect(event.prompt).toHaveBeenCalledOnce();
		expect(pwaInstallAvailable.value).toBe(false);
	});

	it("reports dismissal and unavailable prompts", async () => {
		await expect(promptPwaInstall()).resolves.toBe("unavailable");
		window.dispatchEvent(installEvent("dismissed"));
		await expect(promptPwaInstall()).resolves.toBe("dismissed");
		await expect(promptPwaInstall()).resolves.toBe("unavailable");
	});

	it("clears availability once the app is installed", () => {
		window.dispatchEvent(installEvent());
		expect(pwaInstallAvailable.value).toBe(true);
		window.dispatchEvent(new Event("appinstalled"));
		expect(pwaInstallAvailable.value).toBe(false);
	});

	it("detects standalone display mode and iOS standalone flag", () => {
		vi.stubGlobal("matchMedia", () => ({ matches: true }));
		expect(isStandalonePwa()).toBe(true);
		vi.stubGlobal("matchMedia", () => ({ matches: false }));
		Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
		try {
			expect(isStandalonePwa()).toBe(true);
		} finally {
			Reflect.deleteProperty(navigator, "standalone");
		}
		expect(isStandalonePwa()).toBe(false);
	});
});
