<template>
	<div>
		<!-- HACK: For some reason, safari really doesn't like typescript enums. As a result, we are forced to not use the enums, and use their literal values instead. -->
		<v-container
			fluid
			:class="{
				'room': true,
				'fullscreen': store.state.fullscreen,
				'layout-default': store.state.settings.roomLayout === 'default',
				'layout-theater': store.state.settings.roomLayout === 'theater',
				'is-resizing-sidebar': isResizingSidebar,
			}"
			:style="roomStyle"
			v-if="!showDisconnectedOverlay"
		>
			<div class="room-header" v-if="!store.state.fullscreen">
				<h1 class="room-title" :title="roomDisplayTitle">
					{{ roomDisplayTitle }}
				</h1>
				<v-btn
					v-if="mdAndUp"
					variant="outlined"
					size="small"
					class="cmd-trigger-btn"
					:prepend-icon="mdiMagnify"
					:aria-label="$t('command-palette.open')"
					data-cy="command-palette-trigger"
					@click="openCommandPalette"
				>
					<span>{{ $t("command-palette.open") }}</span>
					<kbd class="cmd-trigger-kbd">Ctrl K</kbd>
				</v-btn>
				<div class="grow"><!-- Spacer --></div>
				<div class="room-status">
					<RoomVisibilityMenu @open-settings="openRoomSettings('room')" />
					<v-btn
						class="room-settings-trigger"
						data-cy="room-settings-trigger"
						variant="tonal"
						size="small"
						:prepend-icon="mdiTuneVariant"
						:aria-label="$t('room.tabs.settings')"
						@click="openRoomSettings('room')"
					>
						<span>{{ $t("room.tabs.settings") }}</span>
					</v-btn>
					<span class="connect-pill" :class="{ 'is-connected': isConnected }">
						<v-icon :icon="mdiCircle" :color="connectionStatusColor" size="x-small" />
						<span id="connectStatus">{{ connectionStatus }}</span>
					</span>
				</div>
			</div>
			<RoomConnectionNotice v-if="!store.state.fullscreen" />
			<div class="video-container" :class="{ 'with-notes': showNotesSidebar }">
				<div
					v-if="ambientThumbUrl"
					class="player-ambient-glow"
					:style="{ backgroundImage: `url(${ambientThumbUrl})` }"
					aria-hidden="true"
				></div>
				<div
					class="video-subcontainer"
					:class="{
						'player-fullscreen': store.state.fullscreen,
						'cursor-hidden': store.state.fullscreen && !controlsVisible,
					}"
					ref="fullscreenContainer"
					:style="{ '--player-controls-height': `${controlsHeight}px` }"
					@pointermove.capture="controls.mouseMove"
				>
					<div class="player-container" data-cy="player-container">
						<PlayerStatsPanel
							v-if="statsOpen"
							:video-element="statsVideoElement"
							@close="closeStats"
						/>
						<BufferGateNotice v-if="hasRoomSync" />
						<div
							class="voice-bar"
							:class="{
								'voice-bar-collapsed':
									voiceBarCollapsed || (voiceJoined && !controlsVisible),
								'voice-bar-ambient': voiceJoined && !controlsVisible,
							}"
							v-if="voiceAvailable && (controlsVisible || voiceJoined)"
							data-cy="voice-bar"
						>
							<v-btn
								:color="voiceSpeaking ? 'primary' : undefined"
								:variant="voiceJoined && !voiceMuted ? 'flat' : 'plain'"
								size="small"
								density="comfortable"
								:aria-label="voiceToggleLabel"
								:aria-pressed="voiceJoined ? voiceMuted : undefined"
								:data-cy="voiceJoined ? 'voice-mute' : 'voice-join'"
								@click="voiceJoined ? toggleVoiceMute() : joinVoice()"
							>
								<v-icon
									:icon="
										voiceJoined && !voiceMuted
											? mdiMicrophone
											: mdiMicrophoneOff
									"
								/>
								<v-tooltip activator="parent" location="top" :disabled="!canHover">
									{{ voiceToggleLabel }}
								</v-tooltip>
							</v-btn>
							<template v-if="!voiceBarCollapsed && controlsVisible">
								<v-btn
									v-if="voiceJoined"
									variant="plain"
									size="small"
									density="comfortable"
									:aria-label="$t('room.voice-leave')"
									data-cy="voice-leave"
									@click="leaveVoice()"
								>
									<v-icon :icon="mdiPhoneHangup" />
									<v-tooltip
										activator="parent"
										location="top"
										:disabled="!canHover"
									>
										{{ $t("room.voice-leave") }}
									</v-tooltip>
								</v-btn>
								<span class="voice-count" v-if="voiceParticipants.length > 0">
									{{
										$t("room.voice-participants", {
											count: voiceParticipants.length,
										})
									}}
								</span>
								<span
									v-if="voiceStatus"
									class="voice-status"
									:class="`voice-status-${voiceStatus.tone}`"
									:title="voiceStatusDetail"
									data-cy="voice-status"
								>
									{{ voiceStatus.text }}
								</span>
								<span class="voice-error" v-if="voiceError">
									{{ voiceErrorText }}
								</span>
							</template>
							<v-btn
								v-if="controlsVisible"
								variant="plain"
								size="small"
								density="comfortable"
								:aria-label="
									$t(
										voiceBarCollapsed
											? 'room.voice-expand'
											: 'room.voice-collapse',
									)
								"
								:data-cy="voiceBarCollapsed ? 'voice-expand' : 'voice-collapse'"
								@click="toggleVoiceBar()"
							>
								<v-icon
									:icon="voiceBarCollapsed ? mdiChevronRight : mdiChevronLeft"
								/>
								<v-tooltip activator="parent" location="top" :disabled="!canHover">
									{{
										$t(
											voiceBarCollapsed
												? "room.voice-expand"
												: "room.voice-collapse",
										)
									}}
								</v-tooltip>
							</v-btn>
						</div>
						<OmniPlayer
							v-if="hasRoomSync"
							:source="currentSource"
							:playback-blocked="mediaPlaybackBlocked"
							:seeking-playback="pendingLocalSeek"
							:preparing-playback="playbackPreparationState.active"
							:preparation-failed="playbackPreparationState.failed"
							:waiting-for-prepared-playback="waitingForPreparedPlayback"
							@apiready="onPlayerApiReady"
							@playing="onPlaybackChange(true)"
							@paused="onPlaybackChange(false)"
							@ready="onPlayerReady"
							@loading-state="onMediaLoadingState"
							@retry="onPlayerRetry"
							@end="onMediaEnded"
						/>
						<div
							v-else
							class="room-player-loading"
							data-cy="room-player-loading"
							role="status"
							aria-live="polite"
						>
							<div class="player-skeleton" aria-hidden="true"></div>
							<div class="room-player-loading-status">
								<v-progress-circular indeterminate size="22" width="2" />
								<span>{{ connectionStatus }}</span>
							</div>
						</div>
						<!-- Simulated panel brightness: the fullscreen swipe dims the picture (and the
						     comments, like a real screen would) without touching the controls. -->
						<div
							class="player-dimmer"
							:style="{ opacity: dimmerOpacity }"
							aria-hidden="true"
						></div>
						<div
							v-if="showStartRoundPrompt"
							class="join-playback"
							role="status"
							data-cy="start-round"
						>
							<span class="join-playback-title">{{
								$t("player.start-round.title")
							}}</span>
							<v-btn
								color="primary"
								size="large"
								:prepend-icon="mdiPlay"
								data-cy="start-round-btn"
								@click.stop="startPreparedRound"
							>
								{{ $t("player.start-round.action") }}
							</v-btn>
							<span class="join-playback-hint">{{
								$t("player.start-round.hint")
							}}</span>
						</div>
						<div
							v-if="shouldJoinPlayback"
							class="join-playback"
							role="status"
							data-cy="join-playback"
						>
							<span class="join-playback-title">{{
								$t("player.join-playback.title")
							}}</span>
							<v-btn
								color="primary"
								size="large"
								:prepend-icon="mdiPlay"
								data-cy="join-playback-btn"
								@click.stop="onClickUnblockPlayback"
							>
								{{ $t("player.join-playback.action") }}
							</v-btn>
							<span class="join-playback-hint">{{
								$t("player.join-playback.hint")
							}}</span>
						</div>
						<div
							v-if="
								currentSource?.id &&
								currentSource.service !== 'bilibili' &&
								store.state.playerStatus !== 'error'
							"
							class="player-gesture-surface"
							:class="{
								'controls-hidden': !controlsVisible,
								'level-gestures': store.state.fullscreen,
							}"
							data-cy="player-gesture-surface"
							aria-hidden="true"
							@pointerdown="onSurfacePointerDown"
							@pointermove="gestures.pointerMove"
							@pointerup="gestures.pointerUp"
							@pointercancel="gestures.pointerCancel"
							@lostpointercapture="gestures.pointerCancel"
							@pointerleave="gestures.pointerLeave"
							@contextmenu.prevent="onSurfaceContextMenu"
							@click.prevent
							@dblclick.stop.prevent
						></div>
						<!-- The windowed layout keeps these outside the player; a native
						     fullscreen element only renders its own subtree. -->
						<div v-if="store.state.fullscreen" class="fullscreen-notices">
							<RoomConnectionNotice />
							<div class="banners">
								<RestoreQueue />
								<VoteSkip />
							</div>
						</div>
						<div
							class="player-gesture-hint"
							:class="{ 'is-level': Boolean(levelIndicator) }"
							v-if="gestureHint"
							role="status"
							aria-live="polite"
						>
							<div v-if="levelIndicator" class="gesture-level-row">
								<v-icon
									:icon="
										levelIndicator.kind === 'brightness'
											? mdiWhiteBalanceSunny
											: levelIndicator.percent === 0
												? mdiVolumeOff
												: mdiVolumeHigh
									"
									size="18"
									aria-hidden="true"
								/>
								<div class="gesture-level-track" aria-hidden="true">
									<div
										class="gesture-level-fill"
										:style="{ width: `${levelIndicator.percent}%` }"
									></div>
								</div>
								<span class="gesture-level-text">{{ gestureHint }}</span>
							</div>
							<span v-else>{{ gestureHint }}</span>
						</div>
						<div
							class="now-playing"
							v-if="currentSource?.id && controlsVisible"
							data-cy="now-playing"
						>
							<span>{{ $t("player.now-playing") }}</span>
							<strong v-if="episodeLabel">{{ episodeLabel }}</strong>
							<span class="now-playing-title">{{ nowPlaying.title }}</span>
						</div>
						<div
							class="in-video-chat"
							:class="{ 'in-video-chat--open': chatOpen }"
							ref="inVideoChatTarget"
							v-show="chatInside && !chatDockedInSidebar"
						></div>
					</div>
					<v-defaults-provider :defaults="fullscreenOverlayDefaults">
						<VideoControls
							:slider-position="sliderPosition"
							:true-position="truePosition"
							:controls-visible="controlsVisible"
							:key="currentSource?.id"
							:mode="controlsMode"
							@show-shortcuts="shortcutHelp = true"
							@show-stats="openStats"
							@resize="controlsHeight = $event"
						/>
						<PlayerShortcutsDialog v-if="shortcutHelp" v-model="shortcutHelp" />
					</v-defaults-provider>
				</div>
				<div class="video-side" ref="videoSideEl">
					<div
						v-if="showNotesSidebar"
						class="sidebar-resizer"
						:class="{ 'is-dragging': isResizingSidebar }"
						role="separator"
						aria-orientation="vertical"
						:aria-label="$t('room.sidebar.resize')"
						:title="$t('room.sidebar.resize')"
						:aria-valuemin="MIN_SIDEBAR_WIDTH"
						:aria-valuemax="MAX_SIDEBAR_WIDTH"
						:aria-valuenow="activeSidebarWidth ?? 340"
						tabindex="0"
						data-cy="sidebar-resizer"
						@pointerdown="onSidebarResizeStart"
						@pointermove="onSidebarResizeMove"
						@pointerup="onSidebarResizeEnd"
						@pointercancel="onSidebarResizeEnd"
						@dblclick="resetSidebarWidth"
						@keydown="onSidebarResizeKeydown"
					>
						<span class="sidebar-resizer-pill" aria-hidden="true"></span>
					</div>
					<div
						class="out-video-chat"
						ref="outVideoChatTarget"
						v-show="!chatInside && !chatDockedInSidebar"
					></div>
					<aside v-if="showNotesSidebar" class="notes-sidebar" data-cy="notes-sidebar">
						<div class="notes-sidebar-header">
							<div class="sidebar-switcher" role="tablist">
								<button
									type="button"
									role="tab"
									class="sidebar-tab-btn"
									:class="{ 'is-active': sidebarTab === 'notes' }"
									:aria-selected="sidebarTab === 'notes'"
									data-cy="sidebar-tab-notes"
									@click="sidebarTab = 'notes'"
								>
									{{ $t("room.sidebar.notes") }}
									<span v-if="notesCount > 0" class="sidebar-tab-badge">{{
										notesCount
									}}</span>
								</button>
								<button
									type="button"
									role="tab"
									class="sidebar-tab-btn"
									:class="{ 'is-active': sidebarTab === 'chat' }"
									:aria-selected="sidebarTab === 'chat'"
									data-cy="sidebar-tab-chat"
									@click="sidebarTab = 'chat'"
								>
									{{ $t("room.sidebar.chat") }}
								</button>
							</div>
							<v-btn
								icon
								size="x-small"
								variant="text"
								:aria-label="$t('player.notes-collapse')"
								data-cy="notes-collapse"
								@click="setNotesPanelOpen(false)"
							>
								<v-icon :icon="mdiChevronDoubleRight" />
								<v-tooltip activator="parent" location="left" :disabled="!canHover">
									{{ $t("player.notes-collapse") }}
								</v-tooltip>
							</v-btn>
						</div>
						<div class="notes-sidebar-body">
							<div
								ref="sidebarChatTarget"
								class="sidebar-chat-target"
								v-show="sidebarTab === 'chat'"
							></div>
							<RoomNotes v-show="sidebarTab === 'notes'" />
						</div>
					</aside>
				</div>
				<v-btn
					v-if="showNotesExpandButton"
					class="notes-expand"
					icon
					size="small"
					variant="flat"
					:aria-label="$t('player.notes-expand')"
					data-cy="notes-expand"
					@click="setNotesPanelOpen(true)"
				>
					<v-icon :icon="mdiNoteTextOutline" />
					<v-tooltip activator="parent" location="left" :disabled="!canHover">
						{{ $t("player.notes-expand") }}
					</v-tooltip>
				</v-btn>
				<Teleport v-if="chatTarget" :to="chatTarget">
					<Chat
						ref="chat"
						:docked="chatDockedInSidebar"
						:draft="chatDraft"
						@update:draft="chatDraft = $event"
						:controls-visible="controlsVisible"
						@activation-change="chatOpen = $event"
						@link-click="setAddPreviewText"
					/>
				</Teleport>
			</div>
			<div class="banners" v-show="!store.state.fullscreen">
				<RestoreQueue />
				<VoteSkip />
			</div>
			<div class="under-video-grid" v-show="!store.state.fullscreen">
				<div class="under-video-tabs">
					<v-tabs fixed-tabs v-model="queueTab" color="primary">
						<v-tab :aria-label="queueTabAriaLabel">
							<v-icon :icon="mdiFormatListBulleted" />
							<span class="tab-text">{{ $t("room.tabs.queue") }}</span>
							<v-chip size="x-small" class="room-tab-count">
								{{ queuePendingText }}
							</v-chip>
						</v-tab>
						<v-tab :aria-label="$t('common.add')">
							<v-icon :icon="mdiPlus" />
							<span class="tab-text">{{ $t("common.add") }}</span>
						</v-tab>
						<v-tab
							v-if="showNotesTabButton"
							data-cy="notes-tab"
							:aria-label="`${$t('room.tabs.notes')} ${notesCount}`"
						>
							<v-icon :icon="mdiNoteTextOutline" />
							<span class="tab-text">{{ $t("room.tabs.notes") }}</span>
							<v-chip size="x-small" class="room-tab-count">{{ notesCount }}</v-chip>
						</v-tab>
					</v-tabs>
					<v-window
						v-model="queueTab"
						class="queue-tab-content"
						transition="tab-slide"
						reverse-transition="tab-slide-back"
					>
						<v-window-item>
							<VideoQueue @switchtab="queueTab = 1" />
						</v-window-item>
						<v-window-item>
							<AddPreview ref="addpreview" @video-added="onVideoAdded" />
						</v-window-item>
						<v-window-item v-if="showNotesTabButton">
							<RoomNotes />
						</v-window-item>
					</v-window>
				</div>
				<div class="user-invite-container">
					<div v-if="debugMode" class="debug-container">
						<v-card>
							<v-card-title> Debug (prod: {{ production }}) </v-card-title>
							<v-list-item>
								Player status: {{ store.state.playerStatus }}
							</v-list-item>
							<v-list-item v-if="store.state.playerBufferPercent">
								Buffered:
								{{ Math.round(store.state.playerBufferPercent * 10000) / 100 }}%
							</v-list-item>
							<v-list-item
								v-if="
									store.state.playerBufferSpans &&
									store.state.playerBufferSpans.length > 0
								"
							>
								Buffered spans:
								{{ store.state.playerBufferSpans.length }}
								{{
									Array.from(
										{ length: store.state.playerBufferSpans.length },
										(v, k) => k++,
									)
										.map(
											i =>
												`${i}: [${secondsToTimestamp(
													store.state.playerBufferSpans?.start(i) ?? 0,
												)} => ${secondsToTimestamp(
													store.state.playerBufferSpans?.end(i) ?? 0,
												)}]`,
										)
										.join(" ")
								}}
							</v-list-item>
							<v-list-item>
								<span>Is Mobile: {{ isMobile }}</span>
							</v-list-item>
							<v-list-item>
								<span>Device Orientation: {{ orientation }}</span>
							</v-list-item>
							<v-list-item>
								<span>
									Video controls: timeoutId:
									{{ videoControlsHideTimeout }} visible:
									{{ controlsVisible }}
								</span>
							</v-list-item>
							<v-list-item>
								<v-btn @click="roomapi.kickMe()" :disabled="!isConnected">
									{{ $t("room.kick-me") }}
								</v-btn>
								<v-btn @click="roomapi.kickMe(1000)" :disabled="!isConnected">
									Disconnect Me
								</v-btn>
							</v-list-item>
						</v-card>
					</div>
					<ShareInvite />
					<UserList
						:users="Array.from(store.state.users.users.values())"
						:voice-user-ids="voiceUserIds"
						:muted-voice-user-ids="mutedVoiceUserIds"
						:speaking-user-ids="speakingUserIds"
					/>
				</div>
			</div>
		</v-container>
		<RoomCommandPalette
			v-if="commandPaletteLoaded"
			v-model="commandPaletteOpen"
			:danmaku-available="danmakuAvailable"
			:captions-supported="captionsSupportedForPalette"
			:captions-enabled="captions.isCaptionsEnabled.value"
			:pip-supported="pipBrowserSupported"
			:voice-available="voiceAvailable"
			:voice-joined="voiceJoined"
			:voice-muted="voiceMuted"
			:can-toggle-sidebar="showNotesTab && mdAndUp && !store.state.fullscreen"
			:sidebar-open="notesPanelOpen"
			:has-custom-sidebar-width="store.state.settings.sidebarWidth !== null"
			:available-playback-rates="playbackRate.availablePlaybackRates.value"
			@toggle-playback="togglePlayback"
			@skip="skipVideo"
			@seek-to="requestRoomSeek"
			@seek-delta="seekDelta"
			@step-rate="stepPlaybackRate"
			@set-rate="setPlaybackRateCommand"
			@adjust-volume="adjustVolumeCommand"
			@set-volume="setVolumeCommand"
			@toggle-mute="toggleMuteCommand"
			@toggle-captions="toggleCaptionsCommand"
			@toggle-danmaku="toggleDanmakuCommand"
			@toggle-pip="togglePipCommand"
			@toggle-layout="toggleLayoutCommand"
			@toggle-fullscreen="toggleFullscreenCommand"
			@toggle-stats="toggleStats"
			@toggle-chat="toggleChatCommand"
			@focus-chat="focusChatCommand"
			@toggle-voice="toggleVoiceCommand"
			@toggle-voice-mute="toggleVoiceMuteCommand"
			@open-shortcuts="shortcutHelp = true"
			@open-preferences="openPreferences"
			@open-room-settings="openRoomSettings('room')"
			@open-emby="openEmbyFromPalette"
			@copy-invite="copyRoomInvite"
			@switch-tab="queueTab = $event"
			@toggle-sidebar="toggleSidebarCommand"
			@switch-sidebar-tab="switchSidebarTabCommand"
			@reset-sidebar-width="resetSidebarWidth"
			@play-queue-item="playQueueItem"
			@navigate="navigateCommand"
		/>
		<RoomSettingsDialog
			v-if="roomSettingsLoaded"
			v-model="roomSettingsOpen"
			:scope="roomSettingsScope"
			@update:scope="roomSettingsScope = $event"
			:room-title="roomDisplayTitle"
		/>
		<AppFooter
			class="room-footer"
			v-show="!store.state.fullscreen && !showDisconnectedOverlay"
		/>
		<v-overlay
			class="overlay-disconnected"
			:model-value="showDisconnectedOverlay"
			content-class="content"
		>
			<RoomDisconnected @enter-password="passwordPromptVisible = true" />
		</v-overlay>
		<RoomPasswordDialog
			v-model="passwordPromptVisible"
			:room-name="roomNameForPassword"
			@verified="onPasswordVerified"
		/>
	</div>
</template>

<script lang="ts">
import {
	mdiPlay,
	mdiFormatListBulleted,
	mdiPlus,
	mdiTuneVariant,
	mdiChevronDoubleRight,
	mdiChevronLeft,
	mdiChevronRight,
	mdiCircle,
	mdiNoteTextOutline,
	mdiMicrophone,
	mdiMicrophoneOff,
	mdiPhoneHangup,
	mdiMagnify,
	mdiVolumeHigh,
	mdiVolumeOff,
	mdiWhiteBalanceSunny,
} from "@mdi/js";

import {
	defineAsyncComponent,
	defineComponent,
	ref,
	unref,
	computed,
	watch,
	onMounted,
	onUnmounted,
	nextTick,
	provide,
	useTemplateRef,
} from "vue";
const RoomCommandPalette = defineAsyncComponent(
	() => import("@/components/RoomCommandPalette.vue"),
);
const PlayerShortcutsDialog = defineAsyncComponent(
	() => import("@/components/PlayerShortcutsDialog.vue"),
);
const RoomSettingsDialog = defineAsyncComponent(
	() => import("@/components/RoomSettingsDialog.vue"),
);
import AddPreview from "@/components/AddPreview.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import Chat from "@/components/Chat.vue";
import UserList from "@/components/UserList.vue";
import VideoQueue from "@/components/VideoQueue.vue";
import { useDisplay } from "vuetify";
import RoomVisibilityMenu from "@/components/RoomVisibilityMenu.vue";
import RoomNotes from "@/components/RoomNotes.vue";
import ShareInvite from "@/components/ShareInvite.vue";
import RoomDisconnected from "../components/RoomDisconnected.vue";
import RoomPasswordDialog from "@/components/RoomPasswordDialog.vue";
import RoomConnectionNotice from "@/components/RoomConnectionNotice.vue";
import BufferGateNotice from "@/components/BufferGateNotice.vue";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import { useRouter, useRoute } from "vue-router";
import { useMediaQuery, useScreenOrientation } from "@vueuse/core";
import VideoControls from "@/components/controls/VideoControls.vue";
import RestoreQueue from "@/components/RestoreQueue.vue";
import VoteSkip from "@/components/VoteSkip.vue";
import { waitForToken } from "@/util/token";
import { secondsToTimestamp } from "@/util/timestamp";
import {
	useCaptions,
	useDanmaku,
	useMediaPlayer,
	usePlaybackRate,
	useVolume,
} from "@/components/composables";
import { useGrants } from "@/components/composables/grants";
import { useRoomFullscreen } from "@/components/composables/room-fullscreen";
import { useRoomGestures } from "@/components/composables/room-gestures";
import { useRoomNotices } from "@/components/composables/room-notices";
import { useRoomPlaybackController } from "@/components/composables/room-playback-controller";
import {
	usePlaybackStatusReporter,
	useRoomServerBridge,
} from "@/components/composables/room-server-bridge";
import { useRoomShortcuts } from "@/components/composables/room-shortcuts";
import { useRoomVoiceDisplay } from "@/components/composables/room-voice-display";
import { PlayerStatus, OttWebsocketError } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import {
	LIGHT_THEMES,
	MAX_SIDEBAR_WIDTH,
	MIN_SIDEBAR_WIDTH,
	RoomLayoutMode,
} from "@/stores/settings";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import { PlayerControlsActivityKey, usePlayerControls } from "@/util/player-controls";
import { usePlayerBrightness } from "@/util/player-brightness";
import { isPictureInPictureSupported, togglePictureInPicture } from "@/util/picture-in-picture";
import PlayerStatsPanel from "@/components/PlayerStatsPanel.vue";
import AppFooter from "@/components/AppFooter.vue";
import { nowPlayingDetails } from "@/util/now-playing";
import { subscribeServerClock } from "@/util/connection-latency";
import { attachServerClock } from "@/stores/room";

const HTTP_THUMB_RE = /^https?:\/\//i;

// biome-ignore lint/style/noVueOptionsApi: TODO: convert to setup
export default defineComponent({
	name: "room",
	components: {
		VideoControls,
		VideoQueue,
		OmniPlayer,
		Chat,
		AddPreview,
		UserList,
		RoomVisibilityMenu,
		RoomSettingsDialog,
		RoomNotes,
		ShareInvite,
		RoomDisconnected,
		RoomPasswordDialog,
		RoomConnectionNotice,
		BufferGateNotice,
		RestoreQueue,
		VoteSkip,
		PlayerShortcutsDialog,
		PlayerStatsPanel,
		AppFooter,
		RoomCommandPalette,
	},
	setup() {
		const store = useStore();
		const connection = useConnection();
		const roomapi = useRoomApi(connection);
		const { t, n } = useI18n();
		const router = useRouter();
		const route = useRoute();
		const roomDisplayTitle = computed(() =>
			store.state.room.title !== ""
				? store.state.room.title
				: store.state.room.isTemporary
					? t("room.title-temp")
					: store.state.room.name,
		);
		const queuePendingText = computed(() =>
			t("room.tabs.queue-pending", {
				count:
					store.state.room.queue.length <= 99 ? n(store.state.room.queue.length) : "99+",
			}),
		);
		const queueTabAriaLabel = computed(
			() => `${t("room.tabs.queue")} ${queuePendingText.value}`,
		);
		// The shared store survives navigation. Never start its previous video before
		// this visit receives the room's current source and playback state.
		const hasRoomSync = ref(false);
		const currentSource = computed(() =>
			hasRoomSync.value ? store.state.room.currentSource : null,
		);
		// Notes are append-only and only permanent rooms have storage for them.
		const showNotesTab = computed(() => hasRoomSync.value && !store.state.room.isTemporary);
		// Desktop docks the panel next to the video; narrow screens keep the tab instead.
		const { mdAndUp } = useDisplay();
		const canHover = useMediaQuery("(hover: hover) and (pointer: fine)");
		const notesPanelOpen = computed(() => store.state.settings.notesPanelOpen);
		const sidebarTab = ref<"notes" | "chat">("notes");
		const showNotesSidebar = computed(
			() =>
				showNotesTab.value &&
				mdAndUp.value &&
				!store.state.fullscreen &&
				notesPanelOpen.value,
		);
		const showNotesExpandButton = computed(
			() =>
				showNotesTab.value &&
				mdAndUp.value &&
				!store.state.fullscreen &&
				!notesPanelOpen.value,
		);
		const showNotesTabButton = computed(() => showNotesTab.value && !mdAndUp.value);
		function setNotesPanelOpen(open: boolean) {
			store.commit("settings/UPDATE", { notesPanelOpen: open });
		}
		const videoSideEl = useTemplateRef<HTMLDivElement>("videoSideEl");
		const isResizingSidebar = ref(false);
		const draggingSidebarWidth = ref<number | null>(null);
		let resizeStartX = 0;
		let resizeStartWidth = 340;
		let resizeMaxWidth = MAX_SIDEBAR_WIDTH;
		const activeSidebarWidth = computed(
			() => draggingSidebarWidth.value ?? store.state.settings.sidebarWidth,
		);
		const roomStyle = computed(() =>
			activeSidebarWidth.value !== null
				? { "--side-w": `${activeSidebarWidth.value}px` }
				: undefined,
		);
		function clampSidebarWidth(width: number, maxWidth = MAX_SIDEBAR_WIDTH): number {
			return Math.round(Math.min(maxWidth, Math.max(MIN_SIDEBAR_WIDTH, width)));
		}
		function onSidebarResizeStart(e: PointerEvent) {
			if (e.button !== 0 || !showNotesSidebar.value) {
				return;
			}
			const side = videoSideEl.value;
			const stageWidth = side?.parentElement?.getBoundingClientRect().width ?? 0;
			resizeStartWidth = side ? side.getBoundingClientRect().width : 340;
			resizeMaxWidth =
				stageWidth > 0
					? Math.min(
							MAX_SIDEBAR_WIDTH,
							Math.max(MIN_SIDEBAR_WIDTH, Math.floor(stageWidth * 0.45)),
						)
					: MAX_SIDEBAR_WIDTH;
			resizeStartX = e.clientX;
			isResizingSidebar.value = true;
			draggingSidebarWidth.value = clampSidebarWidth(resizeStartWidth, resizeMaxWidth);
			(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId);
			e.preventDefault();
		}
		function onSidebarResizeMove(e: PointerEvent) {
			if (!isResizingSidebar.value) {
				return;
			}
			draggingSidebarWidth.value = clampSidebarWidth(
				resizeStartWidth + (resizeStartX - e.clientX),
				resizeMaxWidth,
			);
		}
		function onSidebarResizeEnd(e: PointerEvent) {
			if (!isResizingSidebar.value) {
				return;
			}
			isResizingSidebar.value = false;
			(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId);
			const finalWidth = draggingSidebarWidth.value;
			draggingSidebarWidth.value = null;
			if (finalWidth !== null) {
				store.commit("settings/UPDATE", { sidebarWidth: finalWidth });
			}
		}
		function resetSidebarWidth() {
			draggingSidebarWidth.value = null;
			store.commit("settings/UPDATE", { sidebarWidth: null });
		}
		function onSidebarResizeKeydown(e: KeyboardEvent) {
			if (e.key === "Home") {
				e.preventDefault();
				resetSidebarWidth();
				return;
			}
			if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") {
				return;
			}
			e.preventDefault();
			const current =
				activeSidebarWidth.value ?? videoSideEl.value?.getBoundingClientRect().width ?? 340;
			const delta = e.key === "ArrowLeft" ? 16 : -16;
			store.commit("settings/UPDATE", {
				sidebarWidth: clampSidebarWidth(current + delta),
			});
		}
		const notesCount = computed(() => store.state.notes.notes.length);
		const isLightTheme = computed(() => LIGHT_THEMES.includes(store.state.settings.theme));
		const ambientThumbUrl = computed(() => {
			if (isLightTheme.value || store.state.fullscreen) {
				return "";
			}
			const thumb = currentSource.value?.thumbnail?.trim() ?? "";
			return HTTP_THUMB_RE.test(thumb) ? thumb : "";
		});
		const nowPlaying = computed(() => nowPlayingDetails(currentSource.value));
		const episodeLabel = computed(() =>
			nowPlaying.value.episode
				? t(
						nowPlaying.value.season ? "player.season-episode" : "player.episode",
						nowPlaying.value,
					)
				: "",
		);
		const player = useMediaPlayer();
		const volume = useVolume();
		const playbackRate = usePlaybackRate();
		const {
			voiceAvailable,
			voiceJoined,
			voiceMuted,
			voiceToggleLabel,
			voiceSpeaking,
			voiceParticipants,
			voiceRelay,
			voiceError,
			voiceStatus,
			voiceStatusDetail,
			voiceErrorText,
			voiceBarCollapsed,
			joinVoice,
			leaveVoice,
			toggleVoiceMute,
			toggleVoiceBar,
		} = useRoomVoiceDisplay(t);
		const voiceUserIds = computed(() => new Set<string>(voiceParticipants.value));
		const mutedVoiceUserIds = computed(() => {
			const ids = new Set<string>();
			if (voiceJoined.value && voiceMuted.value && store.state.users.you.id) {
				ids.add(store.state.users.you.id);
			}
			return ids;
		});
		const speakingUserIds = computed(() => {
			const ids = new Set<string>();
			if (voiceJoined.value && voiceSpeaking.value && store.state.users.you.id) {
				ids.add(store.state.users.you.id);
			}
			return ids;
		});
		const granted = useGrants();
		const { available: danmakuAvailable } = useDanmaku();
		const chat = ref<InstanceType<typeof Chat> | null>(null);
		const chatOpen = ref(false);
		const chatDraft = ref("");
		const shortcutHelp = ref(false);
		const commandPaletteOpen = ref(false);
		const commandPaletteLoaded = ref(false);
		function openCommandPalette() {
			commandPaletteLoaded.value = true;
			commandPaletteOpen.value = true;
		}
		const roomSettingsOpen = ref(false);
		const roomSettingsLoaded = ref(false);
		const roomSettingsScope = ref<"room" | "preferences">("room");
		function openRoomSettings(scope: "room" | "preferences" = "room") {
			roomSettingsScope.value = scope;
			roomSettingsLoaded.value = true;
			roomSettingsOpen.value = true;
		}
		const statsOpen = ref(false);
		const statsVideoElement = computed(() => player.player.value?.getVideoElement?.());
		function toggleStats() {
			statsOpen.value = !statsOpen.value;
		}
		function closeStats() {
			statsOpen.value = false;
		}
		function openStats() {
			statsOpen.value = true;
		}
		const controlsHeight = ref(90);

		function rewriteUrlToRoomName() {
			if (store.state.room.name.length === 0) {
				return;
			}
			if (route.params.roomId !== store.state.room.name) {
				console.debug(
					`room name does not match URL, rewriting to "${store.state.room.name}"`,
				);
				router.replace({
					name: "room",
					params: { roomId: store.state.room.name },
				});
			}
		}

		// Placeholder ref wired to playback.mediaPlaybackBlocked below so controls can query it.
		const playbackBlockedRef = ref(false);
		const controls = usePlayerControls(
			() =>
				!store.state.room.isPlaying ||
				!currentSource.value?.id ||
				playbackBlockedRef.value ||
				store.state.playerStatus === PlayerStatus.error ||
				chatOpen.value ||
				statsOpen.value ||
				shortcutHelp.value,
			() => store.state.settings.controlsHideSeconds,
		);
		const controlsVisible = controls.visible;
		const videoControlsHideTimeout = controls.timeout;
		provide(PlayerControlsActivityKey, controls);
		const {
			fullscreen,
			fullscreenContainer,
			fullscreenOverlayDefaults,
			syncFullscreenNoticeHost,
		} = useRoomFullscreen();
		function setVideoControlsVisibility(visible: boolean) {
			if (visible) {
				controls.activity();
			} else {
				controls.hide();
			}
		}
		function activateVideoControls() {
			controls.activity();
		}

		const controlsMode = computed(() =>
			currentSource.value?.service === "youtube" ? "outside-video" : "in-video",
		);
		const chatInside = computed(
			() => controlsMode.value === "in-video" || store.state.fullscreen,
		);
		const inVideoChatTarget = useTemplateRef<HTMLDivElement>("inVideoChatTarget");
		const outVideoChatTarget = useTemplateRef<HTMLDivElement>("outVideoChatTarget");
		const sidebarChatTarget = useTemplateRef<HTMLDivElement>("sidebarChatTarget");
		const chatDockedInSidebar = computed(
			() => showNotesSidebar.value && sidebarTab.value === "chat",
		);
		const chatTarget = computed(() => {
			if (chatDockedInSidebar.value && sidebarChatTarget.value) {
				return sidebarChatTarget.value;
			}
			return chatInside.value ? inVideoChatTarget.value : outVideoChatTarget.value;
		});

		const playback = useRoomPlaybackController({
			store,
			connection,
			roomapi,
			granted,
			hasRoomSync,
			currentSource,
			player,
			volume,
			statsVideoElement,
			setVideoControlsVisibility,
			activateVideoControls,
			rewriteUrlToRoomName,
		});
		const {
			mediaPlaybackBlocked,
			pendingLocalSeek,
			playbackPreparationState,
			waitingForPreparedPlayback,
			shouldJoinPlayback,
			needsLocalPlayback,
			showStartRoundPrompt,
			truePosition,
			sliderPosition,
			wantsPlayback,
			seekBounds,
			reconcilePreparedStart,
			tickPreparation,
			cancelPreparation,
			startPreparedRound,
			onSyncMsg,
			togglePlayback,
			seekDelta,
			requestRoomSeek,
			onClickUnblockPlayback,
			onPlayerApiReady,
			onPlayerReady,
			onPlaybackChange,
			onMediaLoadingState,
			onMediaEnded,
			onPlayerRetry,
		} = playback;
		watch(
			mediaPlaybackBlocked,
			blocked => {
				playbackBlockedRef.value = blocked;
			},
			{ immediate: true, flush: "sync" },
		);

		let disposed = false;
		let syncActive = false;
		useRoomServerBridge({
			connection,
			store,
			roomapi,
			onSync: onSyncMsg,
			isSyncActive: () => syncActive && !disposed,
		});
		usePlaybackStatusReporter({
			connection,
			store,
			playbackBlocked: needsLocalPlayback,
		});

		// connection status
		const isConnected = computed(() => connection.connected.value);
		const connectionStatus = computed(() => {
			if (connection.connected.value) {
				return t("room.con-status.connected");
			}
			if (connection.issue.value === "timeout") {
				return t("room.con-status.timeout");
			}
			if (connection.issue.value === "network") {
				return t("room.con-status.reconnecting");
			}
			return t("room.con-status.connecting");
		});
		const connectionStatusColor = computed(() =>
			connection.connected.value ? "success" : "warning",
		);
		const passwordPromptVisible = ref(false);
		const roomNameForPassword = computed(() => {
			const routeRoomId = (route.params.roomId as string) || "";
			if (
				store.state.room.name &&
				routeRoomId &&
				store.state.room.name.toLowerCase() === routeRoomId.toLowerCase()
			) {
				return store.state.room.name;
			}
			return routeRoomId || store.state.room.name || "";
		});
		const showDisconnectedOverlay = computed(
			() => !!connection.kickReason.value && !passwordPromptVisible.value,
		);
		watch(connection.kickReason, reason => {
			if (reason === OttWebsocketError.ROOM_PASSWORD_REQUIRED) {
				passwordPromptVisible.value = true;
			}
		});
		watch(showDisconnectedOverlay, disconnected => {
			if (disconnected) {
				void fullscreen.exit();
			}
		});

		function onPasswordVerified() {
			passwordPromptVisible.value = false;
			connection.connect(route.params.roomId as string);
		}

		let roomCreatedTimer: ReturnType<typeof setTimeout> | null = null;
		function onRoomCreated() {
			if (disposed) {
				return;
			}
			hasRoomSync.value = false;
			mediaPlaybackBlocked.value = false;
			if (connection.active.value) {
				connection.disconnect();
			}
			if (roomCreatedTimer !== null) {
				clearTimeout(roomCreatedTimer);
			}
			roomCreatedTimer = setTimeout(() => {
				roomCreatedTimer = null;
				if (!disposed && !connection.active.value) {
					connection.connect(route.params.roomId as string);
				}
			}, 100);
		}

		let roomCreatedUnsub: (() => void) | null = null;
		let stopServerClockSubscription: (() => void) | null = null;
		let stopRoomAnchorSubscription: (() => void) | null = null;
		onMounted(async () => {
			syncFullscreenNoticeHost();
			while (!disposed) {
				try {
					await waitForToken(store);
					break;
				} catch {
					if (disposed) {
						return;
					}
					store.commit("toast/ADD_TOAST", {
						style: ToastStyle.Error,
						content: t("room.con-status.token-retry"),
						duration: 6000,
					});
					await new Promise(resolve => setTimeout(resolve, 5000));
				}
			}
			if (disposed) {
				return;
			}

			syncActive = true;
			stopServerClockSubscription = subscribeServerClock(() => reconcilePreparedStart());
			stopRoomAnchorSubscription = attachServerClock(store);
			if (!connection.active.value) {
				connection.connect(route.params.roomId as string);
			}

			roomCreatedUnsub = store.subscribe(mutation => {
				if (mutation.type === "misc/ROOM_CREATED") {
					onRoomCreated();
				}
			});
		});

		onUnmounted(() => {
			disposed = true;
			syncActive = false;
			if (roomCreatedTimer !== null) {
				clearTimeout(roomCreatedTimer);
				roomCreatedTimer = null;
			}
			stopServerClockSubscription?.();
			stopServerClockSubscription = null;
			stopRoomAnchorSubscription?.();
			stopRoomAnchorSubscription = null;
			connection.disconnect();
			roomCreatedUnsub?.();
			roomCreatedUnsub = null;
		});

		const captions = useCaptions();
		function isCaptionsSupported() {
			return captions.isCaptionsSupported.value;
		}
		function getCaptionsTracks() {
			return captions.captionsTracks.value;
		}

		// misc UI stuff
		const isMobile = useMediaQuery(PHONE_MAX_QUERY);
		const orientation = useScreenOrientation();
		const queueTab = ref(0);
		let fullscreenHintShown = false;

		onMounted(() => {
			if (!orientation.isSupported.value) {
				return;
			}

			watch(orientation.orientation, async newOrientation => {
				if (!newOrientation) {
					return;
				}
				if (isMobile.value) {
					if (newOrientation.startsWith("landscape")) {
						const native = await fullscreen.enter();
						if (!native && !fullscreenHintShown) {
							fullscreenHintShown = true;
							toast.add({
								style: ToastStyle.Neutral,
								content: t("room.fullscreen-hint"),
								duration: 6000,
							});
						}
					} else {
						await fullscreen.exit();
					}
				}
			});
		});

		function onVideoTap() {
			if (chatOpen.value) {
				chat.value?.setActivated(false);
				controls.hide();
			} else if (controlsVisible.value) {
				controls.hide();
			} else {
				activateVideoControls();
			}
		}

		function onVideoDoubleTap() {
			activateVideoControls();
			if (!connection.connected.value) {
				return;
			}
			if ((mediaPlaybackBlocked.value || shouldJoinPlayback.value) && wantsPlayback()) {
				onClickUnblockPlayback();
				return;
			}
			if (!granted("playback.play-pause")) {
				showInteractionNotice("play-pause-denied");
				return;
			}
			togglePlayback();
		}

		// Interaction read-outs and the fullscreen swipe levels share one set of timers.
		const playerBrightness = usePlayerBrightness();
		const notices = useRoomNotices({
			t,
			brightness: playerBrightness,
			getVolume: () => volume.volume.value,
			setVolume: next => {
				if (volume.isMuted.value && next > 0) {
					volume.isMuted.value = false;
				}
				volume.volume.value = next;
			},
		});
		const { showInteractionNotice, levelIndicator } = notices;
		const {
			gestures,
			gestureHint,
			dimmerOpacity,
			onSurfacePointerDown,
			onSurfaceContextMenu,
			temporarySpeed,
		} = useRoomGestures({
			getPosition: () => truePosition.value,
			getBounds: seekBounds,
			granted,
			connected: connection.connected,
			store,
			requestRoomSeek,
			toggleFullscreen: () => {
				void fullscreen.toggle();
			},
			onTap: onVideoTap,
			onDoubleTap: onVideoDoubleTap,
			isPlaying: () => store.state.room.isPlaying && !mediaPlaybackBlocked.value,
			mediaPlaybackBlocked: () => mediaPlaybackBlocked.value,
			availablePlaybackRates: () => playbackRate.availablePlaybackRates.value,
			roomapi,
			currentSource,
			brightness: playerBrightness,
			t,
			notices,
			activateControls: activateVideoControls,
			onContextMenu: toggleStats,
			onVisibilityChange: tickPreparation,
		});

		const addpreview = ref<typeof AddPreview | null>(null);
		function onVideoAdded() {
			queueTab.value = 0;
			const target = fullscreenContainer.value;
			if (target && typeof target.scrollIntoView === "function") {
				const reducedMotion =
					typeof window.matchMedia === "function" &&
					window.matchMedia("(prefers-reduced-motion: reduce)").matches;
				target.scrollIntoView({
					behavior: reducedMotion ? "auto" : "smooth",
					block: "nearest",
				});
			}
		}
		async function setAddPreviewText(text: string) {
			queueTab.value = 1;
			await nextTick();
			if (!addpreview.value) {
				await nextTick();
			}
			if (addpreview.value) {
				addpreview.value.setAddPreviewText(text);
			} else {
				console.error("addpreview is not mounted, can't set text");
			}
		}

		// small helper aliases
		const production = computed(() => store.state.production);

		// debug mode
		const debugMode = ref(!unref(production));
		provide("debugMode", debugMode);

		const pipBrowserSupported = isPictureInPictureSupported();
		const captionsSupportedForPalette = computed(
			() =>
				currentSource.value?.service === "youtube" ||
				(captions.isCaptionsSupported.value && captions.captionsTracks.value.length > 0),
		);

		function stepPlaybackRate(direction: -1 | 1) {
			if (!granted("playback.speed") || !currentSource.value?.id) {
				return;
			}
			const rates = playbackRate.availablePlaybackRates.value.length
				? playbackRate.availablePlaybackRates.value
				: [0.5, 0.75, 1, 1.25, 1.5, 2];
			const current = playbackRate.playbackRate.value || 1;
			let idx = rates.findIndex(r => Math.abs(r - current) < 0.01);
			if (idx < 0) {
				idx = rates.reduce(
					(best, r, i) =>
						Math.abs(r - current) < Math.abs(rates[best] - current) ? i : best,
					0,
				);
			}
			const nextIdx = Math.min(rates.length - 1, Math.max(0, idx + direction));
			if (rates[nextIdx] !== undefined && Math.abs(rates[nextIdx] - current) >= 0.01) {
				roomapi.setPlaybackRate(rates[nextIdx]);
			}
		}

		function setPlaybackRateCommand(rate: number) {
			if (!granted("playback.speed") || !currentSource.value?.id) {
				return;
			}
			roomapi.setPlaybackRate(rate);
		}

		function setVolumeCommand(nextVol: number) {
			const clamped = Math.min(100, Math.max(0, Math.round(nextVol)));
			if (volume.isMuted.value && clamped > 0) {
				volume.isMuted.value = false;
			}
			volume.volume.value = clamped;
			notices.showLevelSnapshot("volume", clamped);
			activateVideoControls();
		}

		function adjustVolumeCommand(delta: number) {
			setVolumeCommand(volume.volume.value + delta);
		}

		function toggleCaptionsCommand() {
			if (!captionsSupportedForPalette.value) {
				return;
			}
			captions.isCaptionsEnabled.value = !captions.isCaptionsEnabled.value;
		}

		function togglePipCommand() {
			if (!pipBrowserSupported) {
				return;
			}
			const video =
				player.player.value?.getVideoElement?.() ??
				document.querySelector<HTMLVideoElement>(".player-container video");
			if (video) {
				void togglePictureInPicture(video);
			}
		}

		function toggleSidebarCommand() {
			if (showNotesTab.value && mdAndUp.value && !store.state.fullscreen) {
				setNotesPanelOpen(!notesPanelOpen.value);
			}
		}

		function switchSidebarTabCommand(tab: "notes" | "chat") {
			if (showNotesTab.value && mdAndUp.value && !store.state.fullscreen) {
				setNotesPanelOpen(true);
				sidebarTab.value = tab;
			}
		}

		function toggleChatCommand() {
			chat.value?.setActivated(!chatOpen.value);
		}

		function focusChatCommand() {
			chat.value?.activateAndFocus();
		}

		function toggleVoiceCommand() {
			if (!voiceAvailable.value) {
				return;
			}
			if (voiceJoined.value) {
				leaveVoice();
			} else {
				void joinVoice();
			}
		}

		function toggleVoiceMuteCommand() {
			if (!voiceAvailable.value) {
				return;
			}
			if (voiceJoined.value) {
				toggleVoiceMute();
			} else {
				void joinVoice();
			}
		}

		function navigateCommand(path: string) {
			void router.push(path);
		}

		useRoomShortcuts({
			store,
			roomapi,
			granted,
			mediaPlaybackBlocked,
			togglePlayback,
			seekDelta,
			requestRoomSeek,
			cancelPreparation,
			temporarySpeed,
			volume,
			danmakuAvailable,
			activateVideoControls,
			chatOpen,
			setChatActivated: active => chat.value?.setActivated(active),
			activateAndFocusChat: () => chat.value?.activateAndFocus(),
			toggleFullscreen: () => fullscreen.toggle(),
			exitFullscreen: () => fullscreen.exit(),
			shortcutHelp,
			debugMode,
			statsOpen,
			onOpenCommandPalette: openCommandPalette,
			onVolumeAdjust: percent => notices.showLevelSnapshot("volume", percent),
			onStepRate: stepPlaybackRate,
			onToggleCaptions: toggleCaptionsCommand,
			onToggleLayout: toggleLayoutCommand,
			onToggleSidebar: toggleSidebarCommand,
			onTogglePip: togglePipCommand,
			onToggleVoice: toggleVoiceMuteCommand,
			onOpenRoomSettings: () => openRoomSettings("room"),
		});

		function skipVideo() {
			if (!granted("playback.skip")) {
				return;
			}
			cancelPreparation();
			roomapi.skip();
		}

		function toggleMuteCommand() {
			volume.isMuted.value = !volume.isMuted.value;
			notices.showLevelSnapshot("volume", volume.isMuted.value ? 0 : volume.volume.value);
		}

		function toggleDanmakuCommand() {
			if (!danmakuAvailable.value) {
				return;
			}
			store.commit("settings/UPDATE", {
				danmakuEnabled: !store.state.settings.danmakuEnabled,
			});
		}

		function toggleLayoutCommand() {
			const next =
				store.state.settings.roomLayout === RoomLayoutMode.theater
					? RoomLayoutMode.default
					: RoomLayoutMode.theater;
			store.commit("settings/UPDATE", { roomLayout: next });
		}

		function toggleFullscreenCommand() {
			void fullscreen.toggle();
		}

		function openPreferences() {
			openRoomSettings("preferences");
		}

		async function openEmbyFromPalette() {
			queueTab.value = 1;
			await nextTick();
			if (!addpreview.value) {
				await nextTick();
			}
			addpreview.value?.openEmby?.();
		}

		async function copyRoomInvite() {
			const link = store.state.shortUrl
				? `https://${store.state.shortUrl}/${encodeURIComponent(store.state.room.name)}`
				: window.location.href.split("?")[0];
			try {
				await navigator.clipboard.writeText(link);
				toast.add({
					style: ToastStyle.Success,
					content: t("share-invite.copied"),
					duration: 3000,
				});
			} catch {
				toast.add({
					style: ToastStyle.Error,
					content: t("share-invite.copy-failed"),
					duration: 5000,
				});
			}
		}

		function playQueueItem(video: QueueItem) {
			if (granted("manage-queue.play-now")) {
				roomapi.playNow(video);
			}
		}

		return {
			store,
			roomapi,
			granted,

			controlsVisible,
			controlsHeight,
			controls,
			gestures,
			gestureHint,
			levelIndicator,
			dimmerOpacity,
			ambientThumbUrl,
			canHover,
			mdAndUp,
			onSurfacePointerDown,
			onSurfaceContextMenu,
			onVideoTap,
			chat,
			chatOpen,
			chatDraft,
			chatInside,
			chatDockedInSidebar,
			chatTarget,
			sidebarTab,
			shortcutHelp,
			commandPaletteOpen,
			commandPaletteLoaded,
			openCommandPalette,
			roomSettingsOpen,
			roomSettingsLoaded,
			roomSettingsScope,
			openRoomSettings,
			skipVideo,
			stepPlaybackRate,
			setPlaybackRateCommand,
			adjustVolumeCommand,
			setVolumeCommand,
			toggleMuteCommand,
			toggleCaptionsCommand,
			toggleDanmakuCommand,
			togglePipCommand,
			toggleLayoutCommand,
			toggleFullscreenCommand,
			toggleSidebarCommand,
			switchSidebarTabCommand,
			toggleChatCommand,
			focusChatCommand,
			toggleVoiceCommand,
			toggleVoiceMuteCommand,
			navigateCommand,
			openPreferences,
			openEmbyFromPalette,
			copyRoomInvite,
			playQueueItem,
			captions,
			captionsSupportedForPalette,
			pipBrowserSupported,
			playbackRate,
			statsOpen,
			statsVideoElement,
			toggleStats,
			closeStats,
			openStats,
			fullscreenOverlayDefaults,
			videoControlsHideTimeout,
			controlsMode,

			truePosition,
			sliderPosition,

			isConnected,
			hasRoomSync,
			connectionStatus,
			connectionStatusColor,
			showDisconnectedOverlay,
			passwordPromptVisible,
			roomNameForPassword,
			onPasswordVerified,

			player,
			volume,
			voiceAvailable,
			voiceJoined,
			voiceMuted,
			voiceToggleLabel,
			voiceSpeaking,
			voiceParticipants,
			voiceUserIds,
			mutedVoiceUserIds,
			speakingUserIds,
			voiceRelay,
			voiceError,
			voiceStatus,
			voiceStatusDetail,
			voiceErrorText,
			voiceBarCollapsed,
			joinVoice,
			leaveVoice,
			toggleVoiceMute,
			toggleVoiceBar,
			togglePlayback,
			onPlayerApiReady,
			onPlayerReady,
			onPlaybackChange,
			onMediaLoadingState,
			onMediaEnded,
			onPlayerRetry,
			playbackPreparationState,
			waitingForPreparedPlayback,
			isCaptionsSupported,
			getCaptionsTracks,

			isMobile,
			queueTab,
			showNotesTab,
			notesPanelOpen,
			showNotesSidebar,
			showNotesExpandButton,
			showNotesTabButton,
			setNotesPanelOpen,
			MIN_SIDEBAR_WIDTH,
			MAX_SIDEBAR_WIDTH,
			isResizingSidebar,
			activeSidebarWidth,
			roomStyle,
			onSidebarResizeStart,
			onSidebarResizeMove,
			onSidebarResizeEnd,
			resetSidebarWidth,
			onSidebarResizeKeydown,
			notesCount,
			addpreview,
			onVideoAdded,
			setAddPreviewText,
			roomDisplayTitle,
			queuePendingText,
			queueTabAriaLabel,
			seekDelta,
			requestRoomSeek,
			danmakuAvailable,

			currentSource,
			nowPlaying,
			episodeLabel,
			production,
			debugMode,
			orientation: orientation.orientation,

			mediaPlaybackBlocked,
			pendingLocalSeek,
			shouldJoinPlayback,
			showStartRoundPrompt,
			startPreparedRound,
			onClickUnblockPlayback,
			secondsToTimestamp,

			// MDI Icons
			mdiPlay,
			mdiFormatListBulleted,
			mdiPlus,
			mdiTuneVariant,
			mdiChevronDoubleRight,
			mdiChevronLeft,
			mdiChevronRight,
			mdiCircle,
			mdiNoteTextOutline,
			mdiMicrophone,
			mdiMicrophoneOff,
			mdiPhoneHangup,
			mdiMagnify,
			mdiVolumeHigh,
			mdiVolumeOff,
			mdiWhiteBalanceSunny,
		};
	},
});
</script>

<!-- biome-ignore lint/suspicious/useScopedStyles: biome migration -->
<style lang="scss">
@use "../variables.scss";

$video-player-max-height: 75vh;
$video-player-max-height-theater: 90vh;
$in-video-chat-width: 400px;
$in-video-chat-width-small: 250px;

.video-container {
	position: relative;
	isolation: isolate;
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	grid-template-rows: minmax(400px, 70vh);
	width: 100%;
}

/* Zero-GPU static cover-art ambient glow behind the player frame in dark themes. */
.player-ambient-glow {
	position: absolute;
	inset: -24px -18px;
	z-index: -1;
	background-position: center;
	background-size: cover;
	filter: blur(52px) saturate(135%);
	opacity: 0.2;
	transform: scale(1.04);
	border-radius: 24px;
	pointer-events: none;
	transition: opacity 0.6s ease;
}

@media (prefers-reduced-motion: reduce) {
	.player-ambient-glow {
		display: none;
	}
}

.video-subcontainer {
	position: relative;
	display: flex;
	flex-direction: column;
	height: 100%;
	min-width: 0;
	border: 0;
	border-radius: 12px;
	background: #000;
	box-shadow:
		0 18px 48px rgb(0 0 0 / 0.44),
		0 0 0 1px color-mix(in srgb, var(--line-strong) 55%, transparent);
}

.player-container {
	position: relative;
	flex: 1 1 0;
	min-height: 0;
	width: 100%;
	height: 100%;
	border-radius: inherit;
	overflow: hidden;
}

/* Simulated brightness: sits over the picture (and the comment canvas, like a real panel
   would dim them) but under the notices, the details panel and the controls. */
.player-dimmer {
	position: absolute;
	inset: 0;
	z-index: 1;
	background: #000;
	pointer-events: none;
}

.room.layout-theater {
	max-width: none;
	padding: 0;

	.video-container {
		grid-template-rows: minmax(400px, calc(100dvh - 116px));
	}

	.video-subcontainer:not(.player-fullscreen) {
		border-radius: 0;
	}

	.room-header,
	.under-video-grid {
		padding: 12px 16px;
	}
}

.video-subcontainer.player-fullscreen {
	position: fixed;
	inset: 0;
	z-index: 3000;
	width: 100%;
	height: 100vh;
	height: 100dvh;
	max-height: none;
	padding: 0;
	border: 0;
	border-radius: 0;
	background: #000;
	overflow: hidden;
	overscroll-behavior: none;

	.player-container {
		position: relative;
		flex: 1 1 0;
		min-height: 0;
		height: auto;
	}

	.video-controls-wrapper {
		flex: 0 0 auto;
	}

	// iOS offers neither element fullscreen nor an orientation lock, so the fallback fullscreen
	// turns the whole player (controls included) a quarter turn: the picture is wide the moment
	// the button is tapped, and the class comes off once the device really is landscape.
	&.player-rotated {
		inset: auto;
		top: 0;
		left: 100vw;
		width: 100dvh;
		height: 100vw;
		transform: rotate(90deg);
		transform-origin: top left;
	}

	&.cursor-hidden,
	&.cursor-hidden * {
		cursor: none !important;
	}
}

.in-video-chat {
	z-index: 110;
	padding: 5px 10px;

	position: absolute;
	bottom: var(--player-controls-height, 90px);
	right: 0;
	width: $in-video-chat-width;
	height: 70%;
	max-height: calc(100% - var(--player-controls-height, 90px) - 8px);
	min-height: 70px;
	@media screen and (max-width: variables.$sm-max) {
		width: $in-video-chat-width-small;
	}
	pointer-events: none;
}

/* On phones, the windowed 16:9 player is ~240px tall; expanding chat inside it squashes
   the log and composer into a ~140px strip. Use a full-width opaque bottom sheet instead,
   while keeping fullscreen chat inside the native fullscreen subtree. */
@media screen and (max-width: variables.$sm-max) {
	.video-subcontainer:not(.player-fullscreen) .in-video-chat.in-video-chat--open {
		position: fixed;
		inset: auto 0 0 0;
		width: 100%;
		height: 50vh;
		height: 50dvh;
		min-height: 280px;
		max-height: 70dvh;
		padding: 0;
		z-index: 1100;
		pointer-events: auto;
	}

	.video-subcontainer.player-fullscreen .in-video-chat.in-video-chat--open {
		width: min(100%, 360px);
		height: min(65%, 360px);
		padding: 0;
	}
}

.video-side {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 10px;
	min-width: 0;
	height: 100%;
}

.sidebar-resizer {
	position: absolute;
	inset: 0 auto 0 -16px;
	z-index: 6;
	width: 14px;
	display: flex;
	align-items: center;
	justify-content: center;
	cursor: col-resize;
	touch-action: none;

	&:hover .sidebar-resizer-pill,
	&:focus-visible .sidebar-resizer-pill,
	&.is-dragging .sidebar-resizer-pill {
		opacity: 0.9;
		height: 56px;
		background: var(--primary);
	}
}

.sidebar-resizer-pill {
	width: 3px;
	height: 36px;
	border-radius: 999px;
	background: var(--line-strong);
	opacity: 0;
	transition:
		opacity 0.15s,
		height 0.15s,
		background-color 0.15s;
}

.room.is-resizing-sidebar {
	user-select: none;
	cursor: col-resize;
}

.out-video-chat {
	padding: 5px 10px;

	width: $in-video-chat-width;
	height: 300px;
	min-height: 100px;
	@media screen and (max-width: variables.$sm-max) {
		width: $in-video-chat-width-small;
	}
	pointer-events: none;
}

// Notes dock next to the video on desktop: same height as the player row, scrolled inside.
.notes-sidebar {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-height: 0;
	overflow: hidden;
	border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
	border-radius: 10px;
	background: color-mix(in srgb, var(--surface) 74%, transparent);
}

.notes-sidebar-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 6px 6px 6px 8px;
	border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
	color: var(--text-dim);
	font-size: 12px;
	letter-spacing: 0.04em;
}

.sidebar-switcher {
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 2px;
	border: 1px solid var(--line);
	border-radius: 7px;
	background: var(--surface-2);
}

.sidebar-tab-btn {
	display: inline-flex;
	align-items: center;
	gap: 5px;
	padding: 4px 10px;
	border: 0;
	border-radius: 5px;
	background: transparent;
	color: var(--muted-foreground);
	font-family: var(--font-body);
	font-size: 0.78rem;
	font-weight: 600;
	cursor: pointer;
	transition:
		background-color 0.15s ease,
		color 0.15s ease;

	&.is-active {
		background: var(--card);
		color: var(--primary);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.16);
	}

	&:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 1px;
	}
}

.sidebar-tab-badge {
	padding: 0 5px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--primary) 16%, transparent);
	color: var(--primary);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.notes-sidebar-body {
	position: relative;
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
}

.sidebar-chat-target {
	height: 100%;
}

// Collapsed on desktop: only the floating handle remains, so the player re-centers.
.notes-expand.v-btn {
	position: absolute;
	top: 12px;
	right: 12px;
	z-index: 6;
}

.video-container.with-notes {
	column-gap: 18px;
}

.video-container.with-notes .video-side {
	width: var(--side-w, 320px);
}

.video-container.with-notes .out-video-chat {
	width: 100%;
}

.player-gesture-surface {
	position: absolute;
	inset: 0;
	z-index: 2;
	touch-action: pan-y pinch-zoom;
	user-select: none;
	-webkit-user-select: none;
	-webkit-touch-callout: none;

	&.controls-hidden {
		cursor: none;
	}
}

/* Fullscreen has nothing to scroll, so vertical drags belong to the brightness/volume
   gestures. Without this the browser claims the pan and cancels the pointer mid-drag,
   which reads as "the level changes once and then stops even with the finger down". */
.player-gesture-surface.level-gestures {
	touch-action: none;
}

.player-gesture-hint {
	position: absolute;
	top: 12%;
	left: 50%;
	transform: translateX(-50%);
	z-index: var(--z-player-hud, 5);
	max-width: 90%;
	padding: 9px 16px;
	border: 1px solid rgb(255 255 255 / 14%);
	border-radius: 999px;
	background: rgb(12 10 8 / 82%);
	backdrop-filter: blur(10px);
	color: #fff;
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 0.85rem;
	text-align: center;
	pointer-events: none;
	box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
}

.gesture-level-row {
	display: flex;
	align-items: center;
	gap: 10px;
}

.gesture-level-track {
	width: 96px;
	height: 5px;
	border-radius: 999px;
	background: rgb(255 255 255 / 22%);
	overflow: hidden;
}

.gesture-level-fill {
	height: 100%;
	border-radius: inherit;
	background: var(--primary, #ffbe3d);
	transition: width 60ms linear;
}

.gesture-level-text {
	white-space: nowrap;
}

.now-playing {
	position: absolute;
	inset: 0 0 auto;
	z-index: 3;
	display: flex;
	gap: 10px;
	align-items: center;
	padding: max(12px, env(safe-area-inset-top)) 16px 24px;
	background: linear-gradient(rgba(0, 0, 0, 0.75), transparent);
	color: white;
	font-size: clamp(12px, 2.5vw, 16px);
	pointer-events: none;

	> span:first-child,
	strong {
		flex-shrink: 0;
	}
	.now-playing-title {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
}

.voice-bar {
	position: absolute;
	left: 12px;
	bottom: calc(var(--player-controls-height, 0px) + 12px);
	z-index: var(--z-player-hud, 5);
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	max-width: calc(100% - 24px);
	padding: 4px;
	border: 1px solid rgb(255 255 255 / 14%);
	border-radius: 999px;
	background: rgb(12 10 8 / 68%);
	backdrop-filter: blur(8px);
	color: #fff;
	transition:
		opacity 0.2s ease,
		bottom 0.2s ease;

	&.voice-bar-collapsed {
		flex-wrap: nowrap;
		gap: 4px;
		padding: 3px 5px 3px 3px;
	}

	&.voice-bar-ambient {
		bottom: 12px;
		opacity: 0.78;
		padding: 3px;

		&:hover,
		&:focus-within {
			opacity: 1;
		}
	}

	.voice-count,
	.voice-status,
	.voice-error {
		padding-right: 8px;
		font-size: 12px;
		white-space: nowrap;
	}

	.voice-status {
		font-weight: 500;
	}

	.voice-status-direct {
		color: var(--success, #8ad96b);
	}

	.voice-status-relay {
		color: var(--warning, #ffb13d);
	}

	.voice-status-connected,
	.voice-status-connecting {
		color: rgb(255 255 255 / 72%);
	}

	.voice-status-failed {
		color: var(--destructive, #ff5a4d);
	}

	.voice-error {
		color: rgb(var(--v-theme-error));
		max-width: 240px;
		white-space: normal;
		line-height: 1.25;
	}

	@media (max-width: 800px) {
		left: 8px;
		bottom: calc(var(--player-controls-height, 0px) + 8px);
		gap: 4px;
		padding: 3px 5px 3px 3px;

		.voice-count,
		.voice-status,
		.voice-error {
			padding-right: 4px;
			font-size: 11px;
		}
	}
}

.user-invite-container {
	flex: 0 0 clamp(356px, 26%, 404px);
	min-width: 0;

	> * {
		margin-bottom: 10px;
	}
}

.queue-tab-content {
	// HACK: the save button in room settings is not sticky if overflow is not "visible"
	overflow: visible;

	// Upstream-style tab panel swap: opacity + 48px horizontal shift, 250ms ease-out.
	.tab-slide-enter-active,
	.tab-slide-back-enter-active,
	.tab-slide-leave-active,
	.tab-slide-back-leave-active {
		transition:
			opacity 250ms ease-out,
			transform 250ms ease-out;
	}

	.tab-slide-enter-from {
		opacity: 0;
		transform: translateX(48px);
	}

	.tab-slide-leave-to {
		opacity: 0;
		transform: translateX(-48px);
	}

	.tab-slide-back-enter-from {
		opacity: 0;
		transform: translateX(-48px);
	}

	.tab-slide-back-leave-to {
		opacity: 0;
		transform: translateX(48px);
	}

	@media (prefers-reduced-motion: reduce) {
		.tab-slide-enter-active,
		.tab-slide-back-enter-active,
		.tab-slide-leave-active,
		.tab-slide-back-leave-active {
			transition: none;
		}
	}
}

.room-tab-count {
	height: 18px;
	background: var(--secondary);
	color: var(--secondary-foreground);
	font-family: var(--font-mono);
	font-size: 11px;
}

.tab-text {
	margin: 0 6px;
}

.room-status {
	text-transform: uppercase;
	letter-spacing: 0.06em;
}

.room-player-loading {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	gap: 12px;
	width: 100%;
	height: 100%;
	min-height: 180px;
	overflow: hidden;
}

.player-skeleton {
	position: absolute;
	inset: 0;
	background: linear-gradient(
		100deg,
		var(--surface) 30%,
		var(--surface-2) 50%,
		var(--surface) 70%
	);
	background-size: 200% 100%;
	animation: player-skeleton 1.6s ease-in-out infinite;
}

@keyframes player-skeleton {
	from {
		background-position: 150% 0;
	}
	to {
		background-position: -50% 0;
	}
}

@media (prefers-reduced-motion: reduce) {
	.player-skeleton {
		animation: none;
	}
}

.room-player-loading-status {
	position: relative;
	display: flex;
	align-items: center;
	gap: 10px;
}

.join-playback {
	position: absolute;
	inset: 0;
	z-index: 5;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 12px;
	padding: 16px;
	background: rgba(0, 0, 0, 0.45);
	color: white;
	text-align: center;

	.join-playback-title {
		font-size: 1.1rem;
		font-weight: 600;
	}

	.join-playback-hint {
		font-size: 0.875rem;
		opacity: 0.85;
	}
}

.room {
	--stage-h: clamp(420px, calc(100dvh - 146px), 800px);
	--side-w: clamp(320px, 21.5vw, 356px);
	width: 100%;
	max-width: 1680px;
	margin: 0 auto;
	padding: 12px 24px 24px;
}

@media (min-width: #{variables.$sm-max + 1px}) {
	.layout-default {
		max-width: min(1680px, calc(var(--stage-h) * 16 / 9 + 406px));

		.video-container {
			grid-template-rows: auto;
		}

		.with-notes {
			grid-template-columns: minmax(0, 1fr) var(--side-w);

			.video-side {
				min-height: 0;
				contain: size;
			}
		}

		.video-subcontainer:not(.player-fullscreen) {
			width: min(100%, calc(var(--stage-h) * 16 / 9));
			height: auto;
			aspect-ratio: 16 / 9;
			max-height: var(--stage-h);
			justify-self: center;
		}

		.with-notes .video-subcontainer:not(.player-fullscreen) {
			width: 100%;
			justify-self: stretch;
		}
	}
}

.room-header {
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	align-items: center;
	gap: 12px;
	margin: 0 0 12px;
	> .grow {
		display: none;
	}
}

.room-title {
	position: relative;
	min-width: 0;
	padding-left: 16px;
	font-size: clamp(20px, 1.8vw, 26px);
	line-height: 1.25;
	overflow-wrap: anywhere;
	display: -webkit-box;
	overflow: hidden;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	line-clamp: 2;

	&::before {
		content: "";
		position: absolute;
		left: 0;
		top: 0.1em;
		bottom: 0.1em;
		width: 4px;
		background: var(--primary);
		box-shadow: 0 0 12px var(--primary);
	}
}

.room-footer {
	max-width: 1552px;
	margin: 40px auto 24px;
	padding-inline: 24px;
}

.overlay-disconnected,
.overlay-disconnected .content {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
}

.overlay-disconnected .content {
	position: inherit;
}

.banners {
	margin: 12px 0;
}

/* In fullscreen the same notices render inside the player, clear of the title bar. */
.fullscreen-notices {
	position: absolute;
	top: calc(max(12px, env(safe-area-inset-top)) + 44px);
	left: 0.5rem;
	right: 0.5rem;
	z-index: 5;
	max-width: 420px;
	pointer-events: none;

	> * {
		pointer-events: auto;
	}

	.banners {
		margin: 0;
	}
}

.grow {
	flex-grow: 1;
}

.under-video-grid {
	display: flex;
	gap: 20px;
	align-items: flex-start;
	width: 100%;
}

.under-video-tabs {
	flex: 1 1 0;
	min-width: 0;
	border: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
	border-radius: var(--radius-lg);
	background: color-mix(in srgb, var(--card) 78%, transparent);

	> .v-tabs {
		border-bottom: 1px solid var(--line);
	}
}

.cmd-trigger-btn {
	border-color: var(--line-strong);
	color: var(--muted-foreground);
	font-size: 0.8rem;
}

.cmd-trigger-kbd {
	margin-left: 8px;
	padding: 1px 5px;
	border: 1px solid var(--line-strong);
	border-radius: 4px;
	background: var(--surface-2);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.68rem;
}

.room-status {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	margin-left: auto;
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 12px;
	font-weight: 500;
	white-space: nowrap;
}

.room-settings-trigger {
	border: 1px solid var(--line);
	border-radius: 999px;
	font-family: var(--font-body);
	font-weight: 500;
}

.connect-pill {
	display: inline-flex;
	align-items: center;
	gap: 6px;
	padding: 4px 10px;
	border: 1px solid var(--line);
	border-radius: 999px;
	background: var(--card);
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-variant-numeric: tabular-nums;
	font-size: 12px;
	font-weight: 500;
	white-space: nowrap;
}

.connect-pill.is-connected {
	border-color: color-mix(in srgb, var(--success) 35%, var(--line));
	color: var(--foreground);
}

@media (max-width: variables.$sm-max) {
	.room {
		display: flex;
		flex-direction: column;
		padding: 0 12px 20px;
	}
	.room > :not(.video-container):not(.room-header):not(.banners):not(.under-video-grid) {
		order: 0;
	}
	.video-container {
		order: 1;
		margin-inline: -12px;
		width: calc(100% + 24px);
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(220px, min(58vw, 52dvh)) auto;

		.video-subcontainer:not(.player-fullscreen) {
			border-radius: 0;
			box-shadow: none;
			border-bottom: 1px solid color-mix(in srgb, var(--line-strong) 80%, transparent);
		}
	}
	.room-header {
		order: 2;
		margin: 12px 0 8px;
	}
	.banners {
		order: 3;
	}
	.under-video-grid {
		order: 4;
		flex-direction: column;
		gap: 14px;

		.user-invite-container {
			display: contents;
		}
		.under-video-tabs {
			order: 1;
			margin-inline: -12px;
			width: calc(100% + 24px);
			border: 0;
			border-top: 1px solid var(--line);
			border-radius: 0;
			background: transparent;
		}
		.share-invite {
			order: 2;
		}
		.user-list {
			order: 3;
		}
		.debug-container {
			order: 4;
		}
	}
	.room.layout-theater {
		padding: 0 12px 20px;

		.video-container {
			grid-template-rows: minmax(236px, min(64vw, 58dvh)) auto;
		}

		.room-header,
		.under-video-grid {
			padding: 0;
		}
	}
	.out-video-chat,
	.under-video-grid .share-invite {
		width: 100%;
	}
	.user-invite-container {
		flex-basis: auto;
		width: 100%;
	}
}

@media (max-width: variables.$xs-max) {
	.room-header {
		gap: 8px;
		margin-bottom: 10px;
	}
	.room-title {
		flex: 1 1 100%;
		padding-left: 12px;
		font-size: 18px;
		line-height: 1.3;
	}
	.room-status {
		width: 100%;
		margin-left: 0;
		flex-wrap: nowrap;
		gap: 6px;
	}
	.room-status .room-visibility-badge {
		margin-right: auto;
	}
	.connect-pill {
		padding: 3px 9px;
		font-size: 11px;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tab-text {
		margin: 0 5px;
		font-size: 13px;
	}
	.under-video-tabs .v-tab {
		padding: 0 10px;
	}
}
</style>
