import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

const mocks = vi.hoisted(() => ({
	loadLanguageAsync: vi.fn(),
	selectedLanguage: { value: "en" },
}));

vi.mock("@/i18n", () => ({
	loadLanguageAsync: mocks.loadLanguageAsync,
	selectedLanguage: mocks.selectedLanguage,
}));

import { useSettingsStore } from "@/store";
import { buildRoomCommandItems } from "@/components/composables/room-command-catalog";
import { changeLocale } from "@/util/change-locale";

describe("changeLocale", () => {
	beforeEach(() => {
		setActivePinia(createPinia());
		mocks.loadLanguageAsync.mockReset();
		mocks.selectedLanguage.value = "en";
		useSettingsStore().update({ locale: "en" });
	});

	it("loads the language pack before persisting the selected locale", async () => {
		const settingsStore = useSettingsStore();
		mocks.loadLanguageAsync.mockImplementation(async (language: string) => {
			mocks.selectedLanguage.value = language;
			return language;
		});

		await expect(changeLocale("zh-CN")).resolves.toBe("zh-CN");
		expect(mocks.loadLanguageAsync).toHaveBeenCalledWith("zh-CN");
		expect(settingsStore.locale).toBe("zh-CN");
	});

	it("persists the actual fallback language instead of claiming the failed locale", async () => {
		const settingsStore = useSettingsStore();
		settingsStore.update({ locale: "zh-CN" });
		mocks.loadLanguageAsync.mockImplementation(async () => {
			mocks.selectedLanguage.value = "en";
			return "en";
		});

		await expect(changeLocale("xx-unsupported")).resolves.toBe("en");
		expect(settingsStore.locale).toBe("en");
		expect(settingsStore.locale).not.toBe("xx-unsupported");
	});

	it("loads the language pack from the room command palette locale switch", async () => {
		const settingsStore = useSettingsStore();
		mocks.loadLanguageAsync.mockImplementation(async (language: string) => {
			mocks.selectedLanguage.value = language;
			return language;
		});
		const items = buildRoomCommandItems({
			query: "",
			danmakuAvailable: false,
			captionsSupported: false,
			captionsEnabled: false,
			pipSupported: false,
			voiceAvailable: false,
			voiceJoined: false,
			voiceMuted: false,
			canToggleSidebar: false,
			sidebarOpen: false,
			hasCustomSidebarWidth: false,
			availablePlaybackRates: [],
			roomStore: { currentSource: null, queue: [] } as never,
			settingsStore,
			granted: () => false,
			t: ((key: string) => key) as never,
			emit: new Proxy({}, { get: () => vi.fn() }) as never,
		});
		const item = items.find(entry => entry.id === "locale-switch");
		expect(item).toBeDefined();
		item!.run();
		await vi.waitFor(() => {
			expect(mocks.loadLanguageAsync).toHaveBeenCalledWith("zh-CN");
		});
		await vi.waitFor(() => {
			expect(settingsStore.locale).toBe("zh-CN");
		});
	});
});
