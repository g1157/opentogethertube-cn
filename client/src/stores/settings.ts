import type { RoomSettings } from "ott-common";
import { defineStore } from "pinia";
import vuetify from "@/plugins/vuetify";
import { detectLocale } from "@/util/detect-locale";
import { applyThemeColor } from "@/util/theme-color";

export const CHAT_OVERLAY_SECONDS_OPTIONS = [0, 3, 5, 10, 20] as const;
export const ROOM_NOTICE_SECONDS_OPTIONS = [0, 1, 2, 3, 5, 10, 20] as const;
export const CONTROLS_HIDE_SECONDS_OPTIONS = [2, 3, 5, 10] as const;
/** How far one seek goes — a swipe or an arrow key, one shared setting. 7 is the default. */
export const SEEK_SECONDS_OPTIONS = [5, 7, 10, 30] as const;
/**
 * Forward buffering target for the players that own their buffer (HLS and DASH). The value is
 * the target, not a hard cap: a fast connection keeps loading past it, up to a byte budget
 * that follows the device's memory. 300s is for long films on a stable line.
 */
export const HLS_BUFFER_SECONDS_OPTIONS = [60, 120, 300, 600] as const;
/** Default leans deep: a room stall pauses everyone, and the target is not a hard cap. */
export const DEFAULT_HLS_BUFFER_SECONDS: (typeof HLS_BUFFER_SECONDS_OPTIONS)[number] = 300;
/**
 * How many episodes after the current one the add-preview probe may check in a single
 * manual run. The probe only walks forward, so this is the whole request budget.
 */
export const SERIES_PROBE_LIMIT_OPTIONS = [5, 10, 20, 30, 50] as const;
export const DEFAULT_SERIES_PROBE_LIMIT: (typeof SERIES_PROBE_LIMIT_OPTIONS)[number] = 10;
export const UPSCALE_MODES = [
	"off",
	"sharpen",
	"film",
	"anime4k",
	"anime4k-quality",
	// mpv's "Mode A+A (HQ)" chain on WebGL2, for devices without a usable WebGPU. Heavier than
	// everything else here: about 55 passes per frame.
	"anime4k-ultra",
] as const;
/**
 * "anime4k-quality" runs the heavier A+A preset (Restore -> Upscale -> Restore -> Upscale)
 * instead of the fast one. Same upscale, roughly double the GPU cost, WebGPU only.
 */
export type UpscaleMode = (typeof UPSCALE_MODES)[number];

/**
 * What the enhancement layer renders. "off" never mounts the layer, so the layer only
 * ever sees the three rendering tiers.
 */
export function enhancementLayerMode(mode: UpscaleMode): Exclude<UpscaleMode, "off"> {
	return mode === "off" ? "sharpen" : mode;
}

/** Render multipliers for the enhancement canvas; "auto" follows the displayed box. */
export const UPSCALE_SCALES = ["auto", 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3] as const;
export const MIN_UPSCALE_STRENGTH = 0.4;
export const MAX_UPSCALE_STRENGTH = 1.2;
/**
 * The shader clamps every sharpened pixel to its neighbourhood, so the top of the range
 * cannot halo; the default sits high enough that the tier is actually visible.
 */
export const DEFAULT_UPSCALE_STRENGTH = 0.9;
/**
 * What the early phone default used to store. Kept as the fingerprint of that machine-set
 * value: the one-time migration in `load` resets a session carrying exactly this strength
 * (with the "sharpen" tier), and never a value the visitor picked.
 */
export const PHONE_UPSCALE_STRENGTH = 0.4;

/**
 * External danmaku (bullet comments) fetched for girigiri sources. Speeds multiply the
 * reference 8 s traverse (higher is faster), so users can calm a busy track down.
 */
export const DANMAKU_SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/**
 * Default opacity of the comment layer: half, so the picture stays readable underneath on
 * a bright scene while the text keeps its contrast against a dark one.
 */
export const DEFAULT_DANMAKU_OPACITY = 0.5;
export const DANMAKU_FONT_SIZE_OPTIONS = ["small", "medium", "large"] as const;
/**
 * Which part of the picture the comments may use. "top"/"bottom" halve the lane band, the
 * way Bilibili's 显示区域 does, so a half-screen of subtitles or a face stays readable.
 */
export const DANMAKU_AREAS = ["full", "top", "bottom"] as const;
export type DanmakuArea = (typeof DANMAKU_AREAS)[number];
/**
 * How many comments are let through per second. "high" keeps the historical behavior
 * (every comment the lanes can hold); the shipped default is "medium" (8/s), which keeps
 * a busy track readable without gutting it.
 */
export const DANMAKU_DENSITY_OPTIONS = ["low", "medium", "high"] as const;
export type DanmakuDensity = (typeof DANMAKU_DENSITY_OPTIONS)[number];
export const DANMAKU_MAX_PER_SECOND: Record<DanmakuDensity, number> = {
	low: 3,
	medium: 8,
	high: Number.POSITIVE_INFINITY,
};

/**
 * Tone presets for this device's audio graph (Web Audio peaking filters over the source's
 * own mix). "off" leaves the mix untouched; the rest are per-device listening corrections.
 */
export const AUDIO_EQ_PRESETS = ["off", "bass", "vocal"] as const;
export type AudioEqPreset = (typeof AUDIO_EQ_PRESETS)[number];

/** How the picture fills the player box; "cover" crops the edges instead of letterboxing. */
export const VIDEO_FILL_MODES = ["contain", "cover"] as const;
export type VideoFillMode = (typeof VIDEO_FILL_MODES)[number];

/** Desktop companion sidebar width bounds (pixels); null means responsive default. */
export const MIN_SIDEBAR_WIDTH = 260;
export const MAX_SIDEBAR_WIDTH = 520;
export const MIN_CHAT_WIDTH = 240;
export const MAX_CHAT_WIDTH = 720;
export const MIN_CHAT_HEIGHT = 180;
export const MAX_CHAT_HEIGHT = 900;

export interface SettingsState {
	volume: number;
	muted: boolean;
	audioBoost: number;
	locale: string;
	roomLayout: RoomLayoutMode;
	theme: Theme;
	sfxEnabled: boolean;
	sfxVolume: number;
	/** Show subtle floating reactions sent by viewers in the room. */
	quietReactionsEnabled: boolean;
	defaultRoomSettings?: DefaultRoomSettings;
	enableAdapterSelector: boolean;
	/** How far one seek goes, whatever asked for it: a swipe or an arrow key. */
	seekSeconds: (typeof SEEK_SECONDS_OPTIONS)[number];
	chatOverlaySeconds: (typeof CHAT_OVERLAY_SECONDS_OPTIONS)[number];
	presenceNoticeSeconds: (typeof ROOM_NOTICE_SECONDS_OPTIONS)[number];
	seekNoticeSeconds: (typeof ROOM_NOTICE_SECONDS_OPTIONS)[number];
	controlsHideSeconds: (typeof CONTROLS_HIDE_SECONDS_OPTIONS)[number];
	hlsBufferSeconds: (typeof HLS_BUFFER_SECONDS_OPTIONS)[number];
	/** Rate bending while catching up with the room; a per-device preference, on by default. */
	rateBendEnabled: boolean;
	/** Maximum episodes one manual same-series probe checks, counting forward only. */
	seriesProbeLimit: (typeof SERIES_PROBE_LIMIT_OPTIONS)[number];
	upscaleMode: UpscaleMode;
	upscaleStrength: number;
	upscaleScale: (typeof UPSCALE_SCALES)[number];
	upscaleAutoDegrade: boolean;
	/** External danmaku (bullet comments) for the current source; every value applies per device. */
	danmakuEnabled: boolean;
	/** Dim non-screen room UI while watching; remembered per device. */
	cinemaDimmer: boolean;
	danmakuOpacity: number;
	danmakuFontSize: (typeof DANMAKU_FONT_SIZE_OPTIONS)[number];
	danmakuSpeed: (typeof DANMAKU_SPEED_OPTIONS)[number];
	/** Part of the picture the comments may use. */
	danmakuDisplayArea: DanmakuArea;
	/** Comments per second; the excess is dropped. */
	danmakuDensity: DanmakuDensity;
	danmakuBlockScroll: boolean;
	danmakuBlockTop: boolean;
	danmakuBlockBottom: boolean;
	danmakuBlockColored: boolean;
	danmakuAntiCollision: boolean;
	/** Base URL of a self-hosted danmu_api aggregator (with its token); empty disables it. */
	danmakuApiBase: string;
	/** Audio tone preset for this device; applied through the player's Web Audio graph. */
	audioEqPreset: AudioEqPreset;
	/** How the picture fills the player box on this device. */
	videoFillMode: VideoFillMode;
	videoMirror: boolean;
	largeCaptions: boolean;
	boxedCaptions: boolean;
	simpleCaptions: boolean;
	/** Desktop only: whether the room notes panel is expanded next to the video. */
	notesPanelOpen: boolean;
	/** Floating chat panel size in pixels; null keeps the responsive default. */
	chatWidth: number | null;
	chatHeight: number | null;
	/** Desktop only: user-resized companion sidebar width in px, or null for auto default. */
	sidebarWidth: number | null;
}

export type DefaultRoomSettings = Pick<RoomSettings, "autoSkipSegmentCategories">;

export enum RoomLayoutMode {
	default = "default",
	theater = "theater",
}

export enum Theme {
	obsidian = "obsidian",
	dark = "dark",
	light = "light",
	deepred = "deepred",
	deepblue = "deepblue",
	greenslate = "greenslate",
	strawberry = "strawberry",
	violet = "violet",
	teal = "teal",
	oled = "oled",
	mint = "mint",
}

export const ALL_THEMES = Object.keys(Theme).filter(key => Theme[key]);

/** Themes painted on a light background; anything that adapts to the page needs this list. */
export const LIGHT_THEMES: string[] = [Theme.light, Theme.strawberry, Theme.mint];

const DEFAULT_LOCALE_VERSION = "v0.15.0-cn3";
const DEFAULT_SFX_VERSION = "v0.15.0-cn6";
// Every shipped default so far (80%, then 30%, then 40%, then 60%) moves once to 50%,
// while a deliberately chosen value is left alone. Half opacity keeps the text readable
// over a bright picture without turning the frame into a wall of white.
const DEFAULT_DANMAKU_OPACITY_VERSION = "v1.5.7";
// Danmaku now starts hidden: a session carrying the old default (visible, or no value at
// all) moves to off once; once the marker is stored, turning it on is a choice.
const DEFAULT_DANMAKU_ENABLED_VERSION = "v1.4.1";
// Early releases started phones on the light tier by themselves; sessions carrying exactly
// that machine-set pair are moved back to off once, and only once.
const DEFAULT_UPSCALE_VERSION = "v1.3.10";
// The room notices and the collapsed-chat overlay now start at the shortest tier that
// still shows (3s overlay, 1s join/leave and seek); the longer durations earlier releases
// shipped (5s overlay, 3s join/leave and seek) move there once.
const DEFAULT_NOTICE_VERSION = "v1.3.10";
// The default theme moved from dark -> teal -> obsidian; previously shipped defaults move
// once, and any theme the visitor picked themselves is left alone.
const DEFAULT_THEME_VERSION = "v1.5.0";
// The danmaku density now starts at 适中 and the seek step at 7 seconds; the previously
// shipped defaults (密集 / 10s) move once, and a value the visitor picked stays theirs.
const DEFAULT_DANMAKU_DENSITY_VERSION = "v1.4.2";
const DEFAULT_SEEK_SECONDS_VERSION = "v1.4.2";
// The buffer target shipped as 120s; that exact value moves once to 300s, while a value
// the visitor picked themselves (including 60 or 600) stays theirs.
const DEFAULT_HLS_BUFFER_VERSION = "v1.4.10";
type StoredSettings = Partial<SettingsState> & {
	defaultLocaleVersion?: string;
	defaultSfxVersion?: string;
	defaultDanmakuOpacityVersion?: string;
	defaultDanmakuEnabledVersion?: string;
	defaultUpscaleVersion?: string;
	defaultNoticeVersion?: string;
	defaultThemeVersion?: string;
	defaultDanmakuDensityVersion?: string;
	defaultSeekSecondsVersion?: string;
	defaultHlsBufferVersion?: string;
};

/** Keeps whatever a caller wrote inside the ranges this release understands. */
function normalizeSettings(state: SettingsState) {
	if (!Number.isFinite(state.volume) || state.volume < 0 || state.volume > 100) {
		state.volume = 100;
	}
	if (typeof state.muted !== "boolean") {
		state.muted = false;
	}
	if (!Number.isFinite(state.audioBoost)) {
		state.audioBoost = 100;
	} else {
		state.audioBoost = Math.min(300, Math.max(100, state.audioBoost));
	}
	if (
		state.roomLayout !== RoomLayoutMode.default &&
		state.roomLayout !== RoomLayoutMode.theater
	) {
		state.roomLayout = RoomLayoutMode.default;
	}
	if (!ALL_THEMES.includes(state.theme)) {
		state.theme = Theme.obsidian;
	}
	if (typeof state.enableAdapterSelector !== "boolean") {
		state.enableAdapterSelector = false;
	}
	if (typeof state.sfxEnabled !== "boolean") {
		state.sfxEnabled = false;
	}
	if (!Number.isFinite(state.sfxVolume) || state.sfxVolume < 0 || state.sfxVolume > 1) {
		state.sfxVolume = 0.8;
	}
	if (typeof state.quietReactionsEnabled !== "boolean") {
		state.quietReactionsEnabled = true;
	}
	if (!SEEK_SECONDS_OPTIONS.includes(state.seekSeconds)) {
		state.seekSeconds = 7;
	}
	if (!CHAT_OVERLAY_SECONDS_OPTIONS.includes(state.chatOverlaySeconds)) {
		state.chatOverlaySeconds = 3;
	}
	if (!ROOM_NOTICE_SECONDS_OPTIONS.includes(state.presenceNoticeSeconds)) {
		state.presenceNoticeSeconds = 1;
	}
	if (!ROOM_NOTICE_SECONDS_OPTIONS.includes(state.seekNoticeSeconds)) {
		state.seekNoticeSeconds = 1;
	}
	if (!CONTROLS_HIDE_SECONDS_OPTIONS.includes(state.controlsHideSeconds)) {
		state.controlsHideSeconds = 3;
	}
	if (!HLS_BUFFER_SECONDS_OPTIONS.includes(state.hlsBufferSeconds)) {
		state.hlsBufferSeconds = DEFAULT_HLS_BUFFER_SECONDS;
	}
	if (typeof state.rateBendEnabled !== "boolean") {
		state.rateBendEnabled = true;
	}
	if (!SERIES_PROBE_LIMIT_OPTIONS.includes(state.seriesProbeLimit)) {
		state.seriesProbeLimit = DEFAULT_SERIES_PROBE_LIMIT;
	}
	if (!UPSCALE_MODES.includes(state.upscaleMode)) {
		state.upscaleMode = "off";
	}
	if (
		!Number.isFinite(state.upscaleStrength) ||
		state.upscaleStrength < MIN_UPSCALE_STRENGTH ||
		state.upscaleStrength > MAX_UPSCALE_STRENGTH
	) {
		state.upscaleStrength = DEFAULT_UPSCALE_STRENGTH;
	}
	if (!UPSCALE_SCALES.includes(state.upscaleScale)) {
		state.upscaleScale = "auto";
	}
	if (typeof state.upscaleAutoDegrade !== "boolean") {
		state.upscaleAutoDegrade = true;
	}
	if (typeof state.danmakuEnabled !== "boolean") {
		state.danmakuEnabled = false;
	}
	if (typeof state.cinemaDimmer !== "boolean") {
		state.cinemaDimmer = false;
	}
	if (!Number.isFinite(state.danmakuOpacity)) {
		state.danmakuOpacity = DEFAULT_DANMAKU_OPACITY;
	}
	state.danmakuOpacity = Math.min(1, Math.max(0.1, state.danmakuOpacity));
	if (!DANMAKU_FONT_SIZE_OPTIONS.includes(state.danmakuFontSize)) {
		state.danmakuFontSize = "medium";
	}
	if (!DANMAKU_SPEED_OPTIONS.includes(state.danmakuSpeed)) {
		state.danmakuSpeed = 1;
	}
	if (!DANMAKU_AREAS.includes(state.danmakuDisplayArea)) {
		state.danmakuDisplayArea = "full";
	}
	if (!DANMAKU_DENSITY_OPTIONS.includes(state.danmakuDensity)) {
		state.danmakuDensity = "medium";
	}
	if (typeof state.danmakuBlockScroll !== "boolean") {
		state.danmakuBlockScroll = false;
	}
	if (typeof state.danmakuBlockTop !== "boolean") {
		state.danmakuBlockTop = false;
	}
	if (typeof state.danmakuBlockBottom !== "boolean") {
		state.danmakuBlockBottom = false;
	}
	if (typeof state.danmakuBlockColored !== "boolean") {
		state.danmakuBlockColored = false;
	}
	if (typeof state.danmakuAntiCollision !== "boolean") {
		state.danmakuAntiCollision = true;
	}
	if (typeof state.danmakuApiBase !== "string") {
		state.danmakuApiBase = "";
	}
	if (!AUDIO_EQ_PRESETS.includes(state.audioEqPreset)) {
		state.audioEqPreset = "off";
	}
	if (!VIDEO_FILL_MODES.includes(state.videoFillMode)) {
		state.videoFillMode = "contain";
	}
	if (typeof state.largeCaptions !== "boolean") {
		state.largeCaptions = false;
	}
	if (typeof state.simpleCaptions !== "boolean") {
		state.simpleCaptions = false;
	}
	if (typeof state.boxedCaptions !== "boolean") {
		state.boxedCaptions = false;
	}
	if (typeof state.videoMirror !== "boolean") {
		state.videoMirror = false;
	}
	if (typeof state.notesPanelOpen !== "boolean") {
		state.notesPanelOpen = true;
	}
	if (state.sidebarWidth !== null) {
		if (typeof state.sidebarWidth !== "number" || !Number.isFinite(state.sidebarWidth)) {
			state.sidebarWidth = null;
		} else {
			state.sidebarWidth = Math.round(
				Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, state.sidebarWidth)),
			);
		}
	}
	for (const [key, min, max] of [
		["chatWidth", MIN_CHAT_WIDTH, MAX_CHAT_WIDTH],
		["chatHeight", MIN_CHAT_HEIGHT, MAX_CHAT_HEIGHT],
	] as const) {
		const value = state[key];
		if (value === null) {
			continue;
		}
		if (typeof value !== "number" || !Number.isFinite(value)) {
			state[key] = null;
		} else {
			state[key] = Math.round(Math.min(max, Math.max(min, value)));
		}
	}
}

function persistSettings(state: SettingsState) {
	try {
		// Session-only corrections (the auto-degrade ladder) live in state but must never
		// replace the values the visitor picked, so the last persisted picks win here.
		localStorage.setItem(
			"settings",
			JSON.stringify({
				...state,
				...persistedTransient,
				defaultLocaleVersion: DEFAULT_LOCALE_VERSION,
				defaultSfxVersion: DEFAULT_SFX_VERSION,
				defaultDanmakuOpacityVersion: DEFAULT_DANMAKU_OPACITY_VERSION,
				defaultDanmakuEnabledVersion: DEFAULT_DANMAKU_ENABLED_VERSION,
				defaultUpscaleVersion: DEFAULT_UPSCALE_VERSION,
				defaultNoticeVersion: DEFAULT_NOTICE_VERSION,
				defaultThemeVersion: DEFAULT_THEME_VERSION,
				defaultDanmakuDensityVersion: DEFAULT_DANMAKU_DENSITY_VERSION,
				defaultSeekSecondsVersion: DEFAULT_SEEK_SECONDS_VERSION,
				defaultHlsBufferVersion: DEFAULT_HLS_BUFFER_VERSION,
			}),
		);
	} catch {
		// Private browsing or storage limits must not prevent settings from working in memory.
	}
}

/**
 * The settings the visitor chose themselves, for the keys UPDATE_TRANSIENT may correct for
 * this session only. A later persist writes these back instead of the corrected values.
 */
let persistedTransient: Partial<Pick<SettingsState, "upscaleMode" | "upscaleScale">> = {};

function rememberPersistedTransient(state: SettingsState, changed: Partial<SettingsState>): void {
	if (changed.upscaleMode !== undefined) {
		persistedTransient.upscaleMode = state.upscaleMode;
	}
	if (changed.upscaleScale !== undefined) {
		persistedTransient.upscaleScale = state.upscaleScale;
	}
}

export const useSettingsStore = defineStore("settings", {
	state: (): SettingsState => ({
		volume: 100,
		muted: false,
		audioBoost: 100,
		// Same detection `i18n.ts` uses, so a first visit shows and stores one language (U1).
		locale: detectLocale(),
		roomLayout: RoomLayoutMode.default,
		theme: Theme.obsidian,
		sfxEnabled: false,
		sfxVolume: 0.8,
		quietReactionsEnabled: true,
		defaultRoomSettings: undefined,
		enableAdapterSelector: false,
		seekSeconds: 7,
		chatOverlaySeconds: 3,
		presenceNoticeSeconds: 1,
		seekNoticeSeconds: 1,
		controlsHideSeconds: 3,
		hlsBufferSeconds: DEFAULT_HLS_BUFFER_SECONDS,
		rateBendEnabled: true,
		seriesProbeLimit: DEFAULT_SERIES_PROBE_LIMIT,
		upscaleMode: "off",
		upscaleStrength: DEFAULT_UPSCALE_STRENGTH,
		upscaleScale: "auto",
		upscaleAutoDegrade: true,
		danmakuEnabled: false,
		cinemaDimmer: false,
		danmakuOpacity: DEFAULT_DANMAKU_OPACITY,
		danmakuFontSize: "medium",
		danmakuSpeed: 1,
		danmakuDisplayArea: "full",
		danmakuDensity: "medium",
		danmakuBlockScroll: false,
		danmakuBlockTop: false,
		danmakuBlockBottom: false,
		danmakuBlockColored: false,
		danmakuAntiCollision: true,
		danmakuApiBase: "",
		audioEqPreset: "off",
		videoFillMode: "contain",
		videoMirror: false,
		largeCaptions: false,
		boxedCaptions: false,
		simpleCaptions: false,
		notesPanelOpen: true,
		sidebarWidth: null,
		chatWidth: null,
		chatHeight: null,
	}),
	actions: {
		update(settings: Partial<SettingsState>) {
			const state = this.$state as SettingsState;
			Object.assign(state, settings);
			normalizeSettings(state);
			rememberPersistedTransient(state, settings);
			persistSettings(state);

			// apply some global settings
			if (settings.theme !== undefined) {
				if (ALL_THEMES.includes(settings.theme)) {
					vuetify.theme.global.name.value = settings.theme;
				} else {
					console.warn(
						`Can't apply invalid theme: ${settings.theme}, defaulting to the obsidian theme`,
					);
					vuetify.theme.global.name.value = Theme.obsidian;
				}
				// The browser chrome (address bar, PWA status bar) follows the page theme.
				applyThemeColor(settings.theme);
			}
		},
		/**
		 * Same as update, but nothing is written to localStorage. Session-only corrections —
		 * the auto-degrade ladder, for one — use this so a decision the device forced does not
		 * replace the setting the user picked on their next visit.
		 */
		updateTransient(settings: Partial<SettingsState>) {
			const state = this.$state as SettingsState;
			Object.assign(state, settings);
			normalizeSettings(state);
		},
		async load() {
			let loaded: StoredSettings = {};
			try {
				const value: unknown = JSON.parse(localStorage.getItem("settings") ?? "{}");
				if (value && typeof value === "object" && !Array.isArray(value)) {
					loaded = value as StoredSettings;
				}
			} catch {
				// Invalid or unavailable browser storage falls back to this release's defaults.
			}
			const {
				defaultLocaleVersion,
				defaultSfxVersion,
				defaultDanmakuOpacityVersion,
				defaultDanmakuEnabledVersion,
				defaultUpscaleVersion,
				defaultNoticeVersion,
				defaultThemeVersion,
				defaultDanmakuDensityVersion,
				defaultSeekSecondsVersion,
				defaultHlsBufferVersion,
				...settings
			} = loaded;
			if (
				defaultLocaleVersion !== DEFAULT_LOCALE_VERSION ||
				typeof settings.locale !== "string" ||
				settings.locale.trim() === ""
			) {
				settings.locale = detectLocale();
			}
			if (defaultSfxVersion !== DEFAULT_SFX_VERSION) {
				settings.sfxEnabled = false;
			}
			if (
				defaultDanmakuOpacityVersion !== DEFAULT_DANMAKU_OPACITY_VERSION &&
				(settings.danmakuOpacity === 0.8 ||
					settings.danmakuOpacity === 0.4 ||
					settings.danmakuOpacity === 0.3 ||
					settings.danmakuOpacity === 0.6)
			) {
				// Every shipped default (80%, then 30%, then 40%, then 60%) moves once to 50%;
				// any other stored value is a choice.
				settings.danmakuOpacity = DEFAULT_DANMAKU_OPACITY;
			}
			// Danmaku starts hidden now; the previously shipped default (visible, or no value
			// at all) moves once. Once the marker is stored, turning it on is a choice.
			if (defaultDanmakuEnabledVersion !== DEFAULT_DANMAKU_ENABLED_VERSION) {
				settings.danmakuEnabled = false;
			}
			// The picture enhancement is off by default on every device. An early release
			// started phones on the light tier by itself, so a session carrying exactly that
			// machine-set pair moves back to off once — a tier or strength the visitor picked
			// (anything but "sharpen" with the old phone strength) is never overridden.
			if (
				defaultUpscaleVersion !== DEFAULT_UPSCALE_VERSION &&
				settings.upscaleMode === "sharpen" &&
				settings.upscaleStrength === PHONE_UPSCALE_STRENGTH
			) {
				settings.upscaleMode = "off";
				settings.upscaleStrength = DEFAULT_UPSCALE_STRENGTH;
			}
			// The notices open at the shortest tier that still shows now; only the exact
			// durations shipped before (5s overlay, 3s join/leave and seek) are moved, any
			// other stored value is a choice (including turning the notices off).
			if (defaultNoticeVersion !== DEFAULT_NOTICE_VERSION) {
				if (settings.chatOverlaySeconds === 5) {
					settings.chatOverlaySeconds = 3;
				}
				if (settings.presenceNoticeSeconds === 3) {
					settings.presenceNoticeSeconds = 1;
				}
				if (settings.seekNoticeSeconds === 3) {
					settings.seekNoticeSeconds = 1;
				}
			}
			// The default theme moved to obsidian; previously shipped defaults (dark / teal)
			// move once, so a theme the visitor picked themselves stays theirs.
			if (
				defaultThemeVersion !== DEFAULT_THEME_VERSION &&
				(settings.theme === Theme.dark || settings.theme === Theme.teal)
			) {
				settings.theme = Theme.obsidian;
			}
			// The danmaku density shipped as 密集 for a while; that exact value moves once
			// to 适中, while any other stored value (including 稀疏) is a choice.
			if (
				defaultDanmakuDensityVersion !== DEFAULT_DANMAKU_DENSITY_VERSION &&
				settings.danmakuDensity === "high"
			) {
				settings.danmakuDensity = "medium";
			}
			// The seek step shipped as 10 seconds; that exact value moves once to 7 seconds,
			// while any other stored value is a choice.
			if (
				defaultSeekSecondsVersion !== DEFAULT_SEEK_SECONDS_VERSION &&
				settings.seekSeconds === 10
			) {
				settings.seekSeconds = 7;
			}
			// The buffer target shipped as 120s; that exact value moves once to the new
			// default, while another stored value is a choice.
			if (
				defaultHlsBufferVersion !== DEFAULT_HLS_BUFFER_VERSION &&
				settings.hlsBufferSeconds === 120
			) {
				settings.hlsBufferSeconds = DEFAULT_HLS_BUFFER_SECONDS;
			}
			this.update(settings);
			// Record what this store started with: later session-only corrections must not
			// become the persisted baseline, and a key the visitor never touches still
			// needs its starting value here.
			persistedTransient = {
				upscaleMode: this.upscaleMode,
				upscaleScale: this.upscaleScale,
			};
		},
	},
});
