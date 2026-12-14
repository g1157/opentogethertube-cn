<template>
	<v-dialog
		:model-value="modelValue"
		@update:model-value="emit('update:modelValue', $event)"
		max-width="620"
		content-class="ott-cmd-dialog"
		:aria-label="$t('command-palette.open')"
		@after-enter="focusSearch"
	>
		<v-card class="cmd-card" data-cy="command-palette">
			<div class="cmd-search-row">
				<v-icon :icon="mdiMagnify" size="20" class="cmd-search-icon" aria-hidden="true" />
				<input
					ref="searchInput"
					v-model="query"
					type="text"
					class="cmd-input"
					role="combobox"
					aria-expanded="true"
					aria-controls="ott-cmd-listbox"
					:aria-activedescendant="activeItem ? `cmd-item-${activeItem.id}` : undefined"
					:placeholder="$t('command-palette.placeholder')"
					autocomplete="off"
					spellcheck="false"
					data-cy="command-palette-input"
				/>
				<kbd class="cmd-esc">ESC</kbd>
			</div>

			<div
				id="ott-cmd-listbox"
				ref="listEl"
				class="cmd-list"
				role="listbox"
				:aria-label="$t('command-palette.open')"
			>
				<p
					v-if="groupedItems.length === 0"
					class="cmd-empty"
					data-cy="command-palette-empty"
				>
					{{ $t("command-palette.empty") }}
				</p>
				<div v-for="group in groupedItems" :key="group.id" class="cmd-group">
					<div class="cmd-group-label">
						{{ $t(`command-palette.groups.${group.id}`) }}
					</div>
					<button
						v-for="item in group.items"
						:id="`cmd-item-${item.id}`"
						:key="item.id"
						type="button"
						role="option"
						class="cmd-item"
						:class="{
							'is-active': !item.disabled && activeItem?.id === item.id,
							'is-disabled': item.disabled,
						}"
						:aria-selected="!item.disabled && activeItem?.id === item.id"
						:aria-disabled="item.disabled ? 'true' : undefined"
						:data-cy="`cmd-item-${item.id}`"
						@mouseenter="!item.disabled && setActiveById(item.id)"
						@click="runItem(item)"
					>
						<v-icon
							:icon="item.icon"
							size="18"
							class="cmd-item-icon"
							aria-hidden="true"
						/>
						<span class="cmd-item-label">{{ item.label }}</span>
						<span v-if="item.subtitle" class="cmd-item-sub">{{ item.subtitle }}</span>
						<kbd v-if="item.shortcut" class="cmd-item-kbd">{{ item.shortcut }}</kbd>
					</button>
				</div>
			</div>

			<div class="cmd-footer">
				<span>{{ $t("command-palette.hint") }}</span>
				<span class="cmd-count">{{ flatItems.length }}</span>
			</div>
		</v-card>
	</v-dialog>
</template>

<script lang="ts" setup>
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
	mdiLinkVariant,
	mdiMagnify,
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
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useStore } from "@/store";
import { AUDIO_EQ_PRESETS, RoomLayoutMode, Theme, UPSCALE_MODES } from "@/stores/settings";
import { enumKeys } from "@/util/misc";
import { secondsToTimestamp } from "@/util/timestamp";
import { useGrants } from "./composables/grants";

type GroupId = "seek" | "playback" | "media" | "room" | "queue" | "themes" | "nav";

interface PaletteItem {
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

const props = withDefaults(
	defineProps<{
		modelValue: boolean;
		danmakuAvailable?: boolean;
		captionsSupported?: boolean;
		captionsEnabled?: boolean;
		pipSupported?: boolean;
		voiceAvailable?: boolean;
		voiceJoined?: boolean;
		voiceMuted?: boolean;
		canToggleSidebar?: boolean;
		sidebarOpen?: boolean;
		hasCustomSidebarWidth?: boolean;
		availablePlaybackRates?: number[];
	}>(),
	{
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
		availablePlaybackRates: () => [0.5, 0.75, 1, 1.25, 1.5, 2],
	},
);

const emit = defineEmits<{
	"update:modelValue": [value: boolean];
	"toggle-playback": [];
	"skip": [];
	"seek-to": [seconds: number];
	"seek-delta": [delta: number];
	"step-rate": [direction: -1 | 1];
	"set-rate": [rate: number];
	"adjust-volume": [delta: number];
	"set-volume": [volume: number];
	"toggle-mute": [];
	"toggle-captions": [];
	"toggle-danmaku": [];
	"toggle-pip": [];
	"toggle-layout": [];
	"toggle-fullscreen": [];
	"toggle-stats": [];
	"toggle-chat": [];
	"focus-chat": [];
	"toggle-voice": [];
	"toggle-voice-mute": [];
	"open-shortcuts": [];
	"open-preferences": [];
	"open-room-settings": [];
	"open-emby": [];
	"copy-invite": [];
	"switch-tab": [tab: number];
	"toggle-sidebar": [];
	"switch-sidebar-tab": [tab: "notes" | "chat"];
	"reset-sidebar-width": [];
	"play-queue-item": [video: QueueItem];
	"navigate": [path: string];
}>();

const store = useStore();
const { t } = useI18n();
const granted = useGrants();

const query = ref("");
const activeIndex = ref(0);
const searchInput = ref<HTMLInputElement | null>(null);
const listEl = ref<HTMLElement | null>(null);

const ABSOLUTE_TS_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const RELATIVE_TS_RE = /^([+-])\s*(\d+)(m|s)?$/i;
const RATE_RE = /^(\d+(?:\.\d{1,2})?)\s*[x×]$/i;
const VOLUME_RE = /^(?:vol(?:ume)?|v|音量)\s*(\d{1,3})%?$/i;
const WHITESPACE_RE = /\s+/;
const QUICK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

function parseQuickCommands(raw: string): PaletteItem[] {
	const trimmed = raw.trim();
	if (!trimmed) {
		return [];
	}
	const results: PaletteItem[] = [];
	const hasSource = Boolean(store.state.room.currentSource?.id);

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

const allItems = computed<PaletteItem[]>(() => {
	const items: PaletteItem[] = [...parseQuickCommands(query.value)];
	const hasSource = Boolean(store.state.room.currentSource?.id);
	const seekStep = store.state.settings.seekSeconds;
	const currentRate = store.state.room.playbackRate || 1;
	const currentVol = store.state.settings.volume;
	const isMuted = store.state.settings.muted;
	const isTheater = store.state.settings.roomLayout === RoomLayoutMode.theater;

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
		const presetRates = props.availablePlaybackRates.length
			? props.availablePlaybackRates.filter(r =>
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
				: !props.captionsSupported
					? unsupportedHint
					: props.captionsEnabled
						? t("common.on")
						: t("common.off"),
			shortcut: "C",
			keywords: "subtitles captions cc 字幕",
			icon: mdiClosedCaptionOutline,
			disabled: !hasSource || !props.captionsSupported,
			run: () => emit("toggle-captions"),
		},
		{
			id: "danmaku",
			group: "playback",
			label: t("command-palette.actions.danmaku"),
			subtitle: !hasSource
				? noVideoHint
				: !props.danmakuAvailable
					? unsupportedHint
					: store.state.settings.danmakuEnabled
						? t("common.on")
						: t("common.off"),
			shortcut: "D",
			keywords: "danmaku bullet comments 弹幕",
			icon: mdiCommentTextOutline,
			disabled: !props.danmakuAvailable,
			run: () => emit("toggle-danmaku"),
		},
	);
	if (props.pipSupported) {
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
			subtitle: t(`room.display.${store.state.settings.videoFillMode}`),
			keywords: "aspect ratio fill contain cover crop 画面 比例 裁剪 铺满 适应",
			icon: mdiAspectRatio,
			run: () =>
				store.commit("settings/UPDATE", {
					videoFillMode:
						store.state.settings.videoFillMode === "contain" ? "cover" : "contain",
				}),
		},
		{
			id: "video-mirror",
			group: "media",
			label: t("command-palette.actions.video-mirror"),
			subtitle: store.state.settings.videoMirror ? t("common.on") : t("common.off"),
			keywords: "mirror flip horizontal 镜像 翻转",
			icon: mdiFlipHorizontal,
			run: () =>
				store.commit("settings/UPDATE", {
					videoMirror: !store.state.settings.videoMirror,
				}),
		},
	);
	for (const preset of AUDIO_EQ_PRESETS) {
		const presetLabel = t(`room.audio.${preset}`);
		items.push({
			id: `audio-eq-${preset}`,
			group: "media",
			label: t("command-palette.actions.audio-eq", { preset: presetLabel }),
			subtitle: store.state.settings.audioEqPreset === preset ? t("common.on") : undefined,
			keywords: `audio eq sound bass vocal ${preset} ${presetLabel} 音频 均衡 低音 人声`,
			icon: mdiMusicNote,
			run: () => store.commit("settings/UPDATE", { audioEqPreset: preset }),
		});
	}
	for (const mode of UPSCALE_MODES) {
		const modeLabel = t(`room.upscale.${mode}`);
		items.push({
			id: `upscale-${mode}`,
			group: "media",
			label: t("command-palette.actions.upscale", { mode: modeLabel }),
			subtitle: store.state.settings.upscaleMode === mode ? t("common.on") : undefined,
			keywords: `upscale enhance ai anime4k sharpen film ${mode} ${modeLabel} 画质 超分 增强 清晰 影视`,
			icon: mdiAutoFix,
			run: () => store.commit("settings/UPDATE", { upscaleMode: mode }),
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
	if (props.canToggleSidebar) {
		items.push(
			{
				id: "toggle-sidebar",
				group: "room",
				label: t("command-palette.actions.sidebar-toggle"),
				subtitle: props.sidebarOpen ? t("common.on") : t("common.off"),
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
		if (props.hasCustomSidebarWidth) {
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
	if (props.voiceAvailable) {
		items.push({
			id: "voice-toggle",
			group: "room",
			label: t("command-palette.actions.voice-toggle"),
			subtitle: props.voiceJoined ? t("common.on") : t("common.off"),
			keywords: "voice call join leave mic 语音 连麦 加入 退出",
			icon: props.voiceJoined ? mdiMicrophone : mdiMicrophoneOff,
			run: () => emit("toggle-voice"),
		});
		if (props.voiceJoined) {
			items.push({
				id: "voice-mute",
				group: "room",
				label: t("command-palette.actions.voice-mute"),
				subtitle: props.voiceMuted ? t("voice.muted") : t("voice.in-voice"),
				shortcut: "V",
				keywords: "voice mic mute unmute 麦克风 闭麦 开麦 静音 语音",
				icon: props.voiceMuted ? mdiMicrophoneOff : mdiMicrophone,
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
		for (const video of store.state.room.queue.slice(0, 12)) {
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
	const nextLocale = store.state.settings.locale === "zh-CN" ? "en" : "zh-CN";
	const nextLocaleLabel = nextLocale === "zh-CN" ? "简体中文" : "English";
	items.push({
		id: "locale-switch",
		group: "themes",
		label: t("command-palette.actions.locale-switch", { name: nextLocaleLabel }),
		subtitle: store.state.settings.locale,
		keywords: "language locale chinese english 语言 中文 英文",
		icon: mdiTranslate,
		run: () => store.commit("settings/UPDATE", { locale: nextLocale }),
	});
	for (const themeKey of enumKeys(Theme)) {
		const themeLabel = t(`client-settings.themes.${themeKey}`);
		items.push({
			id: `theme-${themeKey}`,
			group: "themes",
			label: t("command-palette.actions.theme-item", { name: themeLabel }),
			subtitle: store.state.settings.theme === themeKey ? t("common.on") : undefined,
			keywords: `theme color appearance ${themeKey} ${themeLabel} 主题 皮肤 配色`,
			icon: mdiPaletteOutline,
			run: () => store.commit("settings/UPDATE", { theme: themeKey }),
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
});

const filteredItems = computed(() => {
	const needle = query.value.trim().toLocaleLowerCase();
	if (!needle) {
		return allItems.value;
	}
	const tokens = needle.split(WHITESPACE_RE).filter(Boolean);
	return allItems.value.filter(item => {
		if (item.group === "seek") {
			return true;
		}
		const haystack =
			`${item.label} ${item.subtitle ?? ""} ${item.shortcut ?? ""} ${item.keywords ?? ""}`.toLocaleLowerCase();
		return tokens.every(token => haystack.includes(token));
	});
});

const GROUP_ORDER: GroupId[] = ["seek", "playback", "media", "room", "queue", "themes", "nav"];
const groupedItems = computed(() => {
	const buckets = new Map<GroupId, PaletteItem[]>();
	for (const item of filteredItems.value) {
		const list = buckets.get(item.group) ?? [];
		list.push(item);
		buckets.set(item.group, list);
	}
	return GROUP_ORDER.filter(id => buckets.has(id)).map(id => ({
		id,
		items: buckets.get(id) ?? [],
	}));
});

const flatItems = computed(() => groupedItems.value.flatMap(g => g.items));
const activeItem = computed(() => {
	const candidate = flatItems.value[activeIndex.value];
	if (candidate && !candidate.disabled) {
		return candidate;
	}
	return flatItems.value.find(item => !item.disabled) ?? null;
});

function firstEnabledIndex(list: PaletteItem[]): number {
	const idx = list.findIndex(item => !item.disabled);
	return idx >= 0 ? idx : 0;
}

function stepActiveIndex(delta: 1 | -1) {
	const list = flatItems.value;
	if (list.length === 0) {
		return;
	}
	for (let step = 1; step <= list.length; step++) {
		const idx = (activeIndex.value + delta * step + list.length) % list.length;
		if (!list[idx]?.disabled) {
			activeIndex.value = idx;
			scrollActiveIntoView();
			return;
		}
	}
}

function focusSearch() {
	void nextTick().then(() => searchInput.value?.focus());
}

watch(
	() => props.modelValue,
	open => {
		if (open) {
			query.value = "";
			activeIndex.value = firstEnabledIndex(flatItems.value);
			focusSearch();
		}
	},
);

watch(flatItems, list => {
	const current = list[activeIndex.value];
	if (!current || current.disabled) {
		activeIndex.value = firstEnabledIndex(list);
	}
});

function setActiveById(id: string) {
	const idx = flatItems.value.findIndex(item => item.id === id);
	if (idx >= 0 && !flatItems.value[idx]?.disabled) {
		activeIndex.value = idx;
	}
}

function scrollActiveIntoView() {
	void nextTick().then(() => {
		const active = activeItem.value;
		if (!active || !listEl.value) {
			return;
		}
		const el = listEl.value.querySelector<HTMLElement>(`#cmd-item-${CSS.escape(active.id)}`);
		el?.scrollIntoView({ block: "nearest" });
	});
}

function runItem(item: PaletteItem) {
	if (item.disabled) {
		return;
	}
	emit("update:modelValue", false);
	item.run();
}

// The dialog's focus trap parks focus on the overlay content rather than the input, so the
// keys are handled at the window level while the palette is open; that keeps the arrows and
// Enter working no matter where the focus landed.
function onWindowKeyDown(e: KeyboardEvent) {
	if (!props.modelValue) {
		return;
	}
	onKeyDown(e);
}

onMounted(() => window.addEventListener("keydown", onWindowKeyDown));
onUnmounted(() => window.removeEventListener("keydown", onWindowKeyDown));

function onKeyDown(e: KeyboardEvent) {
	if (e.key === "ArrowDown") {
		e.preventDefault();
		stepActiveIndex(1);
	} else if (e.key === "ArrowUp") {
		e.preventDefault();
		stepActiveIndex(-1);
	} else if (e.key === "Enter" && !e.isComposing) {
		e.preventDefault();
		if (activeItem.value && !activeItem.value.disabled) {
			runItem(activeItem.value);
		}
	} else if (e.key === "Escape") {
		e.preventDefault();
		emit("update:modelValue", false);
	}
}
</script>

<style lang="scss" scoped>
.cmd-card {
	overflow: hidden;
	border: 1px solid var(--line-strong);
	border-radius: var(--r-lg);
	background: var(--popover, var(--card));
	box-shadow:
		var(--surface-highlight),
		var(--shadow-panel),
		0 24px 64px rgb(0 0 0 / 0.55);
}

.cmd-search-row {
	display: flex;
	align-items: center;
	gap: 10px;
	padding: 12px 16px;
	border-bottom: 1px solid var(--line-strong);
}

.cmd-search-icon {
	color: var(--primary);
	flex-shrink: 0;
}

.cmd-input {
	flex: 1 1 auto;
	min-width: 0;
	border: 0;
	background: transparent;
	color: var(--foreground);
	font-family: var(--font-body);
	font-size: 0.95rem;
	line-height: 1.5;
	outline: none;

	&::placeholder {
		color: var(--muted-foreground);
	}
}

.cmd-esc {
	padding: 2px 6px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.cmd-list {
	min-height: 0;
	max-height: min(460px, 64dvh);
	overflow-y: auto;
	padding: 6px;
	scrollbar-width: thin;
}

.cmd-empty {
	padding: 28px 16px;
	margin: 0;
	color: var(--muted-foreground);
	text-align: center;
	font-size: 0.9rem;
}

.cmd-group-label {
	padding: 8px 10px 4px;
	color: var(--signal);
	font-family: var(--font-mono);
	font-size: 0.68rem;
	letter-spacing: 0.12em;
	text-transform: uppercase;
}

.cmd-group-label:lang(zh) {
	font-family: var(--font-body);
	font-size: 0.72rem;
	font-weight: 600;
	letter-spacing: 0.04em;
}

.cmd-item {
	min-height: 44px;
	display: flex;
	align-items: center;
	gap: 10px;
	width: 100%;
	padding: 8px 10px;
	border: 1px solid transparent;
	border-radius: 8px;
	background: transparent;
	color: var(--foreground);
	font-family: var(--font-body);
	font-size: 0.88rem;
	text-align: left;
	cursor: pointer;

	&.is-active {
		background: color-mix(in srgb, var(--primary) 14%, transparent);
		border-color: color-mix(in srgb, var(--primary) 42%, transparent);
	}

	&.is-disabled {
		opacity: 0.48;
		cursor: not-allowed;
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: -2px;
	}
}

.cmd-item-icon {
	color: var(--muted-foreground);
	flex-shrink: 0;
}

.cmd-item.is-active .cmd-item-icon {
	color: var(--primary);
}

.cmd-item-label {
	flex: 1 1 auto;
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.cmd-item-sub {
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.74rem;
	flex-shrink: 0;
}

.cmd-item-kbd {
	padding: 1px 6px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.7rem;
	flex-shrink: 0;
}

.cmd-footer {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 8px 16px;
	border-top: 1px solid var(--line);
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.7rem;
}

.cmd-count {
	font-variant-numeric: tabular-nums;
	opacity: 0.8;
}
@media (max-height: 480px) {
	.cmd-footer {
		display: none;
	}
	.cmd-search-row {
		padding-block: 8px;
	}
}
:global(.player-fullscreen .ott-cmd-dialog .cmd-card) {
	background: color-mix(in srgb, var(--card) 88%, transparent);
}
</style>
