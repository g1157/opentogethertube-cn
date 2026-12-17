import { afterEach, describe, expect, it, vi } from "vitest";
import { installServiceWorker } from "@/util/service-worker";

const originalReadyState = Object.getOwnPropertyDescriptor(document, "readyState");

function setReadyState(state: DocumentReadyState) {
	Object.defineProperty(document, "readyState", {
		configurable: true,
		get: () => state,
	});
}

describe("service worker registration", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		if (originalReadyState) {
			Object.defineProperty(document, "readyState", originalReadyState);
		} else {
			Reflect.deleteProperty(document, "readyState");
		}
		Reflect.deleteProperty(navigator, "serviceWorker");
	});

	it("registers immediately when the document has already finished loading", async () => {
		setReadyState("complete");
		const register = vi.fn().mockResolvedValue({});
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: { register },
		});
		installServiceWorker();
		await Promise.resolve();
		expect(register).toHaveBeenCalledWith("/sw.js");
	});

	it("registers the worker once the page has loaded", async () => {
		setReadyState("loading");
		const register = vi.fn().mockResolvedValue({});
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: { register },
		});
		installServiceWorker();
		expect(register).not.toHaveBeenCalled();

		window.dispatchEvent(new Event("load"));
		await Promise.resolve();
		expect(register).toHaveBeenCalledWith("/sw.js");
	});

	it("does nothing without service worker support", () => {
		setReadyState("complete");
		Reflect.deleteProperty(navigator, "serviceWorker");
		expect(() => installServiceWorker()).not.toThrow();
	});

	it("registers the worker under the configured application base", async () => {
		setReadyState("complete");
		vi.stubEnv("BASE_URL", "/watch/");
		const register = vi.fn().mockResolvedValue({});
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: { register },
		});
		installServiceWorker();
		await Promise.resolve();
		expect(register).toHaveBeenCalledWith("/watch/sw.js");
	});
});
