import {
	mdiAspectRatio,
	mdiAutoFix,
	mdiChatOutline,
	mdiClosedCaptionOutline,
	mdiCogOutline,
	mdiCommentTextOutline,
	mdiCompassOutline,
	mdiFastForward,
	mdiFlipHorizontal,
	mdiFormatListBulleted,
	mdiFullscreen,
	mdiHelpCircleOutline,
	mdiHomeOutline,
	mdiInformationOutline,
	mdiKeyboardOutline,
	mdiLightbulbOffOutline,
	mdiLightbulbOnOutline,
	mdiLinkVariant,
	mdiMicrophone,
	mdiMicrophoneOff,
	mdiMusicNote,
	mdiNoteTextOutline,
	mdiPaletteOutline,
	mdiPictureInPictureBottomRightOutline,
	mdiPlay,
	mdiPlayPause,
	mdiPlus,
	mdiRestore,
	mdiRewind,
	mdiServerNetwork,
	mdiSkipNext,
	mdiSkipPrevious,
	mdiSpeedometer,
	mdiSpeedometerSlow,
	mdiTelevision,
	mdiTranslate,
	mdiVolumeHigh,
	mdiVolumeMedium,
	mdiVolumeOff,
	mdiWrench,
} from "@mdi/js";
import type { QueueItem } from "ott-common/models/video";
import type { PermissionName } from "ott-common/permissions";
import type { ComposerTranslation } from "vue-i18n";
import type { RoomStore, useSettingsStore } from "@/store";
import { AUDIO_EQ_PRESETS, RoomLayoutMode, Theme, UPSCALE_MODES } from "@/stores/settings";
import { changeLocale } from "@/util/change-locale";
import { enumKeys } from "@/util/misc";
import { secondsToTimestamp } from "@/util/timestamp";

export const WHITESPACE_RE = /\s+/;
const ABSOLUTE_TS_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const RELATIVE_TS_RE = /^([+-])\s*(\d+)(m|s)?$/i;
const RATE_RE = /^(\d+(?:\.\d{1,2})?)\s*[x×]$/i;
const VOLUME_RE = /^(?:vol(?:ume)?|v|音量)\s*(\d{1,3})%?$/i;

export type GroupId = "seek" | "playback" | "media" | "room" | "queue" | "themes" | "nav";

export interface PaletteItem {
	id: string;
	group: GroupId;
	label: string;
	subtitle?: string;
	shortcut?: string;
	keywords?: string;
	icon: string;
	disabled?: boolean;
	run: () => void;
}

export interface PaletteEmit {
	(event: "toggle-playback"): void;
	(event: "skip"): void;
	(event: "seek-to", seconds: number): void;
	(event: "seek-delta", delta: number): void;
	(event: "step-rate", direction: -1 | 1): void;
	(event: "set-rate", rate: number): void;
	(event: "adjust-volume", delta: number): void;
	(event: "set-volume", volume: number): void;
	(event: "toggle-mute"): void;
	(event: "toggle-captions"): void;
	(event: "toggle-danmaku"): void;
	(event: "toggle-pip"): void;
	(event: "toggle-layout"): void;
	(event: "toggle-fullscreen"): void;
	(event: "toggle-stats"): void;
	(event: "toggle-chat"): void;
	(event: "focus-chat"): void;
	(event: "toggle-voice"): void;
	(event: "toggle-voice-mute"): void;
	(event: "open-shortcuts"): void;
	(event: "open-preferences"): void;
	(event: "open-room-settings"): void;
	(event: "open-emby"): void;
	(event: "copy-invite"): void;
	(event: "switch-tab", tab: number): void;
	(event: "toggle-sidebar"): void;
	(event: "switch-sidebar-tab", tab: "notes" | "chat"): void;
	(event: "reset-sidebar-width"): void;
	(event: "play-queue-item", video: QueueItem): void;
	(event: "navigate", path: string): void;
}

export interface RoomCommandContext {
	query: string;
	danmakuAvailable: boolean;
	captionsSupported: boolean;
	captionsEnabled: boolean;
	pipSupported: boolean;
	voiceAvailable: boolean;
	voiceJoined: boolean;
	voiceMuted: boolean;
	canToggleSidebar: boolean;
	sidebarOpen: boolean;
	hasCustomSidebarWidth: boolean;
	availablePlaybackRates: number[];
	roomStore: RoomStore;
	settingsStore: ReturnType<typeof useSettingsStore>;
	granted: (permission: PermissionName) => boolean;
	t: ComposerTranslation;
	emit: PaletteEmit;
}

export function buildRoomCommandItems(ctx: RoomCommandContext): PaletteItem[] {
	const {
		query,
		danmakuAvailable,
		captionsSupported,
		captionsEnabled,
		pipSupported,
		voiceAvailable,
		voiceJoined,
		voiceMuted,
		canToggleSidebar,
		sidebarOpen,
		hasCustomSidebarWidth,
		availablePlaybackRates,
		roomStore,
		settingsStore,
		granted,
		t,
		emit,
	} = ctx;

	const QUICK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

	function parseQuickCommands(raw: string): PaletteItem[] {
		const trimmed = raw.trim();
		if (!trimmed) {
			return [];
		}
		const results: PaletteItem[] = [];
		const hasSource = Boolean(roomStore.currentSource?.id);

		if (hasSource && granted("playback.seek")) {
			const rel = RELATIVE_TS_RE.exec(trimmed);
			if (rel) {
				const sign = rel[1] === "-" ? -1 : 1;
				const amount = Number.parseInt(rel[2], 10);
				const unit = rel[3]?.toLowerCase() === "m" ? 60 : 1;
				const delta = sign * amount * unit;
				if (Number.isFinite(delta) && delta !== 0) {
					results.push({
						id: "seek-relative",
						group: "seek",
						label: t("command-palette.actions.seek-relative", {
							delta: delta > 0 ? `+${delta}` : String(delta),
						}),
						icon: delta > 0 ? mdiFastForward : mdiRewind,
						run: () => emit("seek-delta", delta),
					});
				}
			}
			const abs = ABSOLUTE_TS_RE.exec(trimmed);
			if (abs) {
				const hours = abs[1] ? Number.parseInt(abs[1], 10) : 0;
				const minutes = Number.parseInt(abs[2], 10);
				const seconds = Number.parseInt(abs[3], 10);
				if (minutes < 60 && seconds < 60) {
					const target = hours * 3600 + minutes * 60 + seconds;
					results.push({
						id: "seek-absolute",
						group: "seek",
						label: t("command-palette.actions.seek-to", {
							time: secondsToTimestamp(target),
						}),
						icon: mdiFastForward,
						run: () => emit("seek-to", target),
					});
				}
			}
		}

		if (hasSource && granted("playback.speed")) {
			const rateMatch = RATE_RE.exec(trimmed);
			if (rateMatch) {
				const rate = Number.parseFloat(rateMatch[1]);
				if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
					results.push({
						id: "set-rate-direct",
						group: "seek",
						label: t("command-palette.actions.set-rate", { rate }),
						icon: mdiSpeedometer,
						run: () => emit("set-rate", rate),
					});
				}
			}
		}

		const volMatch = VOLUME_RE.exec(trimmed);
		if (volMatch) {
			const vol = Math.min(100, Math.max(0, Number.parseInt(volMatch[1], 10)));
			results.push({
				id: "set-volume-direct",
				group: "seek",
				label: t("command-palette.actions.set-volume", { volume: vol }),
				icon: vol === 0 ? mdiVolumeOff : mdiVolumeHigh,
				run: () => emit("set-volume", vol),
			});
		}

		return results;
	}

	const items: PaletteItem[] = [...parseQuickCommands(query)];
	const hasSource = Boolean(roomStore.currentSource?.id);
	const seekStep = settingsStore.seekSeconds;
	const currentRate = roomStore.playbackSpeed || 1;
	const currentVol = settingsStore.volume;
	const isMuted = settingsStore.muted;
	const isTheater = settingsStore.roomLayout === RoomLayoutMode.theater;

	const noVideoHint = t("command-palette.disabled-no-video");
	const unsupportedHint = t("command-palette.disabled-unsupported");
	const noPermHint = t("command-palette.disabled-permission");
	const canPlayPause = hasSource && granted("playback.play-pause");
	const canSeek = hasSource && granted("playback.seek");
	const canSkip = hasSource && granted("playback.skip");
	const canSpeed = hasSource && granted("playback.speed");

	// Always list core playback shortcuts so they stay discoverable even before a video starts.
	items.push(
		{
			id: "play-pause",
			group: "playback",
			label: t("command-palette.actions.play-pause"),
			subtitle: !hasSource
				? noVideoHint
				: !granted("playback.play-pause")
					? noPermHint
					: undefined,
			shortcut: "Space / K",
			keywords: "play pause toggle 播放 暂停",
			icon: mdiPlayPause,
			disabled: !canPlayPause,
			run: () => emit("toggle-playback"),
		},
		{
			id: "seek-back",
			group: "playback",
			label: t("command-palette.actions.seek-back", { seconds: seekStep }),
			subtitle: !hasSource ? noVideoHint : !granted("playback.seek") ? noPermHint : undefined,
			shortcut: "← / J",
			keywords: "seek rewind back backward 后退 快退",
			icon: mdiRewind,
			disabled: !canSeek,
			run: () => emit("seek-delta", -seekStep),
		},
		{
			id: "seek-forward",
			group: "playback",
			label: t("command-palette.actions.seek-forward", { seconds: seekStep }),
			subtitle: !hasSource ? noVideoHint : !granted("playback.seek") ? noPermHint : undefined,
			shortcut: "→ / L",
			keywords: "seek forward fast 前进 快进",
			icon: mdiFastForward,
			disabled: !canSeek,
			run: () => emit("seek-delta", seekStep),
		},
		{
			id: "seek-start",
			group: "playback",
			label: t("command-palette.actions.seek-start"),
			subtitle: !hasSource ? noVideoHint : !granted("playback.seek") ? noPermHint : undefined,
			shortcut: "Home",
			keywords: "start beginning restart 00:00 重头 开头",
			icon: mdiSkipPrevious,
			disabled: !canSeek,
			run: () => emit("seek-to", 0),
		},
		{
			id: "skip",
			group: "playback",
			label: t("command-palette.actions.skip"),
			subtitle: !hasSource ? noVideoHint : !granted("playback.skip") ? noPermHint : undefined,
			shortcut: "End",
			keywords: "skip next vote 跳过 下一个 切歌 下一集",
			icon: mdiSkipNext,
			disabled: !canSkip,
			run: () => emit("skip"),
		},
		{
			id: "rate-down",
			group: "playback",
			label: t("command-palette.actions.rate-down"),
			subtitle: !hasSource
				? noVideoHint
				: !granted("playback.speed")
					? noPermHint
					: `${currentRate}×`,
			shortcut: "[",
			keywords: "speed slower playback rate 减速 慢放 倍速",
			icon: mdiSpeedometerSlow,
			disabled: !canSpeed,
			run: () => emit("step-rate", -1),
		},
		{
			id: "rate-up",
			group: "playback",
			label: t("command-palette.actions.rate-up"),
			subtitle: !hasSource
				? noVideoHint
				: !granted("playback.speed")
					? noPermHint
					: `${currentRate}×`,
			shortcut: "]",
			keywords: "speed faster playback rate 加速 快放 倍速",
			icon: mdiSpeedometer,
			disabled: !canSpeed,
			run: () => emit("step-rate", 1),
		},
	);
	if (canSpeed) {
		const presetRates = availablePlaybackRates.length
			? availablePlaybackRates.filter(r =>
					QUICK_RATES.includes(r as (typeof QUICK_RATES)[number]),
				)
			: [...QUICK_RATES];
		for (const rate of presetRates) {
			items.push({
				id: `rate-${rate}`,
				group: "playback",
				label: t("command-palette.actions.rate-preset", { rate }),
				subtitle: currentRate === rate ? t("common.on") : undefined,
				keywords: `speed rate ${rate}x ${rate}倍速 倍速`,
				icon: mdiSpeedometer,
				run: () => emit("set-rate", rate),
			});
		}
	}

	items.push(
		{
			id: "volume-up",
			group: "playback",
			label: t("command-palette.actions.volume-up"),
			subtitle: `${currentVol}%`,
			shortcut: "↑",
			keywords: "volume louder audio up 音量 增大 调大 声音",
			icon: mdiVolumeHigh,
			run: () => emit("adjust-volume", 10),
		},
		{
			id: "volume-down",
			group: "playback",
			label: t("command-palette.actions.volume-down"),
			subtitle: `${currentVol}%`,
			shortcut: "↓",
			keywords: "volume quieter audio down 音量 减小 调小 声音",
			icon: mdiVolumeMedium,
			run: () => emit("adjust-volume", -10),
		},
		{
			id: "mute",
			group: "playback",
			label: t("command-palette.actions.mute"),
			subtitle: isMuted ? t("common.on") : `${currentVol}%`,
			shortcut: "M",
			keywords: "mute unmute volume audio 静音 声音 取消静音",
			icon: mdiVolumeOff,
			run: () => emit("toggle-mute"),
		},
		{
			id: "subtitles",
			group: "playback",
			label: t("command-palette.actions.subtitles"),
			subtitle: !hasSource
				? noVideoHint
				: !captionsSupported
					? unsupportedHint
					: captionsEnabled
						? t("common.on")
						: t("common.off"),
			shortcut: "C",
			keywords: "subtitles captions cc 字幕",
			icon: mdiClosedCaptionOutline,
			disabled: !hasSource || !captionsSupported,
			run: () => emit("toggle-captions"),
		},
		{
			id: "danmaku",
			group: "playback",
			label: t("command-palette.actions.danmaku"),
			subtitle: !hasSource
				? noVideoHint
				: !danmakuAvailable
					? unsupportedHint
					: settingsStore.danmakuEnabled
						? t("common.on")
						: t("common.off"),
			shortcut: "D",
			keywords: "danmaku bullet comments 弹幕",
			icon: mdiCommentTextOutline,
			disabled: !danmakuAvailable,
			run: () => emit("toggle-danmaku"),
		},
	);
	if (pipSupported) {
		items.push({
			id: "pip",
			group: "playback",
			label: t("command-palette.actions.pip"),
			subtitle: !hasSource ? noVideoHint : undefined,
			shortcut: "P",
			keywords: "pip picture in picture mini player 画中画 小窗",
			icon: mdiPictureInPictureBottomRightOutline,
			disabled: !hasSource,
			run: () => emit("toggle-pip"),
		});
	}
	items.push(
		{
			id: "cinema-dimmer",
			group: "playback",
			label: t("command-palette.actions.cinema-dimmer"),
			subtitle: settingsStore.cinemaDimmer ? t("common.on") : t("common.off"),
			shortcut: "Shift+D",
			keywords: "dimmer lights dark cinema mode 熄灯 模式 暗 观影",
			icon: settingsStore.cinemaDimmer ? mdiLightbulbOnOutline : mdiLightbulbOffOutline,
			run: () => settingsStore.update({ cinemaDimmer: !settingsStore.cinemaDimmer }),
		},
		{
			id: "theater",
			group: "playback",
			label: t("command-palette.actions.theater"),
			subtitle: isTheater ? t("room.theater-mode") : t("room.default-layout"),
			shortcut: "W",
			keywords: "theater layout widescreen default 影院 宽屏 布局",
			icon: mdiTelevision,
			run: () => emit("toggle-layout"),
		},
		{
			id: "fullscreen",
			group: "playback",
			label: t("command-palette.actions.fullscreen"),
			shortcut: "F",
			keywords: "fullscreen 全屏",
			icon: mdiFullscreen,
			run: () => emit("toggle-fullscreen"),
		},
		{
			id: "stats",
			group: "playback",
			label: t("command-palette.actions.stats"),
			shortcut: "I",
			keywords: "stats nerds fps codec bitrate info 详情 统计 帧率",
			icon: mdiInformationOutline,
			run: () => emit("toggle-stats"),
		},
	);

	// Media: display, audio EQ, video enhancement
	items.push(
		{
			id: "video-fill",
			group: "media",
			label: t("command-palette.actions.video-fill"),
			subtitle: t(`room.display.${settingsStore.videoFillMode}`),
			keywords: "aspect ratio fill contain cover crop 画面 比例 裁剪 铺满 适应",
			icon: mdiAspectRatio,
			run: () =>
				settingsStore.update({
					videoFillMode: settingsStore.videoFillMode === "contain" ? "cover" : "contain",
				}),
		},
		{
			id: "video-mirror",
			group: "media",
			label: t("command-palette.actions.video-mirror"),
			subtitle: settingsStore.videoMirror ? t("common.on") : t("common.off"),
			keywords: "mirror flip horizontal 镜像 翻转",
			icon: mdiFlipHorizontal,
			run: () =>
				settingsStore.update({
					videoMirror: !settingsStore.videoMirror,
				}),
		},
	);
	for (const preset of AUDIO_EQ_PRESETS) {
		const presetLabel = t(`room.audio.${preset}`);
		items.push({
			id: `audio-eq-${preset}`,
			group: "media",
			label: t("command-palette.actions.audio-eq", { preset: presetLabel }),
			subtitle: settingsStore.audioEqPreset === preset ? t("common.on") : undefined,
			keywords: `audio eq sound bass vocal ${preset} ${presetLabel} 音频 均衡 低音 人声`,
			icon: mdiMusicNote,
			run: () => settingsStore.update({ audioEqPreset: preset }),
		});
	}
	for (const mode of UPSCALE_MODES) {
		const modeLabel = t(`room.upscale.${mode}`);
		items.push({
			id: `upscale-${mode}`,
			group: "media",
			label: t("command-palette.actions.upscale", { mode: modeLabel }),
			subtitle: settingsStore.upscaleMode === mode ? t("common.on") : undefined,
			keywords: `upscale enhance ai anime4k sharpen film ${mode} ${modeLabel} 画质 超分 增强 清晰 影视`,
			icon: mdiAutoFix,
			run: () => settingsStore.update({ upscaleMode: mode }),
		});
	}

	// Room & collaboration
	items.push(
		{
			id: "chat-toggle",
			group: "room",
			label: t("command-palette.actions.chat-toggle"),
			shortcut: "T",
			keywords: "chat messages 聊天 消息 讨论",
			icon: mdiChatOutline,
			run: () => emit("toggle-chat"),
		},
		{
			id: "chat-focus",
			group: "room",
			label: t("command-palette.actions.chat-focus"),
			shortcut: "Enter",
			keywords: "chat type send input 发消息 聊天 输入",
			icon: mdiChatOutline,
			run: () => emit("focus-chat"),
		},
	);
	if (canToggleSidebar) {
		items.push(
			{
				id: "toggle-sidebar",
				group: "room",
				label: t("command-palette.actions.sidebar-toggle"),
				subtitle: sidebarOpen ? t("common.on") : t("common.off"),
				shortcut: "N",
				keywords: "notes chat sidebar panel 便签 侧边栏 折叠 展开",
				icon: mdiNoteTextOutline,
				run: () => emit("toggle-sidebar"),
			},
			{
				id: "sidebar-notes",
				group: "room",
				label: t("command-palette.actions.sidebar-notes"),
				keywords: "notes sidebar 便签 笔记 侧边栏",
				icon: mdiNoteTextOutline,
				run: () => emit("switch-sidebar-tab", "notes"),
			},
			{
				id: "sidebar-chat",
				group: "room",
				label: t("command-palette.actions.sidebar-chat"),
				keywords: "chat sidebar dock 聊天 侧边栏 停靠",
				icon: mdiChatOutline,
				run: () => emit("switch-sidebar-tab", "chat"),
			},
		);
		if (hasCustomSidebarWidth) {
			items.push({
				id: "sidebar-reset",
				group: "room",
				label: t("command-palette.actions.sidebar-reset"),
				keywords: "sidebar width reset default 侧边栏 宽度 重置",
				icon: mdiRestore,
				run: () => emit("reset-sidebar-width"),
			});
		}
	}
	if (voiceAvailable) {
		items.push({
			id: "voice-toggle",
			group: "room",
			label: t("command-palette.actions.voice-toggle"),
			subtitle: voiceJoined ? t("common.on") : t("common.off"),
			keywords: "voice call join leave mic 语音 连麦 加入 退出",
			icon: voiceJoined ? mdiMicrophone : mdiMicrophoneOff,
			run: () => emit("toggle-voice"),
		});
		if (voiceJoined) {
			items.push({
				id: "voice-mute",
				group: "room",
				label: t("command-palette.actions.voice-mute"),
				subtitle: voiceMuted ? t("voice.muted") : t("voice.in-voice"),
				shortcut: "V",
				keywords: "voice mic mute unmute 麦克风 闭麦 开麦 静音 语音",
				icon: voiceMuted ? mdiMicrophoneOff : mdiMicrophone,
				run: () => emit("toggle-voice-mute"),
			});
		}
	}
	items.push(
		{
			id: "copy-invite",
			group: "room",
			label: t("command-palette.actions.copy-invite"),
			keywords: "invite share link copy 邀请 分享 链接 复制",
			icon: mdiLinkVariant,
			run: () => emit("copy-invite"),
		},
		{
			id: "emby",
			group: "room",
			label: t("command-palette.actions.emby"),
			keywords: "emby media library server 媒体库 影库",
			icon: mdiServerNetwork,
			run: () => emit("open-emby"),
		},
		{
			id: "tab-queue",
			group: "room",
			label: t("command-palette.actions.tab-queue"),
			keywords: "queue list playlist 队列 播放列表",
			icon: mdiFormatListBulleted,
			run: () => emit("switch-tab", 0),
		},
		{
			id: "tab-add",
			group: "room",
			label: t("command-palette.actions.tab-add"),
			keywords: "add video url search 添加 视频 链接",
			icon: mdiPlus,
			run: () => emit("switch-tab", 1),
		},
		{
			id: "tab-settings",
			group: "room",
			label: t("command-palette.actions.tab-settings"),
			shortcut: "S",
			keywords:
				"room settings permissions password visibility 房间 设置 权限 密码 可见性 公开",
			icon: mdiWrench,
			run: () => emit("open-room-settings"),
		},
		{
			id: "preferences",
			group: "room",
			label: t("command-palette.actions.preferences"),
			keywords: "preferences client settings sound buffer 偏好 设置 缓冲 提示音",
			icon: mdiCogOutline,
			run: () => emit("open-preferences"),
		},
		{
			id: "shortcuts",
			group: "room",
			label: t("command-palette.actions.shortcuts"),
			shortcut: "?",
			keywords: "shortcuts hotkeys keyboard help 快捷键 键盘 帮助",
			icon: mdiKeyboardOutline,
			run: () => emit("open-shortcuts"),
		},
	);

	// Queue items
	if (granted("manage-queue.play-now")) {
		for (const video of roomStore.queue.slice(0, 12)) {
			items.push({
				id: `queue-${video.service}-${video.id}`,
				group: "queue",
				label: video.title || video.id,
				subtitle: video.length ? secondsToTimestamp(video.length) : undefined,
				keywords: `queue play ${video.service} ${video.title ?? ""}`,
				icon: mdiPlay,
				run: () => emit("play-queue-item", video),
			});
		}
	}

	// Language & themes
	const nextLocale = settingsStore.locale === "zh-CN" ? "en" : "zh-CN";
	const nextLocaleLabel = nextLocale === "zh-CN" ? "简体中文" : "English";
	items.push({
		id: "locale-switch",
		group: "themes",
		label: t("command-palette.actions.locale-switch", { name: nextLocaleLabel }),
		subtitle: settingsStore.locale,
		keywords: "language locale chinese english 语言 中文 英文",
		icon: mdiTranslate,
		run: () => {
			void changeLocale(nextLocale);
		},
	});
	for (const themeKey of enumKeys(Theme)) {
		const themeLabel = t(`client-settings.themes.${themeKey}`);
		items.push({
			id: `theme-${themeKey}`,
			group: "themes",
			label: t("command-palette.actions.theme-item", { name: themeLabel }),
			subtitle: settingsStore.theme === themeKey ? t("common.on") : undefined,
			keywords: `theme color appearance ${themeKey} ${themeLabel} 主题 皮肤 配色`,
			icon: mdiPaletteOutline,
			run: () => settingsStore.update({ theme: themeKey as Theme }),
		});
	}

	// Navigation
	items.push(
		{
			id: "nav-rooms",
			group: "nav",
			label: t("command-palette.actions.nav-rooms"),
			keywords: "browse public rooms list 浏览 公开 房间",
			icon: mdiCompassOutline,
			run: () => emit("navigate", "/rooms"),
		},
		{
			id: "nav-my-rooms",
			group: "nav",
			label: t("command-palette.actions.nav-my-rooms"),
			keywords: "my rooms owned 我的房间",
			icon: mdiHomeOutline,
			run: () => emit("navigate", "/my-rooms"),
		},
		{
			id: "nav-help",
			group: "nav",
			label: t("command-palette.actions.nav-help"),
			keywords: "help faq docs 帮助 常见问题",
			icon: mdiHelpCircleOutline,
			run: () => emit("navigate", "/help"),
		},
	);
	return items;
}
