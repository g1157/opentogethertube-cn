import { describe, expect, it, vi } from "vitest";
import { defineComponent, nextTick } from "vue";
import { PlayerStatus, Role, Visibility } from "ott-common/models/types";
import { Grants, parseIntoGrantMask } from "ott-common/permissions";
import { API } from "@/common-http";
import RoomCommandPalette from "@/components/RoomCommandPalette.vue";
import RoomVisibilityMenu from "@/components/RoomVisibilityMenu.vue";
import Home from "@/views/Home.vue";
import { useVolume } from "@/components/composables";
import { createPlayerGestures } from "@/util/player-gestures";
import {
	formatAutoQualityDisplay,
	formatCaptionTrack,
	formatQualityTrack,
} from "@/util/media-format";
import { meetsPasswordPolicy } from "@/util/password-policy";
import { useStore } from "@/store";
import { Theme } from "@/stores/settings";
import { flush, mountComponent } from "./component-test-utils";

const t = (key: string, params?: Record<string, unknown>) =>
	params ? `${key}:${JSON.stringify(params)}` : key;

describe("media-format helpers", () => {
	it("handles negative HLS/DASH active quality index without crashing", () => {
		const tracks = [{ height: 1080, width: 1920 }];
		expect(formatAutoQualityDisplay(tracks, -1, -1, t)).toBe("player.settings.auto");
		expect(formatAutoQualityDisplay(tracks, -1, 99, t)).toBe("player.settings.auto");
		expect(formatAutoQualityDisplay(tracks, -1, 0, t)).toContain("1080p");
	});

	it("never duplicates the p suffix when a track label already ends with p", () => {
		expect(
			formatQualityTrack(
				{ height: 1080, width: 1920, label: "1080p" as unknown as number },
				t,
			),
		).not.toContain("1080pp");
		expect(formatQualityTrack({ height: 720, width: 1280, label: 720 }, t)).toContain("720p");
	});

	it("falls back safely when caption srclang is not a valid BCP 47 tag", () => {
		expect(formatCaptionTrack({ srclang: "invalid_tag_!!!" }, t)).toBe("invalid_tag_!!!");
		expect(formatCaptionTrack(undefined, t)).toBe("player.settings.unknown");
	});
});

describe("meetsPasswordPolicy", () => {
	it("requires at least 8 characters and 2 character classes", () => {
		expect(meetsPasswordPolicy("short1!")).toBe(false);
		expect(meetsPasswordPolicy("alllowercase")).toBe(false);
		expect(meetsPasswordPolicy("12345678")).toBe(false);
		expect(meetsPasswordPolicy("password1")).toBe(true);
		expect(meetsPasswordPolicy("new-password")).toBe(true);
	});
});

describe("player-gestures rotated fallback and pointer filtering", () => {
	function makeSurface(rotated: boolean) {
		const host = document.createElement("div");
		if (rotated) {
			host.className = "player-rotated";
		}
		const surface = document.createElement("div");
		surface.getBoundingClientRect = () =>
			({
				left: 0,
				top: 0,
				right: 400,
				bottom: 800,
				width: 400,
				height: 800,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			}) as DOMRect;
		host.appendChild(surface);
		return surface;
	}

	function pointerEvent(
		target: HTMLElement,
		opts: { pointerType: string; clientX: number; clientY: number; pointerId?: number },
	): PointerEvent {
		return {
			isPrimary: true,
			pointerId: opts.pointerId ?? 1,
			pointerType: opts.pointerType,
			button: 0,
			clientX: opts.clientX,
			clientY: opts.clientY,
			currentTarget: target,
			target,
			preventDefault: vi.fn(),
		} as unknown as PointerEvent;
	}

	it("rotates swipe coordinates under .player-rotated so visual right seeks forward", () => {
		const onSeek = vi.fn();
		const surface = makeSurface(true);
		const gestures = createPlayerGestures({
			getPosition: () => 100,
			getBounds: () => ({ start: 0, end: 600 }),
			getSeekStep: () => 10,
			canSeek: () => true,
			isPlaying: () => true,
			onTap: vi.fn(),
			onDoubleTap: vi.fn(),
			onDoubleClick: vi.fn(),
			onSeek,
			onSeekDenied: vi.fn(),
			onHoldStart: () => true,
			onHoldEnd: vi.fn(),
			canAdjustLevels: () => true,
		});

		// Under 90deg clockwise CSS rotation, dragging down (+Y) is visually dragging right (+seek).
		gestures.pointerDown(
			pointerEvent(surface, { pointerType: "touch", clientX: 200, clientY: 100 }),
		);
		gestures.pointerMove(
			pointerEvent(surface, { pointerType: "touch", clientX: 200, clientY: 220 }),
		);
		gestures.pointerUp(
			pointerEvent(surface, { pointerType: "touch", clientX: 200, clientY: 220 }),
		);

		expect(onSeek).toHaveBeenCalledTimes(1);
		expect(onSeek.mock.calls[0][0]).toBeGreaterThan(100);
	});

	it("ignores mouse vertical drags for touch brightness/volume levels", () => {
		const onLevelStart = vi.fn();
		const onLevelMove = vi.fn();
		const surface = makeSurface(false);
		const gestures = createPlayerGestures({
			getPosition: () => 100,
			getBounds: () => ({ start: 0, end: 600 }),
			getSeekStep: () => 10,
			canSeek: () => true,
			isPlaying: () => true,
			onTap: vi.fn(),
			onDoubleTap: vi.fn(),
			onDoubleClick: vi.fn(),
			onSeek: vi.fn(),
			onSeekDenied: vi.fn(),
			onHoldStart: () => true,
			onHoldEnd: vi.fn(),
			canAdjustLevels: () => true,
			onLevelStart,
			onLevelMove,
		});

		gestures.pointerDown(
			pointerEvent(surface, { pointerType: "mouse", clientX: 100, clientY: 300 }),
		);
		gestures.pointerMove(
			pointerEvent(surface, { pointerType: "mouse", clientX: 100, clientY: 200 }),
		);
		gestures.pointerUp(
			pointerEvent(surface, { pointerType: "mouse", clientX: 100, clientY: 200 }),
		);

		expect(onLevelStart).not.toHaveBeenCalled();
		expect(onLevelMove).not.toHaveBeenCalled();
	});
});

describe("RoomCommandPalette component", () => {
	it("parses absolute and relative timestamps and switches themes", async () => {
		const { wrapper, store } = mountComponent(RoomCommandPalette, {
			props: { modelValue: true, danmakuAvailable: true, canToggleSidebar: true },
		});
		store.commit("room/SYNC", {
			currentSource: { service: "direct", id: "https://example.test/v.mp4", length: 1800 },
		});
		await flush();

		const input = document.querySelector<HTMLInputElement>(
			'[data-cy="command-palette-input"]',
		)!;
		expect(input).not.toBeNull();

		input.value = "12:34";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		document.querySelector<HTMLButtonElement>('[data-cy="cmd-item-seek-absolute"]')!.click();
		await nextTick();
		expect(wrapper.emitted("seek-to")).toEqual([[754]]);

		input.value = "+2m";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		document.querySelector<HTMLButtonElement>('[data-cy="cmd-item-seek-relative"]')!.click();
		await nextTick();
		expect(wrapper.emitted("seek-delta")).toEqual([[120]]);

		input.value = "oled";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		document.querySelector<HTMLButtonElement>('[data-cy="cmd-item-theme-oled"]')!.click();
		await nextTick();
		expect(store.state.settings.theme).toBe(Theme.oled);
		wrapper.unmount();
	});

	it("keeps playback shortcuts visible when idle and supports speed, volume and multi-token search", async () => {
		const { wrapper, store } = mountComponent(RoomCommandPalette, {
			props: {
				modelValue: true,
				danmakuAvailable: false,
				captionsSupported: false,
				pipSupported: true,
				canToggleSidebar: true,
			},
		});
		store.commit("room/SYNC", { currentSource: null });
		await flush();

		const idlePlay = document.querySelector<HTMLButtonElement>(
			'[data-cy="cmd-item-play-pause"]',
		)!;
		expect(idlePlay).not.toBeNull();
		expect(idlePlay.getAttribute("aria-disabled")).toBe("true");
		idlePlay.click();
		await nextTick();
		expect(wrapper.emitted("toggle-playback")).toBeUndefined();

		store.commit("room/SYNC", {
			currentSource: { service: "direct", id: "https://example.test/v.mp4", length: 1000 },
		});
		await flush();
		expect(
			document
				.querySelector<HTMLButtonElement>('[data-cy="cmd-item-play-pause"]')!
				.getAttribute("aria-disabled"),
		).toBeNull();

		const input = document.querySelector<HTMLInputElement>(
			'[data-cy="command-palette-input"]',
		)!;

		input.value = "1.5x";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		document.querySelector<HTMLButtonElement>('[data-cy="cmd-item-set-rate-direct"]')!.click();
		await nextTick();
		expect(wrapper.emitted("set-rate")).toEqual([[1.5]]);

		input.value = "vol 60";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		document
			.querySelector<HTMLButtonElement>('[data-cy="cmd-item-set-volume-direct"]')!
			.click();
		await nextTick();
		expect(wrapper.emitted("set-volume")).toEqual([[60]]);

		input.value = "upscale anime4k";
		input.dispatchEvent(new Event("input"));
		await nextTick();
		expect(document.querySelector('[data-cy="cmd-item-upscale-anime4k"]')).not.toBeNull();
		wrapper.unmount();
	});
});

describe("useVolume muted hydration and two-way store sync", () => {
	it("preserves muted state on mount without accidentally unmuting from saved volume", async () => {
		let captured!: ReturnType<typeof useVolume>;
		const Child = defineComponent({
			setup() {
				captured = useVolume();
				return () => null;
			},
		});
		const Harness = defineComponent({
			components: { Child },
			setup() {
				useStore().commit("settings/UPDATE", { volume: 65, muted: true });
			},
			template: "<Child />",
		});
		const { store } = mountComponent(Harness);
		await nextTick();

		expect(captured.isMuted.value).toBe(true);
		expect(captured.volume.value).toBe(0);
		expect(store.state.settings.muted).toBe(true);
		expect(store.state.settings.volume).toBe(65);

		// External store updates (e.g. swipe or preferences) flow back into the volume singleton.
		store.commit("settings/UPDATE", { muted: false, volume: 42 });
		await nextTick();
		expect(captured.isMuted.value).toBe(false);
		expect(captured.volume.value).toBe(42);
	});
});

describe("RoomVisibilityMenu in-place popover", () => {
	it("updates visibility immediately in place and emits open-settings on demand", async () => {
		const patchSpy = vi
			.spyOn(API, "patch")
			.mockResolvedValue({ data: { success: true } } as any);
		try {
			const { wrapper, store } = mountComponent(RoomVisibilityMenu);
			store.commit("room/SYNC", { name: "cinema-1", visibility: Visibility.Public });
			store.state.users.users = new Map([
				[
					"u1",
					{
						id: "u1",
						name: "Host",
						isLoggedIn: true,
						role: Role.Owner,
						isYou: true,
						status: PlayerStatus.ready,
					},
				],
			]);
			store.state.users.you = { id: "u1" };
			await flush();

			await wrapper.get('[data-cy="room-visibility"]').trigger("click");
			await flush();
			const unlistedBtn = document.querySelector<HTMLButtonElement>(
				'[data-cy="visibility-option-unlisted"]',
			)!;
			expect(unlistedBtn).not.toBeNull();
			unlistedBtn.click();
			await flush();

			expect(patchSpy).toHaveBeenCalledWith("/room/cinema-1", {
				visibility: Visibility.Unlisted,
			});
			expect(store.state.room.visibility).toBe(Visibility.Unlisted);

			await wrapper.get('[data-cy="room-visibility"]').trigger("click");
			await flush();
			document
				.querySelector<HTMLButtonElement>('[data-cy="visibility-open-settings"]')!
				.click();
			await flush();
			expect(wrapper.emitted("open-settings")).toHaveLength(1);
			wrapper.unmount();
		} finally {
			patchSpy.mockRestore();
		}
	});

	it("shows a read-only notice when viewer cannot change visibility", async () => {
		const { wrapper, store } = mountComponent(RoomVisibilityMenu);
		store.commit("room/SYNC", { name: "cinema-2", visibility: Visibility.Public });
		store.state.users.users = new Map([
			[
				"u2",
				{
					id: "u2",
					name: "Guest",
					isLoggedIn: false,
					role: Role.UnregisteredUser,
					isYou: true,
					status: PlayerStatus.ready,
				},
			],
		]);
		store.state.users.you = { id: "u2" };
		store.state.room.grants = new Grants();
		store.state.room.grants.setRoleGrants(
			Role.UnregisteredUser,
			parseIntoGrantMask(["*"]) ^ parseIntoGrantMask(["configure-room"]),
		);
		await flush();

		await wrapper.get('[data-cy="room-visibility"]').trigger("click");
		await flush();
		expect(document.querySelector('[data-cy="visibility-readonly-note"]')).not.toBeNull();
		const btn = document.querySelector<HTMLButtonElement>(
			'[data-cy="visibility-option-unlisted"]',
		)!;
		expect(btn.disabled).toBe(true);
		wrapper.unmount();
	});
});

describe("Home product landing page", () => {
	it("supports joining by room name or pasted room URL", async () => {
		const { wrapper, router } = mountComponent(Home);
		const pushSpy = vi.spyOn(router, "push").mockResolvedValue(undefined);
		try {
			const input = wrapper.get('[data-cy="quick-join-input"]');
			await input.setValue("movie-night");
			await wrapper.get("form.quick-join").trigger("submit");
			expect(pushSpy).toHaveBeenCalledWith({
				name: "room",
				params: { roomId: "movie-night" },
			});

			await input.setValue("https://cinema.example.com/room/friday-film?ref=invite");
			await wrapper.get("form.quick-join").trigger("submit");
			expect(pushSpy).toHaveBeenLastCalledWith({
				name: "room",
				params: { roomId: "friday-film" },
			});
			wrapper.unmount();
		} finally {
			pushSpy.mockRestore();
		}
	});
});
