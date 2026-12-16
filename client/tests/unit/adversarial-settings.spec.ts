import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vuetify from "@/plugins/vuetify";
import { createTestPinia, useSettingsStore } from "@/store";
import { RoomLayoutMode, Theme } from "@/stores/settings";
import {
	getOneWayDelayMs,
	noteLatencySample,
	resetLatencySamples,
} from "@/util/connection-latency";

describe("corrupted persisted settings", () => {
	let saved: Map<string, string>;
	let settingsStore: ReturnType<typeof useSettingsStore>;
	const newStore = () => {
		createTestPinia();
		settingsStore = useSettingsStore();
		return settingsStore;
	};

	beforeEach(() => {
		saved = new Map();
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => saved.get(key) ?? null,
			setItem: (key: string, value: string) => saved.set(key, String(value)),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vuetify.theme.global.name.value = Theme.obsidian;
	});

	it("normalizes out-of-range and wrong-typed values instead of trusting storage", async () => {
		saved.set(
			"settings",
			JSON.stringify({
				volume: "loud",
				muted: "yes",
				audioBoost: 1e9,
				roomLayout: "bogus",
				theme: "bogus",
				enableAdapterSelector: "yes",
				sfxVolume: 99,
				danmakuOpacity: 99,
				upscaleStrength: 1e9,
				hlsBufferSeconds: 1e9,
				seriesProbeLimit: 1e9,
				danmakuApiBase: 42,
				notesPanelOpen: "yes",
			}),
		);

		newStore();
		await settingsStore.load();
		const state = settingsStore;

		expect(state.volume).toBe(100);
		expect(state.muted).toBe(false);
		expect(state.audioBoost).toBe(300);
		expect(state.roomLayout).toBe(RoomLayoutMode.default);
		expect(state.theme).toBe(Theme.obsidian);
		expect(state.enableAdapterSelector).toBe(false);
		expect(state.sfxVolume).toBe(0.8);
		expect(state.danmakuOpacity).toBe(1);
		expect(state.upscaleStrength).toBeLessThanOrEqual(2);
		expect(state.hlsBufferSeconds).toBe(300);
		expect(state.danmakuApiBase).toBe("");
		expect(state.notesPanelOpen).toBe(true);
	});

	it("survives invalid JSON and arrays in storage", async () => {
		for (const value of ["not json", "[]", "null", '"string"', "42"]) {
			saved.set("settings", value);
			newStore();
			await expect(settingsStore.load()).resolves.toBeUndefined();
			expect(Number.isFinite(settingsStore.volume)).toBe(true);
			expect(settingsStore.volume).toBe(100);
		}
	});

	it("keeps a valid but unusual choice", async () => {
		saved.set(
			"settings",
			JSON.stringify({
				volume: 0,
				muted: true,
				audioBoost: 150,
				roomLayout: RoomLayoutMode.theater,
				theme: Theme.oled,
			}),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.volume).toBe(0);
		expect(settingsStore.muted).toBe(true);
		expect(settingsStore.audioBoost).toBe(150);
		expect(settingsStore.roomLayout).toBe(RoomLayoutMode.theater);
		expect(settingsStore.theme).toBe(Theme.oled);
	});
});

describe("latency sample boundary", () => {
	beforeEach(() => resetLatencySamples());

	it("ignores non-finite, negative and implausible samples", () => {
		for (const value of [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			-1,
			5001,
		]) {
			noteLatencySample(value, 1000);
		}
		expect(getOneWayDelayMs(1000)).toBe(0);

		noteLatencySample(100, 1000);
		expect(getOneWayDelayMs(1000)).toBe(50);
	});

	it("uses the smallest recent sample and expires stale samples", () => {
		noteLatencySample(400, 1000);
		noteLatencySample(100, 1001);
		noteLatencySample(300, 1002);
		expect(getOneWayDelayMs(1002)).toBe(50);
		expect(getOneWayDelayMs(1002 + 180_001)).toBe(0);
	});
});
