import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vuetify from "@/plugins/vuetify";
import { createTestPinia, useSettingsStore } from "@/store";
import {
	DEFAULT_UPSCALE_STRENGTH,
	PHONE_UPSCALE_STRENGTH,
	type SettingsState,
	Theme,
} from "@/stores/settings";

describe("video enhancement settings", () => {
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
		vuetify.theme.global.name.value = Theme.dark;
	});

	it("defaults to the automatic render size and keeps stepping down if measured slow", async () => {
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleStrength).toBe(DEFAULT_UPSCALE_STRENGTH);
		expect(settingsStore.upscaleScale).toBe("auto");
		expect(settingsStore.upscaleAutoDegrade).toBe(true);
	});

	it("leaves the enhancement off by default on every device", async () => {
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleMode).toBe("off");
		expect(settingsStore.upscaleStrength).toBe(DEFAULT_UPSCALE_STRENGTH);
	});

	it("turns the machine-set phone default back off once", async () => {
		// The early phone default stored exactly this pair; it was never a choice.
		saved.set(
			"settings",
			JSON.stringify({
				upscaleMode: "sharpen",
				upscaleStrength: PHONE_UPSCALE_STRENGTH,
			}),
		);
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleMode).toBe("off");
		expect(settingsStore.upscaleStrength).toBe(DEFAULT_UPSCALE_STRENGTH);
	});

	it("keeps any tier the visitor picked, even at the old phone strength", async () => {
		// Only the exact machine-set value is moved; everything else is a choice.
		saved.set("settings", JSON.stringify({ upscaleMode: "sharpen", upscaleStrength: 1.1 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleMode).toBe("sharpen");
		expect(settingsStore.upscaleStrength).toBe(1.1);
	});

	it("never overrides a tier the visitor already picked, including off", async () => {
		saved.set("settings", JSON.stringify({ upscaleMode: "off", upscaleStrength: 1.2 }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleMode).toBe("off");
		expect(settingsStore.upscaleStrength).toBe(1.2);
	});

	it("migrates a session only once", async () => {
		saved.set(
			"settings",
			JSON.stringify({ upscaleMode: "sharpen", upscaleStrength: PHONE_UPSCALE_STRENGTH }),
		);
		const firstVisit = newStore();
		await firstVisit.load();
		expect(firstVisit.upscaleMode).toBe("off");
		// The marker is stored now, so picking the tier again at the same strength sticks.
		firstVisit.update({
			upscaleMode: "sharpen",
			upscaleStrength: PHONE_UPSCALE_STRENGTH,
		});
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.upscaleMode).toBe("sharpen");
	});

	it("persists deliberate enhancement choices across visits", async () => {
		const firstVisit = newStore();
		await firstVisit.load();
		firstVisit.update({
			upscaleMode: "sharpen",
			upscaleStrength: 1.1,
			upscaleScale: 0.5,
			upscaleAutoDegrade: false,
		});
		const nextVisit = newStore();
		await nextVisit.load();
		expect(nextVisit.upscaleMode).toBe("sharpen");
		expect(nextVisit.upscaleStrength).toBe(1.1);
		expect(nextVisit.upscaleScale).toBe(0.5);
		expect(nextVisit.upscaleAutoDegrade).toBe(false);
	});

	it.each([null, -1, 5, "0.5", Number.NaN])(
		"rejects a damaged saved strength: %s",
		async strength => {
			saved.set("settings", JSON.stringify({ upscaleStrength: strength }));
			newStore();
			await settingsStore.load();
			expect(settingsStore.upscaleStrength).toBe(DEFAULT_UPSCALE_STRENGTH);
		},
	);

	it.each([2.2, "3", null, "huge"])(
		"rejects a damaged saved render scale: %s",
		async upscaleScale => {
			saved.set("settings", JSON.stringify({ upscaleScale }));
			newStore();
			await settingsStore.load();
			expect(settingsStore.upscaleScale).toBe("auto");
		},
	);

	it.each(["yes", 1, null])(
		"rejects a damaged saved auto-degrade flag: %s",
		async upscaleAutoDegrade => {
			saved.set("settings", JSON.stringify({ upscaleAutoDegrade }));
			newStore();
			await settingsStore.load();
			expect(settingsStore.upscaleAutoDegrade).toBe(true);
		},
	);

	it("accepts every scale the degrade ladder can store", async () => {
		// The ladder writes these directly; a value it cannot read back would be reset
		// to "auto" and the step would silently do nothing.
		for (const scale of [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, "auto"] as const) {
			newStore();
			await settingsStore.load();
			settingsStore.update({ upscaleScale: scale });
			expect(settingsStore.upscaleScale).toBe(scale);
		}
	});

	it("persists every enhancement mode, including the heavy AI tier", async () => {
		// The degrade ladder also writes anime4k when the quality tier gives way, so
		// every value it can produce has to survive a reload.
		for (const mode of ["sharpen", "film", "anime4k", "anime4k-quality"] as const) {
			saved.clear();
			const first = newStore();
			await first.load();
			first.update({ upscaleMode: mode });
			const next = newStore();
			await next.load();
			expect(next.upscaleMode).toBe(mode);
		}
	});

	it.each(["anime4k-extreme", 3, null])("rejects a damaged saved mode: %s", async upscaleMode => {
		saved.set("settings", JSON.stringify({ upscaleMode }));
		newStore();
		await settingsStore.load();
		expect(settingsStore.upscaleMode).toBe("off");
	});
});

/**
 * The auto-degrade ladder corrects the tier for this session only. Saving the settings
 * dialog used to commit the whole state, including those corrected values, and
 * `rememberPersistedTransient` then recorded the degraded tier as the visitor's own pick —
 * so one save while a device had stepped down replaced "anime4k" with "sharpen" forever.
 * The dialog no longer sends the upscale pair at all; this pins the store contract it
 * depends on.
 */
describe("session-only upscale corrections", () => {
	let saved: Map<string, string>;
	const storage = {
		getItem: (key: string) => saved.get(key) ?? null,
		setItem: (key: string, value: string) => void saved.set(key, String(value)),
	};

	beforeEach(() => {
		saved = new Map();
		vi.stubGlobal("localStorage", storage);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("keeps the visitor's own tier when a transient correction is in effect", async () => {
		createTestPinia();
		const settingsStore = useSettingsStore();
		await settingsStore.load();
		settingsStore.update({ upscaleMode: "anime4k", upscaleScale: "auto" });
		// The ladder steps the session down without touching the stored preference.
		settingsStore.updateTransient({ upscaleMode: "sharpen" });
		expect(settingsStore.upscaleMode).toBe("sharpen");

		// A later save of an unrelated setting must not carry the correction into storage.
		settingsStore.update({ danmakuOpacity: 0.5 });
		const persisted = JSON.parse(saved.get("settings") ?? "{}");
		expect(persisted.upscaleMode).toBe("anime4k");
	});
});
