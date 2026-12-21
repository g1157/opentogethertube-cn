import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vuetify from "@/plugins/vuetify";
import { createTestPinia, useSettingsStore } from "@/store";
import {
	MAX_CHAT_WIDTH,
	MIN_CHAT_HEIGHT,
	RoomLayoutMode,
	type SettingsState,
	Theme,
} from "@/stores/settings";

describe("saved settings and default migrations", () => {
	let saved: Map<string, string>;
	let storage: {
		getItem: ReturnType<typeof vi.fn>;
		setItem: ReturnType<typeof vi.fn>;
	};
	let settingsStore: ReturnType<typeof useSettingsStore>;
	const newStore = () => {
		createTestPinia();
		settingsStore = useSettingsStore();
		return settingsStore;
	};

	beforeEach(() => {
		saved = new Map();
		storage = {
			getItem: vi.fn((key: string) => saved.get(key) ?? null),
			setItem: vi.fn((key: string, value: string) => saved.set(key, String(value))),
		};
		vi.stubGlobal("localStorage", storage);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vuetify.theme.global.name.value = Theme.obsidian;
	});

	it("starts new visitors in Simplified Chinese on the obsidian theme and records the defaults", async () => {
		newStore();
		expect(settingsStore.locale).toBe("zh-CN");
		expect(settingsStore.theme).toBe(Theme.obsidian);
		await settingsStore.load();
		expect(settingsStore.locale).toBe("zh-CN");
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			locale: "zh-CN",
			defaultLocaleVersion: "v0.15.0-cn3",
			defaultSfxVersion: "v0.15.0-cn6",
			defaultDanmakuOpacityVersion: "v1.5.7",
			defaultDanmakuEnabledVersion: "v1.4.1",
			defaultUpscaleVersion: "v1.3.10",
			defaultNoticeVersion: "v1.3.10",
			defaultThemeVersion: "v1.5.0",
			defaultDanmakuDensityVersion: "v1.4.2",
			defaultSeekSecondsVersion: "v1.4.2",
			defaultHlsBufferVersion: "v1.4.10",
			hlsBufferSeconds: 300,
			rateBendEnabled: true,
			sfxEnabled: false,
			danmakuEnabled: false,
		});
		expect(settingsStore).not.toHaveProperty("defaultLocaleVersion");
		expect(settingsStore).not.toHaveProperty("defaultSfxVersion");
		expect(settingsStore).not.toHaveProperty("defaultDanmakuOpacityVersion");
		expect(settingsStore).not.toHaveProperty("defaultDanmakuEnabledVersion");
		expect(settingsStore).not.toHaveProperty("defaultUpscaleVersion");
		expect(settingsStore).not.toHaveProperty("defaultNoticeVersion");
		expect(settingsStore).not.toHaveProperty("defaultThemeVersion");
		expect(settingsStore).not.toHaveProperty("defaultDanmakuDensityVersion");
		expect(settingsStore).not.toHaveProperty("defaultSeekSecondsVersion");
		expect(settingsStore.sfxEnabled).toBe(false);
		expect(settingsStore.theme).toBe(Theme.obsidian);
		expect(settingsStore.danmakuEnabled).toBe(false);
		expect(settingsStore.chatOverlaySeconds).toBe(3);
		expect(settingsStore.presenceNoticeSeconds).toBe(1);
		expect(settingsStore.seekNoticeSeconds).toBe(1);
		expect(settingsStore.controlsHideSeconds).toBe(3);
		expect(settingsStore.hlsBufferSeconds).toBe(300);
		expect(settingsStore.rateBendEnabled).toBe(true);
		expect(settingsStore.danmakuOpacity).toBe(0.5);
	});

	it("keeps quiet reactions enabled by default, persists changes, and repairs damaged values", async () => {
		newStore();
		expect(settingsStore.quietReactionsEnabled).toBe(true);

		saved.set("settings", JSON.stringify({ quietReactionsEnabled: "false" }));
		await settingsStore.load();
		expect(settingsStore.quietReactionsEnabled).toBe(true);

		settingsStore.update({ quietReactionsEnabled: false });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.quietReactionsEnabled).toBe(false);
	});

	it("keeps original subtitles by default and remembers an explicit dialogue preference", async () => {
		newStore();
		expect(settingsStore.simpleCaptions).toBe(false);
		saved.set("settings", JSON.stringify({ simpleCaptions: "true" }));
		await settingsStore.load();
		expect(settingsStore.simpleCaptions).toBe(false);
		settingsStore.update({ simpleCaptions: true });
		const next = newStore();
		await next.load();
		expect(next.simpleCaptions).toBe(true);
	});

	it("moves the old dark and teal default themes to obsidian once and keeps picked themes", async () => {
		saved.set("settings", JSON.stringify({ theme: "dark", volume: 37 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.theme).toBe(Theme.obsidian);
		expect(settingsStore.volume).toBe(37);

		saved.set("settings", JSON.stringify({ theme: "teal", defaultThemeVersion: "v1.3.11" }));
		const fromTeal = newStore();
		await fromTeal.load();
		expect(fromTeal.theme).toBe(Theme.obsidian);

		// A theme the visitor picked is not the shipped default and stays theirs.
		saved.set("settings", JSON.stringify({ theme: "deepblue" }));
		const picked = newStore();
		await picked.load();
		expect(picked.theme).toBe(Theme.deepblue);

		// Once the marker is stored, picking dark or teal again is a choice that survives.
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ theme: Theme.dark });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.theme).toBe(Theme.dark);
	});

	it("mutes the old sound default once without changing language or other preferences", async () => {
		const previous = {
			locale: "en",
			volume: 37,
			muted: true,
			sfxEnabled: true,
			sfxVolume: 0.35,
			theme: Theme.deepblue,
			roomLayout: RoomLayoutMode.theater,
			chatOverlaySeconds: 3,
		};
		saved.set("settings", JSON.stringify({ ...previous, defaultLocaleVersion: "v0.15.0-cn3" }));
		newStore();
		await settingsStore.load();
		expect(settingsStore).toMatchObject({ ...previous, sfxEnabled: false });
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			...previous,
			sfxEnabled: false,
			defaultLocaleVersion: "v0.15.0-cn3",
			defaultSfxVersion: "v0.15.0-cn6",
		});
	});

	it.each([true, false])(
		"preserves a deliberate sound choice across visits: %s",
		async enabled => {
			const firstVisit = newStore();
			await firstVisit.load();
			firstVisit.update({
				sfxEnabled: enabled,
				sfxVolume: 0.23,
				locale: "en",
			});
			const nextVisit = newStore();
			await nextVisit.load();
			await nextVisit.load();
			expect(nextVisit.sfxEnabled).toBe(enabled);
			expect(nextVisit.sfxVolume).toBe(0.23);
			expect(nextVisit.locale).toBe("en");
		},
	);

	it.each([null, -1, 2, "0.5"])("rejects damaged saved sound settings: %s", async volume => {
		saved.set(
			"settings",
			JSON.stringify({
				defaultLocaleVersion: "v0.15.0-cn3",
				defaultSfxVersion: "v0.15.0-cn6",
				locale: "en",
				sfxEnabled: "true",
				sfxVolume: volume,
			}),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.sfxEnabled).toBe(false);
		expect(settingsStore.sfxVolume).toBe(0.8);
		expect(settingsStore.locale).toBe("en");
	});

	it.each([
		[0.8, 0.5],
		[0.3, 0.5],
		[0.4, 0.5],
		[0.6, 0.5],
	])("moves the shipped danmaku opacity default %s to %s once", async (stored, expected) => {
		saved.set(
			"settings",
			JSON.stringify({
				danmakuOpacity: stored,
				danmakuFontSize: "large",
				volume: 37,
				defaultLocaleVersion: "v0.15.0-cn3",
				defaultSfxVersion: "v0.15.0-cn6",
			}),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.danmakuOpacity).toBe(expected);
		expect(settingsStore.danmakuFontSize).toBe("large");
		expect(settingsStore.volume).toBe(37);
	});

	it("keeps a deliberately chosen danmaku opacity across visits", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ danmakuOpacity: 0.55 });
		const nextVisit = newStore();
		await nextVisit.load();
		await nextVisit.load();
		expect(nextVisit.danmakuOpacity).toBe(0.55);
	});

	it("moves the old danmaku-on default to off once and keeps a later choice", async () => {
		saved.set("settings", JSON.stringify({ danmakuEnabled: true, volume: 37 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.danmakuEnabled).toBe(false);
		expect(settingsStore.volume).toBe(37);

		// Once the marker is stored, turning danmaku on is a choice that survives.
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ danmakuEnabled: true });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.danmakuEnabled).toBe(true);
	});

	it("remembers the cinema dimmer preference and repairs damaged values", async () => {
		saved.set("settings", JSON.stringify({ cinemaDimmer: "true" }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.cinemaDimmer).toBe(false);

		settingsStore.update({ cinemaDimmer: true });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.cinemaDimmer).toBe(true);
	});

	it("keeps the rate-bend preference per device across visits", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		expect(firstVisit.rateBendEnabled).toBe(true);
		firstVisit.update({ rateBendEnabled: false });

		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.rateBendEnabled).toBe(false);
	});

	it.each([null, "false", 0])("repairs a damaged rate-bend setting: %s", async value => {
		saved.set("settings", JSON.stringify({ rateBendEnabled: value }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.rateBendEnabled).toBe(true);
	});

	it("persists viewing preferences across visits, including disabled message overlays", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({
			chatOverlaySeconds: 0,
			presenceNoticeSeconds: 0,
			seekNoticeSeconds: 2,
			controlsHideSeconds: 10,
			hlsBufferSeconds: 600,
		});
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.chatOverlaySeconds).toBe(0);
		expect(nextVisit.presenceNoticeSeconds).toBe(0);
		expect(nextVisit.seekNoticeSeconds).toBe(2);
		expect(nextVisit.controlsHideSeconds).toBe(10);
		expect(nextVisit.hlsBufferSeconds).toBe(600);
	});

	it("moves the shipped buffer target to 300 seconds once and keeps a chosen one", async () => {
		saved.set("settings", JSON.stringify({ hlsBufferSeconds: 120 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.hlsBufferSeconds).toBe(300);

		saved.set("settings", JSON.stringify({ hlsBufferSeconds: 60 }));
		const picked = newStore();
		await picked.load();
		expect(picked.hlsBufferSeconds).toBe(60);
	});

	it.each([null, -1, 100000, "5"])(
		"replaces invalid saved viewing durations with safe defaults: %s",
		async value => {
			saved.set(
				"settings",
				JSON.stringify({
					chatOverlaySeconds: value,
					presenceNoticeSeconds: value,
					seekNoticeSeconds: value,
					controlsHideSeconds: value,
					hlsBufferSeconds: value,
				}),
			);
			newStore();
			await settingsStore.load();
			expect(settingsStore.chatOverlaySeconds).toBe(3);
			expect(settingsStore.presenceNoticeSeconds).toBe(1);
			expect(settingsStore.seekNoticeSeconds).toBe(1);
			expect(settingsStore.controlsHideSeconds).toBe(3);
			expect(settingsStore.hlsBufferSeconds).toBe(300);
		},
	);

	it("moves the shipped notice durations to the shortest tier once", async () => {
		saved.set(
			"settings",
			JSON.stringify({
				chatOverlaySeconds: 5,
				presenceNoticeSeconds: 3,
				seekNoticeSeconds: 2,
				controlsHideSeconds: 10,
			}),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.chatOverlaySeconds).toBe(3);
		expect(settingsStore.presenceNoticeSeconds).toBe(1);
		// Only the exact old defaults move; a shorter or disabled choice stays.
		expect(settingsStore.seekNoticeSeconds).toBe(2);
		expect(settingsStore.controlsHideSeconds).toBe(10);
	});

	it("moves the shipped danmaku density default to medium once", async () => {
		saved.set("settings", JSON.stringify({ danmakuDensity: "high", volume: 37 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.danmakuDensity).toBe("medium");
		expect(settingsStore.volume).toBe(37);

		// A density the visitor picked is not the shipped default and stays theirs.
		saved.set("settings", JSON.stringify({ danmakuDensity: "low" }));
		const picked = newStore();
		await picked.load();
		expect(picked.danmakuDensity).toBe("low");
	});

	it("moves the shipped seek step default to seven seconds once", async () => {
		saved.set("settings", JSON.stringify({ seekSeconds: 10, volume: 37 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.seekSeconds).toBe(7);
		expect(settingsStore.volume).toBe(37);

		// Once the marker is stored, a step the visitor picks survives (including 10).
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ seekSeconds: 10 });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.seekSeconds).toBe(10);
	});

	it.each([null, -1, 100000, "5"])(
		"replaces an invalid saved seek step with the default: %s",
		async value => {
			saved.set("settings", JSON.stringify({ seekSeconds: value }));
			newStore();
			await settingsStore.load();
			expect(settingsStore.seekSeconds).toBe(7);
		},
	);

	it("migrates a returning English visitor while preserving their other settings and storage", async () => {
		const previous = {
			locale: "en",
			volume: 37,
			muted: true,
			audioBoost: 125,
			theme: Theme.deepblue,
			roomLayout: RoomLayoutMode.theater,
			swipeSeekSeconds: 30,
			sfxEnabled: false,
			defaultRoomSettings: { autoSkipSegmentCategories: ["intro"] },
		};
		saved.set("settings", JSON.stringify(previous));
		saved.set("token", "saved-login-token");
		saved.set("chat-draft", "稍后发送");
		newStore();
		await settingsStore.load();
		expect(settingsStore.$state).toMatchObject({ ...previous, locale: "zh-CN" });
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({ ...previous, locale: "zh-CN" });
		expect(vuetify.theme.global.name.value).toBe(Theme.deepblue);
		expect(saved.get("token")).toBe("saved-login-token");
		expect(saved.get("chat-draft")).toBe("稍后发送");
	});

	it("allows a deliberate language selection after migration to survive another visit", async () => {
		saved.set("settings", JSON.stringify({ locale: "en" }));
		const firstVisit = newStore();
		await firstVisit.load();
		expect(firstVisit.locale).toBe("zh-CN");
		firstVisit.update({ locale: "en", volume: 48 });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.locale).toBe("en");
		expect(nextVisit.volume).toBe(48);
		await nextVisit.load();
		expect(nextVisit.locale).toBe("en");
	});

	it("applies the new default when the saved migration version is older", async () => {
		saved.set(
			"settings",
			JSON.stringify({ locale: "en", defaultLocaleVersion: "v0.15.0-cn2" }),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.locale).toBe("zh-CN");
	});

	it.each(["invalid-json", "null", "[]", '"en"', "17"])(
		"loads usable defaults when saved settings are damaged: %s",
		async value => {
			saved.set("settings", value);
			newStore();
			await expect(settingsStore.load()).resolves.toBeUndefined();
			expect(settingsStore.locale).toBe("zh-CN");
			expect(settingsStore.volume).toBe(100);
		},
	);

	it("recovers an invalid saved locale even when the migration marker is current", async () => {
		saved.set(
			"settings",
			JSON.stringify({ locale: null, defaultLocaleVersion: "v0.15.0-cn3" }),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.locale).toBe("zh-CN");
	});

	it("keeps settings usable when browser storage is blocked", async () => {
		const blocked = () => {
			throw new DOMException("Storage disabled", "SecurityError");
		};
		storage.getItem.mockImplementation(blocked);
		storage.setItem.mockImplementation(blocked);
		newStore();
		await expect(settingsStore.load()).resolves.toBeUndefined();
		expect(settingsStore.locale).toBe("zh-CN");
		expect(() => settingsStore.update({ locale: "en" })).not.toThrow();
		expect(settingsStore.locale).toBe("en");
	});

	it("persists danmaku preferences across visits", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({
			danmakuEnabled: false,
			danmakuOpacity: 0.5,
			danmakuFontSize: "large",
			danmakuSpeed: 1.5,
			danmakuDisplayArea: "bottom",
			danmakuDensity: "low",
			danmakuBlockScroll: true,
			danmakuBlockColored: true,
			danmakuAntiCollision: false,
		});
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.$state).toMatchObject({
			danmakuEnabled: false,
			danmakuOpacity: 0.5,
			danmakuFontSize: "large",
			danmakuSpeed: 1.5,
			danmakuDisplayArea: "bottom",
			danmakuDensity: "low",
			danmakuBlockScroll: true,
			danmakuBlockTop: false,
			danmakuBlockBottom: false,
			danmakuBlockColored: true,
			danmakuAntiCollision: false,
		});
	});

	it.each([
		[-1, 0.1],
		[0, 0.1],
		[99, 1],
		["0.5", 0.5],
		[0.5, 0.5],
	])("clamps a saved danmaku opacity of %s to %s", async (stored, expected) => {
		saved.set("settings", JSON.stringify({ danmakuOpacity: stored }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.danmakuOpacity).toBe(expected);
	});

	it.each([
		["danmakuFontSize", "huge"],
		["danmakuSpeed", 3],
		["danmakuEnabled", "yes"],
		["danmakuBlockTop", null],
		["danmakuDisplayArea", "middle"],
		["danmakuDensity", "huge"],
	])("repairs a damaged danmaku setting: %s", async (key, value) => {
		saved.set("settings", JSON.stringify({ [key]: value }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.danmakuFontSize).toBe("medium");
		expect(settingsStore.danmakuSpeed).toBe(1);
		expect(settingsStore.danmakuEnabled).toBe(false);
		expect(settingsStore.danmakuBlockTop).toBe(false);
		expect(settingsStore.danmakuDisplayArea).toBe("full");
		expect(settingsStore.danmakuDensity).toBe("medium");
	});

	it("starts the series probe at ten episodes and keeps a chosen limit", async () => {
		newStore();
		await settingsStore.load();
		expect(settingsStore.seriesProbeLimit).toBe(10);

		settingsStore.update({ seriesProbeLimit: 20 });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.seriesProbeLimit).toBe(20);
	});

	it("repairs a damaged series probe limit", async () => {
		saved.set("settings", JSON.stringify({ seriesProbeLimit: 999 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.seriesProbeLimit).toBe(10);
	});

	it("persists the audio and display preferences across visits", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({
			audioEqPreset: "vocal",
			videoFillMode: "cover",
			videoMirror: true,
		});
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.$state).toMatchObject({
			audioEqPreset: "vocal",
			videoFillMode: "cover",
			videoMirror: true,
		});
	});

	it.each([
		["audioEqPreset", "loud"],
		["videoFillMode", "stretch"],
		["videoMirror", "yes"],
	])("repairs a damaged audio/display setting: %s", async (key, value) => {
		saved.set("settings", JSON.stringify({ [key]: value }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.audioEqPreset).toBe("off");
		expect(settingsStore.videoFillMode).toBe("contain");
		expect(settingsStore.videoMirror).toBe(false);
	});

	it("persists and clamps the floating chat size", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ chatWidth: 900, chatHeight: 50 });
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.chatWidth).toBe(MAX_CHAT_WIDTH);
		expect(nextVisit.chatHeight).toBe(MIN_CHAT_HEIGHT);

		nextVisit.update({ chatWidth: "wide", chatHeight: null } as never);
		expect(nextVisit.chatWidth).toBeNull();
		expect(nextVisit.chatHeight).toBeNull();
	});

	it("keeps a transient update out of the saved settings", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({ upscaleMode: "anime4k-quality" });
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			upscaleMode: "anime4k-quality",
		});

		// The auto-degrade ladder commits this way: the correction applies to this session,
		// and the user's own choice is what the next visit starts from.
		firstVisit.updateTransient({
			upscaleMode: "sharpen",
			upscaleScale: 1.5,
		});
		expect(firstVisit.upscaleMode).toBe("sharpen");
		expect(firstVisit.upscaleScale).toBe(1.5);
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			upscaleMode: "anime4k-quality",
			upscaleScale: "auto",
		});

		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.upscaleMode).toBe("anime4k-quality");
		expect(nextVisit.upscaleScale).toBe("auto");
	});

	it("keeps a transient degrade out of the saved tier when another setting changes", async () => {
		newStore();
		await settingsStore.load();
		settingsStore.update({ upscaleMode: "anime4k-quality" });
		settingsStore.updateTransient({
			upscaleMode: "sharpen",
			upscaleScale: 1.5,
		});

		// Any later persisted change (here: the volume) must write the visitor's pick.
		settingsStore.update({ volume: 42 });
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			volume: 42,
			upscaleMode: "anime4k-quality",
			upscaleScale: "auto",
		});

		// A change the visitor makes themselves still persists.
		settingsStore.update({ upscaleMode: "film" });
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({ upscaleMode: "film" });
	});

	it("does not mark a migration saved if storage rejects the settings write", async () => {
		saved.set("settings", JSON.stringify({ locale: "en", volume: 37 }));
		storage.setItem.mockImplementation(() => {
			throw new DOMException("Storage full", "QuotaExceededError");
		});
		const firstVisit = newStore();
		await firstVisit.load();
		expect(firstVisit.locale).toBe("zh-CN");
		expect(JSON.parse(saved.get("settings")!)).toEqual({ locale: "en", volume: 37 });
		storage.setItem.mockImplementation((key: string, value: string) => saved.set(key, value));
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.locale).toBe("zh-CN");
		expect(nextVisit.volume).toBe(37);
		expect(JSON.parse(saved.get("settings")!)).toMatchObject({
			locale: "zh-CN",
			defaultLocaleVersion: "v0.15.0-cn3",
		});
	});
});
