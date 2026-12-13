import axios from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n, loadLanguageAsync, selectedLanguage } from "@/i18n";

vi.mock("@/locales/fr", async () => {
	await Promise.resolve();
	throw new Error("offline");
});

describe("language pack loading", () => {
	afterEach(async () => {
		vi.restoreAllMocks();
		await loadLanguageAsync("zh-CN");
	});

	it("loads actual translated text for the initial locale", () => {
		expect(i18n.global.t("common.cancel")).toBe("取消");
	});

	it("keeps the last selection when a slower language finishes later", async () => {
		const earlier = loadLanguageAsync("de");
		await loadLanguageAsync("en");
		await earlier;
		expect(i18n.global.locale.value).toBe("en");
		expect(document.documentElement.lang).toBe("en");
		expect(axios.defaults.headers.common["Accept-Language"]).toBe("en");
		expect(i18n.global.availableLocales).toContain("de");
	});

	it("does not let an obsolete failure replace the current selection with English", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		const earlier = loadLanguageAsync("fr");
		await loadLanguageAsync("zh-CN");
		await earlier;
		expect(i18n.global.locale.value).toBe("zh-CN");
		expect(selectedLanguage.value).toBe("zh-CN");
	});

	it("falls back to a working language for the active request", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		expect(await loadLanguageAsync("missing")).toBe("en");
		expect(document.documentElement.lang).toBe("en");
	});
});
