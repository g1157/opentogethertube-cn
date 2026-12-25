<template>
	<div>
		<!-- HACK: For some reason, safari really doesn't like typescript enums. As a result, we are forced to not use the enums, and use their literal values instead. -->
		<UiContainer
			fluid
			:class="{
				'room': true,
				'is-watching': !!currentSource?.id,
				'fullscreen': appStore.fullscreen,
				'layout-default': settingsStore.roomLayout === 'default',
				'layout-theater': settingsStore.roomLayout === 'theater',
				'has-sidebar': showNotesSidebar,
				'is-resizing-sidebar': isResizingSidebar,
				'is-resizing-chat': isResizingChat,
				'portrait-chat-open': portraitChatOpen,
			}"
			:style="roomStyle"
			@pointerup="blurPointerActivatedControl"
			v-if="!showDisconnectedOverlay"
		>
			<RoomHeader
				ref="roomHeader"
				v-show="!appStore.fullscreen"
				:room-display-title="roomDisplayTitle"
				:connection-status="connectionStatus"
				:connection-status-color="connectionStatusColor"
				:md-and-up="mdAndUp"
				:command-palette-shortcut="commandPaletteShortcut"
				:header-invite-copied="headerInviteCopied"
				:room-link="roomLink"
				:can-share="canShare"
				:sidebar-open="showNotesSidebar && notesPanelOpen"
				:fullscreen-overlay-defaults="fullscreenOverlayDefaults"
				@open-visibility="onVisibilityClick"
				@open-command-palette="openCommandPalette"
				@open-members="openMembersFromPresence"
				@copy-invite="copyRoomInvite"
				@share-room="shareRoom"
			/>
			<RoomConnectionNotice />
			<KeepRoomBanner ref="keepRoomBanner" :has-watched-media="hasWatchedInSession" />
			<ScreeningTicket
				v-if="!currentSource?.id && upcomingScreening"
				class="room-screening-ticket"
				:title="upcomingScreeningTitle"
				:starts-at="upcomingScreening.moment!.startsAt!"
				:now="screeningClock"
				:room-url="roomLink"
				:note-text="upcomingScreening.text"
				dismiss-on-export
			/>
			<div class="video-container" :class="{ 'with-notes': showNotesSidebar }">
				<div
					class="video-subcontainer"
					:class="{
						'player-fullscreen': appStore.fullscreen,
						'player-rotated': fullscreen.rotated,
						'portrait-chat-pinned': portraitChatOpen,
						'cursor-hidden': appStore.fullscreen && !controlsVisible,
						'with-transport': controlsVisible && controlsMode === 'in-video',
						'with-details': statsOpen && !statsBelow,
					}"
					ref="fullscreenContainer"
					:style="{
						'--player-controls-height':
							currentSource?.id || appStore.fullscreen
								? `${controlsHeight}px`
								: '0px',
					}"
					@pointermove.capture="controls.mouseMove"
				>
					<div class="player-container" data-cy="player-container">
						<PlayerStatsPanel
							v-if="statsOpen && !statsBelow"
							:video-element="statsVideoElement"
							@close="closeStats"
						/>
						<BufferGateNotice v-if="hasRoomSync" />
						<Transition name="cinema-fade">
							<RoomVoiceBar
								v-if="voiceAvailable && controlsVisible"
								:idle="!currentSource?.id"
								:voice-bar-collapsed="voiceBarCollapsed"
								:voice-speaking="voiceSpeaking"
								:voice-joined="voiceJoined"
								:voice-muted="voiceMuted"
								:voice-toggle-label="voiceToggleLabel"
								:voice-participants="voiceParticipants"
								:voice-max-participants="voiceMaxParticipants"
								:voice-full="voiceFull"
								:voice-supported="voiceSupported"
								:voice-status="voiceStatus"
								:voice-status-detail="voiceStatusDetail"
								:voice-error="voiceError"
								:voice-error-text="voiceErrorText"
								@join="joinVoice"
								@leave="leaveVoice"
								@toggle-mute="toggleVoiceMute"
								@toggle-bar="toggleVoiceBar"
							/>
						</Transition>
						<OmniPlayer
							v-if="hasRoomSync"
							:source="currentSource"
							:playback-blocked="mediaPlaybackBlocked"
							:seeking-playback="pendingLocalSeek"
							:preparing-playback="playbackPreparationState.active"
							:preparation-failed="playbackPreparationState.failed"
							:waiting-for-prepared-playback="waitingForPreparedPlayback"
							:can-keep-room="canKeepRoom"
							@apiready="onPlayerApiReady"
							@playing="onPlaybackChange(true)"
							@paused="onPlaybackChange(false)"
							@ready="onPlayerReady"
							@loading-state="onMediaLoadingState"
							:details-open="statsOpen"
							@show-stats="openStats"
							@retry="onPlayerRetry"
							@end="onMediaEnded"
							@quick-add="setAddPreviewText"
							@open-emby="openEmbyFromPalette"
							@copy-invite="copyRoomInvite"
							@unblock-playback="onClickUnblockPlayback"
							@playback-error-change="playerHasError = $event"
							@replay-last="replayLastVideo"
							@keep-room="onKeepRoomFromStage"
							@open-post-watch-notes="openPostWatchNotes"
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
								<UiSpinner indeterminate size="22" width="2" />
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
							<UiButton
								color="primary"
								size="large"
								:prepend-icon="mdiPlay"
								data-cy="start-round-btn"
								@click.stop="startPreparedRound"
							>
								{{ $t("player.start-round.action") }}
							</UiButton>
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
							<UiButton
								color="primary"
								size="large"
								:prepend-icon="mdiPlay"
								data-cy="join-playback-btn"
								@click.stop="onClickUnblockPlayback"
							>
								{{ $t("player.join-playback.action") }}
							</UiButton>
							<span class="join-playback-hint">{{
								$t("player.join-playback.hint")
							}}</span>
						</div>
						<div
							v-if="currentSource?.id && appStore.playerStatus !== 'error'"
							class="player-gesture-surface"
							:class="{
								'controls-hidden': !controlsVisible,
								'level-gestures': appStore.fullscreen,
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
						<div v-if="appStore.fullscreen" class="fullscreen-notices">
							<RoomConnectionNotice />
							<div class="banners">
								<RestoreQueue />
								<VoteSkip />
							</div>
						</div>
						<div
							class="player-gesture-hint"
							v-if="gestureHint"
							role="status"
							aria-live="polite"
						>
							{{ gestureHint }}
						</div>
						<Transition name="cinema-fade">
							<div
								class="now-playing"
								v-if="currentSource?.id && controlsVisible && !statsOpen"
								data-cy="now-playing"
							>
								<span>{{ $t("player.now-playing") }}</span>
								<strong v-if="episodeLabel">{{ episodeLabel }}</strong>
								<span class="now-playing-title">{{ nowPlaying.title }}</span>
								<UiButton
									v-if="canEditCurrentSource"
									class="now-playing-edit"
									icon
									size="x-small"
									variant="text"
									:aria-label="$t('video-queue-item.edit.tooltip')"
									:title="$t('video-queue-item.edit.tooltip')"
									data-cy="edit-current-source"
									@click.stop="showCurrentEditDialog = true"
								>
									<UiIcon :icon="mdiPencil" size="18" />
								</UiButton>
							</div>
						</Transition>
						<QuietReactionOverlay
							v-if="settingsStore.quietReactionsEnabled"
							ref="reactionOverlay"
						/>
						<UpNextPill
							v-if="currentSource?.id && roomStore.queue.length > 0"
							:current-source="currentSource"
							:next-item="roomStore.queue[0] ?? null"
							:current-time="truePosition"
							:duration="effectiveDuration"
							:is-playing="roomStore.isPlaying"
							:can-skip="granted('playback.skip')"
							@play-next="skipVideo"
						/>
						<div
							class="in-video-chat"
							:class="{ 'in-video-chat--open': chatOpen }"
							:style="chatSizeStyle"
							ref="inVideoChatTarget"
							v-show="chatInside"
						></div>
					</div>
					<UiDefaultsProvider :defaults="fullscreenOverlayDefaults">
						<VideoControls
							v-if="currentSource?.id || appStore.fullscreen"
							:slider-position="sliderPosition"
							:true-position="truePosition"
							:controls-visible="controlsVisible"
							:mode="controlsMode"
							@show-shortcuts="shortcutHelp = true"
							@show-invite="openInvite"
							@show-stats="openStats"
							@resize="controlsHeight = $event"
						/>
						<UiDialog
							v-model="showInvite"
							max-width="440"
							content-class="room-invite-dialog"
							:scrim="!appStore.fullscreen"
							:aria-label="$t('share-invite.title')"
							@after-enter="inviteCard?.selectLink()"
						>
							<ShareInvite ref="inviteCard" autofocus>
								<UiCardActions>
									<UiSpacer />
									<UiButton data-cy="invite-close" @click="showInvite = false">{{
										$t("common.close")
									}}</UiButton>
								</UiCardActions>
							</ShareInvite>
						</UiDialog>
						<PlayerShortcutsDialog v-model="shortcutHelp" />
						<VideoQueueItemEditDialog
							v-if="showCurrentEditDialog && currentSource?.id"
							v-model="showCurrentEditDialog"
							:item="currentSource"
							:is-preview="false"
							:can-edit-item="canEditCurrentSource"
							:is-current="true"
						/>
					</UiDefaultsProvider>
				</div>
				<PlayerStatsPanel
					v-if="statsOpen && statsBelow"
					docked
					:video-element="statsVideoElement"
					@close="closeStats"
				/>
				<div class="video-side" ref="videoSideEl">
					<RoomSidebar
						v-if="showNotesSidebar"
						ref="roomSidebar"
						:sidebar-tab="sidebarTab"
						@update:sidebar-tab="sidebarTab = $event"
						:show-notes-tab="showNotesTab"
						:notes-count="notesCount"
						:users="roomUsersList"
						:is-resizing="isResizingSidebar"
						:active-width="activeSidebarWidth"
						:min-width="MIN_SIDEBAR_WIDTH"
						:max-width="MAX_SIDEBAR_WIDTH"
						@collapse="setNotesPanelOpen(false)"
						@resize-start="onSidebarResizeStart"
						@resize-move="onSidebarResizeMove"
						@resize-end="onSidebarResizeEnd"
						@reset-width="resetSidebarWidth"
						@resize-keydown="onSidebarResizeKeydown"
					/>
					<div
						class="out-video-chat"
						:class="{
							'portrait-chat-dock': portraitChatBelow,
							'portrait-chat-open': portraitChatOpen,
						}"
						:style="chatSizeStyle"
						ref="outVideoChatTarget"
						v-show="!chatInside && !chatDockedInSidebar"
					></div>
				</div>
				<UiButton
					v-if="showNotesExpandButton"
					class="notes-expand"
					icon
					size="small"
					variant="flat"
					:aria-label="$t('room.sidebar.expand')"
					data-cy="notes-expand"
					@click="setNotesPanelOpen(true)"
				>
					<UiIcon :icon="mdiCommentOutline" />
					<UiTooltip activator="parent" location="left">
						{{ $t("room.sidebar.expand") }}
					</UiTooltip>
				</UiButton>
				<Teleport v-if="chatTarget" :to="chatTarget">
					<Chat
						ref="chat"
						:draft="chatDraft"
						:docked="chatDockedInSidebar"
						:below-video="portraitChatBelow"
						:keyboard-open="portraitKeyboardOpen"
						:reactions-enabled="isConnected && !isEdgePreview"
						@update:draft="chatDraft = $event"
						:controls-visible="controlsVisible"
						@activation-change="chatOpen = $event"
						@link-click="setAddPreviewText"
						@send-reaction="sendQuietReaction"
						@chat-resize-start="onChatResizeStart"
						@chat-resize-move="onChatResizeMove"
						@chat-resize-end="onChatResizeEnd"
						@chat-resize-keydown="onChatResizeKeydown"
						@reset-chat-size="resetChatSize"
					/>
				</Teleport>
			</div>
			<div class="banners" v-show="!appStore.fullscreen">
				<RestoreQueue />
				<VoteSkip />
				<SharedPlayback
					v-if="showNotesTab && roomStore.bookmarkSource !== undefined"
					:position="truePosition"
				/>
			</div>
			<div
				class="under-video-grid"
				:class="{ 'single-column': showNotesSidebar && !debugMode }"
				v-show="!appStore.fullscreen"
			>
				<div class="under-video-tabs">
					<UiTabs
						v-model="queueTab"
						class="room-tabs"
						height="46"
						color="primary"
						:aria-label="$t('room.tabs.label')"
					>
						<UiTab
							id="room-tab-queue"
							aria-controls="room-panel-queue"
							:aria-label="queueTabAriaLabel"
						>
							<UiIcon :icon="mdiFormatListBulleted" />
							<span class="tab-text">{{ $t("room.tabs.queue") }}</span>
							<span v-if="queueCount" class="room-tab-count" aria-hidden="true">{{
								queueCount > 99 ? "99+" : $n(queueCount)
							}}</span>
						</UiTab>
						<UiTab
							id="room-tab-add"
							aria-controls="room-panel-add"
							:aria-label="$t('common.add')"
						>
							<UiIcon :icon="mdiPlus" />
							<span class="tab-text">{{ $t("common.add") }}</span>
						</UiTab>
						<UiTab
							id="room-tab-settings"
							aria-controls="room-panel-settings"
							:aria-label="$t('room.tabs.settings')"
						>
							<UiIcon :icon="mdiTuneVariant" />
							<span class="tab-text">{{ $t("room.tabs.settings") }}</span>
						</UiTab>
						<UiTab
							v-if="showNotesTabButton"
							id="room-tab-notes"
							aria-controls="room-panel-notes"
							data-cy="notes-tab"
							:aria-label="`${$t('room.tabs.notes')} ${notesCount}`"
						>
							<UiIcon :icon="mdiNoteTextOutline" />
							<span class="tab-text">{{ $t("room.tabs.notes") }}</span>
							<span v-if="notesCount" class="room-tab-count" aria-hidden="true">{{
								notesCount
							}}</span>
						</UiTab>
					</UiTabs>
					<UiWindow v-model="queueTab" class="queue-tab-content">
						<UiWindowItem
							id="room-panel-queue"
							role="tabpanel"
							aria-labelledby="room-tab-queue"
							:transition="false"
							:reverse-transition="false"
						>
							<VideoQueue @switchtab="queueTab = 1" />
						</UiWindowItem>
						<UiWindowItem
							id="room-panel-add"
							role="tabpanel"
							aria-labelledby="room-tab-add"
							:transition="false"
							:reverse-transition="false"
						>
							<AddPreview ref="addpreview" @video-added="onVideoAdded" />
						</UiWindowItem>
						<UiWindowItem
							id="room-panel-settings"
							role="tabpanel"
							aria-labelledby="room-tab-settings"
							:transition="false"
							:reverse-transition="false"
						>
							<RoomSettingsForm
								v-if="settingsTabLoaded"
								:key="roomStore.name"
								ref="roomSettingsForm"
							/>
						</UiWindowItem>
						<UiWindowItem
							v-if="showNotesTabButton"
							id="room-panel-notes"
							role="tabpanel"
							aria-labelledby="room-tab-notes"
							:transition="false"
							:reverse-transition="false"
						>
							<RoomNotes />
						</UiWindowItem>
					</UiWindow>
				</div>
				<div v-if="!showNotesSidebar || debugMode" class="user-invite-container">
					<RoomDebugCard
						v-if="debugMode"
						:production="production"
						:is-mobile="isMobile"
						:orientation="orientation.orientation.value"
						:video-controls-hide-timeout="videoControlsHideTimeout"
						:controls-visible="controlsVisible"
						:is-connected="isConnected"
						:kick-me="kickMe"
					/>
					<ShareInvite v-if="!showNotesSidebar && roomLink" />
					<UserList
						v-if="!showNotesSidebar"
						:users="roomUsersList"
						@transfer-ownership="onTransferOwnership"
					/>
				</div>
			</div>
		</UiContainer>
		<OwnershipTransferDialog ref="ownershipTransferDialog" />
		<AppFooter class="room-footer" v-show="!appStore.fullscreen && !showDisconnectedOverlay" />
		<UiOverlay
			class="overlay-disconnected"
			:model-value="showDisconnectedOverlay"
			content-class="content"
		>
			<RoomDisconnected
				v-if="showDisconnectedOverlay"
				@enter-password="passwordPromptVisible = true"
			/>
		</UiOverlay>
		<RoomPasswordDialog
			v-if="passwordPromptVisible"
			v-model="passwordPromptVisible"
			:room-name="roomNameForPassword"
			@verified="onPasswordVerified"
		/>
		<RoomCommandPalette
			v-if="commandPaletteLoaded"
			v-bind="fullscreenOverlayDefaults.VDialog"
			v-model="commandPaletteOpen"
			:danmaku-available="danmakuAvailable"
			:captions-supported="captionsSupportedForPalette"
			:captions-enabled="captions.isCaptionsEnabled.value"
			:pip-supported="pipBrowserSupported"
			:voice-available="voiceAvailable"
			:voice-joined="voiceJoined"
			:voice-muted="voiceMuted"
			:can-toggle-sidebar="canToggleSidebar"
			:sidebar-open="notesPanelOpen"
			:has-custom-sidebar-width="settingsStore.sidebarWidth !== null"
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
			@toggle-stats="openStats"
			@toggle-chat="toggleChatCommand"
			@focus-chat="focusChatCommand"
			@toggle-voice="toggleVoiceCommand"
			@toggle-voice-mute="toggleVoiceMuteCommand"
			@open-shortcuts="shortcutHelp = true"
			@open-preferences="openPreferences"
			@open-room-settings="openRoomSettingsTab"
			@open-emby="openEmbyFromPalette"
			@copy-invite="copyRoomInvite"
			@switch-tab="queueTab = $event"
			@toggle-sidebar="toggleSidebarCommand"
			@switch-sidebar-tab="switchSidebarTabCommand"
			@reset-sidebar-width="resetSidebarWidth"
			@play-queue-item="playQueueItem"
			@navigate="navigateCommand"
		/>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiCommentOutline,
	mdiPlay,
	mdiFormatListBulleted,
	mdiPlus,
	mdiTuneVariant,
	mdiNoteTextOutline,
	mdiPencil,
} from "@mdi/js";

import {
	defineAsyncComponent,
	ref,
	computed,
	watch,
	onMounted,
	onUnmounted,
	onBeforeUnmount,
	nextTick,
	provide,
	useTemplateRef,
} from "vue";
import type AddPreviewComponent from "@/components/AddPreview.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import Chat from "@/components/Chat.vue";
import UserList from "@/components/UserList.vue";
import VideoQueue from "@/components/VideoQueue.vue";
import { useDisplay } from "@/composables/use-display";

import ShareInvite from "@/components/ShareInvite.vue";
import OwnershipTransferDialog from "@/components/OwnershipTransferDialog.vue";
import RoomHeader from "@/components/RoomHeader.vue";
import RoomVoiceBar from "@/components/RoomVoiceBar.vue";
import RoomSidebar from "@/components/RoomSidebar.vue";
import type RoomSettingsFormComponent from "@/components/RoomSettingsForm.vue";

// Rare/modal overlays and secondary tabs: keep them out of the initial room chunk.
const AddPreview = defineAsyncComponent(() => import("@/components/AddPreview.vue"));
const RoomNotes = defineAsyncComponent(() => import("@/components/RoomNotes.vue"));
const SharedPlayback = defineAsyncComponent(() => import("@/components/SharedPlayback.vue"));
const RoomSettingsForm = defineAsyncComponent(() => import("@/components/RoomSettingsForm.vue"));
const RoomCommandPalette = defineAsyncComponent(
	() => import("@/components/RoomCommandPalette.vue"),
);
const RoomDisconnected = defineAsyncComponent(() => import("../components/RoomDisconnected.vue"));
const RoomPasswordDialog = defineAsyncComponent(
	() => import("@/components/RoomPasswordDialog.vue"),
);
const PlayerShortcutsDialog = defineAsyncComponent(
	() => import("@/components/PlayerShortcutsDialog.vue"),
);
const PlayerStatsPanel = defineAsyncComponent(() => import("@/components/PlayerStatsPanel.vue"));
const VideoQueueItemEditDialog = defineAsyncComponent(
	() => import("@/components/VideoQueueItemEditDialog.vue"),
);
const RoomDebugCard = defineAsyncComponent(() => import("@/components/RoomDebugCard.vue"));
const ScreeningTicket = defineAsyncComponent(() => import("@/components/ScreeningTicket.vue"));
const UpNextPill = defineAsyncComponent(() => import("@/components/controls/UpNextPill.vue"));
const QuietReactionOverlay = defineAsyncComponent(
	() => import("@/components/players/QuietReactionOverlay.vue"),
);
import RoomConnectionNotice from "@/components/RoomConnectionNotice.vue";
import BufferGateNotice from "@/components/BufferGateNotice.vue";
import type QuietReactionOverlayComponent from "@/components/players/QuietReactionOverlay.vue";
import type {
	QuietReactionKind,
	ServerMessage,
	ServerMessageReaction,
} from "ott-common/models/messages";
import { isEdgePreview } from "@/edge-preview";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import {
	useAppStore,
	useMiscStore,
	useNotesStore,
	useRoomStore,
	useSettingsStore,
	useToastStore,
	useUsersStore,
	waitForToken,
} from "@/store";
import { useI18n } from "vue-i18n";
import { useRouter, useRoute } from "vue-router";
import { useMediaQuery, useScreenOrientation } from "@vueuse/core";
import VideoControls from "@/components/controls/VideoControls.vue";
import RestoreQueue from "@/components/RestoreQueue.vue";
import KeepRoomBanner from "@/components/KeepRoomBanner.vue";
import { rememberRoom } from "@/util/recent-rooms";
import { promoteRoom } from "@/util/roomcreator";
import { NoteComposerKey, useNoteComposer } from "@/components/composables/note-submission";
import { useScreeningClock } from "@/components/composables/screening-clock";
import { latestBookmark, nextScreening } from "@/util/room-moments";
import VoteSkip from "@/components/VoteSkip.vue";
import {
	useCaptions,
	useDanmaku,
	useMediaPlayer,
	usePlaybackRate,
	useVolume,
} from "@/components/composables";
import { useGrants } from "@/components/composables/grants";
import { useRoomFullscreen } from "@/components/composables/room-fullscreen";
import { usePortraitChatViewport } from "@/components/composables/portrait-chat-viewport";
import { useRoomCommands } from "@/components/composables/room-commands";
import { useRoomGestures } from "@/components/composables/room-gestures";
import { useRoomInvite } from "@/components/composables/room-invite";
import { useRoomNotices } from "@/components/composables/room-notices";
import { useRoomPlaybackController } from "@/components/composables/room-playback-controller";
import { useFloatingChatResize } from "@/components/composables/floating-chat-resize";
import { useRoomSidebar } from "@/components/composables/room-sidebar";
import {
	usePlaybackStatusReporter,
	useRoomServerBridge,
} from "@/components/composables/room-server-bridge";
import { useRoomShortcuts } from "@/components/composables/room-shortcuts";
import { useRoomVoiceDisplay } from "@/components/composables/room-voice-display";
import { PlayerStatus, OttWebsocketError, Role, type RoomUserInfo } from "ott-common/models/types";
import type { QueueItem, VideoAdd } from "ott-common/models/video";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import { PlayerControlsActivityKey, usePlayerControls } from "@/util/player-controls";
import { usePlayerBrightness } from "@/util/player-brightness";
import AppFooter from "@/components/AppFooter.vue";
import { mediaLabel, nowPlayingDetails } from "ott-common/media-label";
import { subscribeServerClock } from "@/util/connection-latency";
import { waitWithin } from "@/util/wait-within";
import { attachServerClock } from "@/stores/room";

defineOptions({ name: "room" });

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const toastStore = useToastStore();
const notesStore = useNotesStore();
const appStore = useAppStore();
const miscStore = useMiscStore();
const usersStore = useUsersStore();
const connection = useConnection();
const roomapi = useRoomApi(connection);
const kickMe = (code?: number) => roomapi.kickMe(code);
provide(NoteComposerKey, useNoteComposer());
const { t, n } = useI18n();
const router = useRouter();
const route = useRoute();
const goTo = (target: HTMLElement | null | undefined) => {
	target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
};
const roomDisplayTitle = computed(() =>
	roomStore.title !== ""
		? roomStore.title
		: roomStore.isTemporary
			? t("room.title-temp")
			: roomStore.name,
);
const queueCount = computed(() => roomStore.queue.length);
const queueTabAriaLabel = computed(
	() => t("room.tabs.queue") + " " + t("room.tabs.queue-pending", { count: n(queueCount.value) }),
);
// The shared store survives navigation. Never start its previous video before
// this visit receives the room's current source and playback state.
const hasRoomSync = ref(false);
const currentSource = computed(() => (hasRoomSync.value ? roomStore.currentSource : null));
const keepRoomBanner = ref<InstanceType<typeof KeepRoomBanner> | null>(null);
const keepRoomBusy = ref(false);
const hasWatchedInSession = ref(false);
watch(
	() => roomStore.name,
	() => {
		hasWatchedInSession.value = false;
	},
);
watch(
	() => currentSource.value?.id,
	id => {
		if (id) {
			hasWatchedInSession.value = true;
		}
	},
	{ immediate: true },
);
const canKeepRoom = computed(
	() =>
		!isEdgePreview &&
		roomStore.isTemporary &&
		(!roomStore.hasOwner || usersStore.self?.role === Role.Owner),
);
const { mdAndUp } = useDisplay();
const videoSideEl = useTemplateRef<HTMLDivElement>("videoSideEl");
const {
	chatSizeStyle,
	isResizingChat,
	onChatResizeStart,
	onChatResizeMove,
	onChatResizeEnd,
	onChatResizeKeydown,
	resetChatSize,
} = useFloatingChatResize();
const {
	showNotesTab,
	notesPanelOpen,
	showNotesSidebar,
	showNotesExpandButton,
	showNotesTabButton,
	canToggleSidebar,
	setNotesPanelOpen,
	sidebarTab,
	roomUsersList,
	notesCount,
	chatDockedInSidebar,
	isResizingSidebar,
	activeSidebarWidth,
	MIN_SIDEBAR_WIDTH,
	MAX_SIDEBAR_WIDTH,
	onSidebarResizeStart,
	onSidebarResizeMove,
	onSidebarResizeEnd,
	resetSidebarWidth,
	onSidebarResizeKeydown,
	toggleSidebar,
	switchSidebarTab,
} = useRoomSidebar({
	hasRoomSync,
	mdAndUp,
	videoSideEl,
});
const roomSidebar = ref<InstanceType<typeof RoomSidebar> | null>(null);
const roomHeader = ref<InstanceType<typeof RoomHeader> | null>(null);
const nowPlaying = computed(() => {
	const details = nowPlayingDetails(currentSource.value);
	if (!details.episode) {
		return details;
	}
	return { ...details, title: mediaLabel(currentSource.value)?.title ?? "" };
});
const episodeLabel = computed(() =>
	nowPlaying.value.episode
		? t(nowPlaying.value.season ? "player.season-episode" : "player.episode", nowPlaying.value)
		: "",
);
const player = useMediaPlayer();
const volume = useVolume();
const playbackRate = usePlaybackRate();
const {
	voiceAvailable,
	voiceSupported,
	voiceJoined,
	voiceMuted,
	voiceToggleLabel,
	voiceSpeaking,
	voiceParticipants,
	voiceMaxParticipants,
	voiceFull,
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
const granted = useGrants();
const canEditCurrentSource = computed(
	() => !isEdgePreview && !!roomStore.currentSource?.id && granted("manage-queue.edit"),
);
const { available: danmakuAvailable } = useDanmaku();
const chat = ref<InstanceType<typeof Chat> | null>(null);
const chatOpen = ref(false);
const chatDraft = ref("");
const shortcutHelp = ref(false);
const inviteCard = ref<InstanceType<typeof ShareInvite> | null>(null);
const ownershipTransferDialog = ref<InstanceType<typeof OwnershipTransferDialog> | null>(null);
const {
	showInvite,
	roomLink,
	canShare,
	headerInviteCopied,
	openInvite,
	shareRoom,
	copyRoomInvite,
} = useRoomInvite({
	hasRoomSync,
	t,
	inviteCard,
});
const commandPaletteOpenRef = ref(false);
const showCurrentEditDialog = ref(false);
const statsOpen = ref(false);
const narrowPortrait = useMediaQuery("(max-width: 519px) and (orientation: portrait)");
const statsBelow = computed(() => narrowPortrait.value && !appStore.fullscreen);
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
	if (roomStore.name.length === 0) {
		return;
	}
	if (route.params.roomId !== roomStore.name) {
		console.debug(`room name does not match URL, rewriting to "${roomStore.name}"`);
		router.replace({
			name: "room",
			params: { roomId: roomStore.name },
		});
	}
}

const orientation = useScreenOrientation();
const shortLandscape = useMediaQuery("(orientation: landscape) and (max-height: 540px)");
const isPhysicalLandscape = computed(() => {
	const type = orientation.orientation.value;
	if (type) {
		return type.startsWith("landscape");
	}
	return shortLandscape.value;
});
const portraitChatBelow = computed(
	() =>
		!mdAndUp.value &&
		!appStore.fullscreen &&
		!(shortLandscape.value && isPhysicalLandscape.value),
);
const portraitChatOpen = computed(() => portraitChatBelow.value && chatOpen.value);
const collapsibleChatOpen = computed(() => chatOpen.value && !chatDockedInSidebar.value);
const floatingChatOpen = computed(() => collapsibleChatOpen.value && !portraitChatOpen.value);
const portraitViewport = usePortraitChatViewport(
	portraitChatOpen,
	computed(() => appStore.fullscreen),
	() => chat.value?.enforceStickToBottom?.(),
);
watch(
	portraitChatOpen,
	open => {
		miscStore.setPortraitChatOpen(open);
	},
	{ immediate: true },
);
onBeforeUnmount(() => {
	miscStore.setPortraitChatOpen(false);
});
const portraitKeyboardOpen = portraitViewport.keyboardOpen;
const roomStyle = computed(() => {
	const vars: Record<string, string> = {};
	if (activeSidebarWidth.value !== null) {
		vars["--side-w"] = `${activeSidebarWidth.value}px`;
	}
	if (portraitViewport.style.value) {
		Object.assign(vars, portraitViewport.style.value);
	}
	return Object.keys(vars).length > 0 ? vars : undefined;
});

// Placeholder ref wired to playback.mediaPlaybackBlocked below so controls can query it.
const playbackBlockedRef = ref(false);
const controls = usePlayerControls(
	() =>
		!roomStore.isPlaying ||
		!currentSource.value?.id ||
		playbackBlockedRef.value ||
		appStore.playerStatus === PlayerStatus.error ||
		floatingChatOpen.value ||
		statsOpen.value ||
		showInvite.value ||
		commandPaletteOpenRef.value ||
		shortcutHelp.value,
	() => settingsStore.controlsHideSeconds,
);
const controlsVisible = controls.visible;
const videoControlsHideTimeout = controls.timeout;
provide(PlayerControlsActivityKey, controls);
const { fullscreen, fullscreenContainer, fullscreenOverlayDefaults, syncFullscreenNoticeHost } =
	useRoomFullscreen();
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
	() => appStore.fullscreen || (controlsMode.value === "in-video" && !portraitChatBelow.value),
);
const inVideoChatTarget = useTemplateRef<HTMLDivElement>("inVideoChatTarget");
const outVideoChatTarget = useTemplateRef<HTMLDivElement>("outVideoChatTarget");
const sidebarChatTarget = computed(() => roomSidebar.value?.chatTarget ?? null);
const chatTarget = computed(() => {
	if (chatDockedInSidebar.value && sidebarChatTarget.value) {
		return sidebarChatTarget.value;
	}
	return chatInside.value ? inVideoChatTarget.value : outVideoChatTarget.value;
});

const playerHasError = ref(false);
const playback = useRoomPlaybackController({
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
	playbackErrorActive: playerHasError,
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

const screeningClock = useScreeningClock();
const upcomingScreening = computed(() => nextScreening(notesStore.notes, screeningClock.value));
const upcomingScreeningTitle = computed(() => roomDisplayTitle.value || roomStore.name || "");
const effectiveDuration = computed(() => seekBounds()?.end ?? 0);

const reactionOverlay = ref<InstanceType<typeof QuietReactionOverlayComponent> | null>(null);
const REACTION_COOLDOWN_MS = 800;
let lastSentReactionAt = 0;

function onReactionMsg(message: ServerMessage) {
	if (message.action !== "reaction" || !settingsStore.quietReactionsEnabled) {
		return;
	}
	const reactionMsg = message as ServerMessageReaction;
	reactionOverlay.value?.push(reactionMsg.reaction, reactionMsg.from.name);
}

function onTransferOwnership(user: RoomUserInfo) {
	ownershipTransferDialog.value?.offer(user);
}

function sendQuietReaction(reaction: QuietReactionKind) {
	if (!connection.connected.value || isEdgePreview || !settingsStore.quietReactionsEnabled) {
		return;
	}
	const mutedUntil = usersStore.self?.mutedUntil;
	if (mutedUntil !== undefined && mutedUntil !== null && mutedUntil > Date.now()) {
		return;
	}
	const now = Date.now();
	if (now - lastSentReactionAt < REACTION_COOLDOWN_MS) {
		return;
	}
	lastSentReactionAt = now;
	connection.send({ action: "reaction", reaction });
}

connection.addMessageHandler("reaction", onReactionMsg);
onUnmounted(() => {
	connection.removeMessageHandler("reaction", onReactionMsg);
});
// Only the visible summary matters. A plain note broadcast must not bump this
// visit, rewrite localStorage or undo a dismissal in a different tab.
watch(
	[
		() => roomStore.name,
		() => roomStore.title,
		() => roomStore.isTemporary,
		() => roomStore.visibility,
		() => roomStore.hasPassword,
		() => latestBookmark(notesStore.notes, roomStore.bookmarkSource)?.position,
		() => nextScreening(notesStore.notes, screeningClock.value)?.moment?.startsAt,
		hasRoomSync,
	] as const,
	([name, title, isTemporary, visibility, hasPassword, position, startsAt, joined]) => {
		if (!name || !joined) {
			return;
		}
		rememberRoom({
			name,
			title,
			isTemporary,
			visibility,
			hasPassword,
			position,
			startsAt,
		});
	},
	{ immediate: true },
);

const joinController = new AbortController();
let disposed = false;
let syncActive = false;
useRoomServerBridge({
	connection,
	roomapi,
	onSync: onSyncMsg,
	isSyncActive: () => syncActive && !disposed,
});
usePlaybackStatusReporter({
	connection,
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
const connectionStatusColor = computed(() => (connection.connected.value ? "success" : "warning"));
const passwordPromptVisible = ref(false);
const roomNameForPassword = computed(() => {
	const routeRoomId = (route.params.roomId as string) || "";
	if (
		roomStore.name &&
		routeRoomId &&
		roomStore.name.toLowerCase() === routeRoomId.toLowerCase()
	) {
		return roomStore.name;
	}
	return routeRoomId || roomStore.name || "";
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
			await waitForToken(15000, joinController.signal);
			break;
		} catch {
			if (disposed) {
				return;
			}
			toastStore.addToast({
				style: ToastStyle.Error,
				content: t("room.con-status.token-retry"),
				duration: 6000,
			});
			await waitWithin(5000, joinController.signal);
		}
	}
	if (disposed) {
		return;
	}

	syncActive = true;
	stopServerClockSubscription = subscribeServerClock(() => reconcilePreparedStart());
	stopRoomAnchorSubscription = attachServerClock(roomStore);
	if (!connection.active.value) {
		connection.connect(route.params.roomId as string);
	}

	roomCreatedUnsub = miscStore.$onAction(({ name, after }) => {
		if (name === "roomCreated") {
			after(() => onRoomCreated());
		}
	});
});

onUnmounted(() => {
	disposed = true;
	joinController.abort();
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

// misc UI stuff
const isMobile = useMediaQuery(PHONE_MAX_QUERY);
const queueTab = ref(0);
watch(showNotesTabButton, visible => {
	if (!visible && queueTab.value === 3) {
		queueTab.value = 0;
		if (showNotesSidebar.value && showNotesTab.value) {
			sidebarTab.value = "notes";
		}
	}
});
const settingsTabLoaded = ref(false);
const pendingOpenVisibility = ref(false);
let fullscreenHintShown = false;
const roomSettingsForm = ref<InstanceType<typeof RoomSettingsFormComponent> | null>(null);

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
						level: "content",
						content: t("room.fullscreen-hint"),
						duration: 3000,
					});
				}
			} else {
				await fullscreen.exit();
			}
		}
	});
});

watch(queueTab, async newTab => {
	if (newTab === 2) {
		settingsTabLoaded.value = true;
		if (roomSettingsForm.value) {
			await roomSettingsForm.value.loadRoomSettings();
		}
	}
});
watch(roomSettingsForm, async form => {
	if (!form || queueTab.value !== 2) {
		return;
	}
	await form.loadRoomSettings();
	if (pendingOpenVisibility.value) {
		pendingOpenVisibility.value = false;
		await nextTick();
		form.openVisibilityMenu();
		goTo(form.$el);
	}
});

function onVideoTap() {
	if (statsOpen.value) {
		closeStats();
		return;
	}
	if (floatingChatOpen.value) {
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
	getVolume: () => settingsStore.volume,
	setVolume: volume => settingsStore.update({ volume }),
});
const { showInteractionNotice } = notices;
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
	requestRoomSeek,
	toggleFullscreen: () => {
		void fullscreen.toggle();
	},
	onTap: onVideoTap,
	onDoubleTap: onVideoDoubleTap,
	isPlaying: () => roomStore.isPlaying && !mediaPlaybackBlocked.value,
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

watch(
	() => fullscreen.rotated,
	() => gestures.cancel(),
);

const addpreview = ref<InstanceType<typeof AddPreviewComponent> | null>(null);
// A first quick-add can arrive before the secondary tab has downloaded.
const pendingAdd = ref<{ text: string } | { emby: true } | null>(null);
watch([addpreview, pendingAdd, queueTab], ([preview, intent, tab]) => {
	if (tab !== 1) {
		pendingAdd.value = null;
	} else if (preview && intent) {
		pendingAdd.value = null;
		if ("text" in intent) {
			preview.setAddPreviewText(intent.text);
		} else {
			preview.openEmby();
		}
	}
});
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
function setAddPreviewText(text: string) {
	queueTab.value = 1;
	pendingAdd.value = { text };
}

function replayLastVideo(item: QueueItem) {
	if (!granted("manage-queue.play-now")) {
		return;
	}
	const alreadyInQueue = roomStore.queue.some(
		queued => queued.service === item.service && queued.id === item.id,
	);
	if (alreadyInQueue ? !granted("manage-queue.order") : !granted("manage-queue.add")) {
		return;
	}
	const payload: VideoAdd = {
		service: item.service,
		id: item.id,
		...(item.subtitleUrl ? { subtitleUrl: item.subtitleUrl } : {}),
	};
	if (
		(item.service === "direct" || item.service === "hls" || item.service === "dash") &&
		item.title?.trim() &&
		item.mime
	) {
		payload.metadata = {
			title: item.title,
			mime: item.mime,
			...(item.description ? { description: item.description } : {}),
			...(item.length !== undefined ? { length: item.length } : {}),
			...(item.thumbnail ? { thumbnail: item.thumbnail } : {}),
			...(item.width !== undefined ? { width: item.width } : {}),
			...(item.height !== undefined ? { height: item.height } : {}),
			...(item.isLive !== undefined ? { isLive: item.isLive } : {}),
			...(item.cors !== undefined ? { cors: item.cors } : {}),
			...(item.mediaAccess !== undefined ? { mediaAccess: item.mediaAccess } : {}),
		};
	}
	roomapi.playNow(payload);
}

async function onKeepRoomFromStage() {
	if (keepRoomBanner.value) {
		await keepRoomBanner.value.keep();
		return;
	}
	if (keepRoomBusy.value || !canKeepRoom.value) {
		return;
	}
	if (!appStore.user) {
		miscStore.setLoginForm(true);
		return;
	}
	keepRoomBusy.value = true;
	try {
		await promoteRoom(roomStore.name);
		rememberRoom({
			name: roomStore.name,
			title: roomStore.title,
			isTemporary: false,
		});
		toastStore.addToast({
			style: ToastStyle.Success,
			content: t("keep-room.done"),
			duration: 7000,
		});
	} catch (err) {
		console.error(err);
		toastStore.addToast({
			style: ToastStyle.Error,
			content: t("keep-room.failed"),
			duration: 8000,
		});
	} finally {
		keepRoomBusy.value = false;
	}
}

function openPostWatchNotes() {
	if (canToggleSidebar.value && showNotesTab.value) {
		setNotesPanelOpen(true);
		sidebarTab.value = "notes";
	} else if (showNotesTabButton.value) {
		queueTab.value = 3;
	}
}

// small helper aliases
const production = computed(() => appStore.production);

// debug mode
const debugMode = ref(!production.value);
provide("debugMode", debugMode);

async function onVisibilityClick() {
	settingsTabLoaded.value = true;
	queueTab.value = 2;
	await nextTick();
	if (roomSettingsForm.value) {
		await roomSettingsForm.value.loadRoomSettings();
		await nextTick();
		roomSettingsForm.value.openVisibilityMenu();
		goTo(roomSettingsForm.value.$el);
	} else {
		pendingOpenVisibility.value = true;
	}
}

// ---- Command palette ----
function blurPointerActivatedControl(e: PointerEvent) {
	// A pointer click leaves the button focused, so the next Space press re-activates it
	// instead of playing/pausing (that is how a click on fullscreen followed by Space used
	// to drop back out of fullscreen). Keyboard users never go through pointerup.
	const target = e.target;
	if (!(target instanceof Element)) {
		return;
	}
	const control = target.closest<HTMLElement>("button, [role='button'], a[href]");
	if (control && document.activeElement === control) {
		control.blur();
	}
}

const {
	commandPaletteShortcut,
	commandPaletteOpen,
	commandPaletteLoaded,
	openCommandPalette,
	captionsSupportedForPalette,
	pipBrowserSupported,
	openPreferences,
	openRoomSettingsTab,
	toggleChatCommand,
	focusChatCommand,
	toggleVoiceCommand,
	toggleVoiceMuteCommand,
	toggleSidebarCommand,
	switchSidebarTabCommand,
	navigateCommand,
	skipVideo,
	stepPlaybackRate,
	setPlaybackRateCommand,
	setVolumeCommand,
	adjustVolumeCommand,
	toggleMuteCommand,
	toggleCaptionsCommand,
	toggleDanmakuCommand,
	togglePipCommand,
	toggleLayoutCommand,
	toggleFullscreenCommand,
	openEmbyFromPalette,
	playQueueItem,
} = useRoomCommands({
	router,
	roomapi,
	granted,
	currentSource,
	player,
	volume,
	playbackRate,
	captions,
	danmakuAvailable,
	toggleFullscreen: () => fullscreen.toggle(),
	activateVideoControls,
	chat,
	chatOpen,
	chatDockedInSidebar,
	voice: {
		available: voiceAvailable,
		joined: voiceJoined,
		join: joinVoice,
		leave: leaveVoice,
		toggleMute: toggleVoiceMute,
	},
	sidebar: {
		toggle: toggleSidebar,
		switchTab: switchSidebarTab,
	},
	queueTab,
	pendingAdd,
	settingsTabLoaded,
	roomSettingsForm,
	goTo,
	cancelPreparation,
	openPreferences: () => roomHeader.value?.openPreferences(),
});
function openMembersFromPresence() {
	if (showNotesSidebar.value) {
		setNotesPanelOpen(true);
		sidebarTab.value = "members";
		return;
	}
	document.querySelector(".user-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

watch(
	commandPaletteOpen,
	open => {
		commandPaletteOpenRef.value = open;
	},
	{ immediate: true, flush: "sync" },
);

useRoomShortcuts({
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
	chatOpen: collapsibleChatOpen,
	setChatActivated: active => chat.value?.setActivated(active),
	activateAndFocusChat: () => chat.value?.activateAndFocus(),
	toggleFullscreen: () => fullscreen.toggle(),
	exitFullscreen: () => fullscreen.exit(),
	shortcutHelp,
	debugMode,
	stepRate: direction => stepPlaybackRate(direction),
	toggleCaptions: toggleCaptionsCommand,
	togglePip: togglePipCommand,
	toggleLayout: toggleLayoutCommand,
	toggleStats,
	toggleSidebar: toggleSidebarCommand,
	toggleVoiceMute: toggleVoiceMuteCommand,
	openRoomSettings: openRoomSettingsTab,
});

defineExpose({
	player,
	truePosition,
	playbackPreparationState,
	mediaPlaybackBlocked,
	onClickUnblockPlayback,
	waitingForPreparedPlayback,
	debugMode,
	pendingLocalSeek,
	chatOpen,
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
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	grid-template-rows: minmax(400px, 70vh);
	width: 100%;
}

.video-subcontainer {
	position: relative;
	display: flex;
	flex-direction: column;
	height: 100%;
	min-width: 0;
	border: 1px solid var(--line-strong);
	border-radius: 8px;
	background: #000;
	box-shadow: var(--shadow-panel);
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

.layout-default {
	.video-subcontainer {
		width: 100%;
		justify-self: stretch;
	}
}

.layout-theater {
	padding: 0;

	.video-container {
		grid-template-rows: minmax(400px, 85vh);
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

		// Connected positioning measures the unrotated viewport. Keep menus
		// in the player's local coordinates, clear of the transport.
		.ott-menu-content {
			right: 12px;
			bottom: calc(var(--player-controls-height, 90px) + 8px);
			max-height: calc(100% - var(--player-controls-height, 90px) - 20px) !important;
			max-width: calc(100% - 24px) !important;
			overscroll-behavior: contain;
		}

		.ott-select-content {
			width: min(320px, calc(100% - 24px));
		}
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
	width: var(--chat-width, $in-video-chat-width);
	height: var(--chat-height, 70%);
	max-width: calc(100% - 8px);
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

.room.is-resizing-sidebar {
	user-select: none;
	cursor: col-resize;
}

.room.is-resizing-chat {
	user-select: none;
}

html.ott-portrait-chat-lock,
html.ott-portrait-chat-lock body {
	overflow: hidden;
	overscroll-behavior: none;
}

.room.portrait-chat-open {
	--portrait-video-height: min(
		56.25vw,
		max(140px, calc(var(--portrait-vv-height, 100dvh) - 156px))
	);
}

.video-subcontainer.portrait-chat-pinned {
	position: fixed;
	top: var(--portrait-vv-top, 0px);
	left: 0;
	right: 0;
	z-index: 1105;
	width: 100%;
	height: var(--portrait-video-height);
	border: 0;
	border-radius: 0;
	box-shadow: none;
}

.out-video-chat {
	padding: 5px 10px;

	width: var(--chat-width, $in-video-chat-width);
	height: var(--chat-height, 300px);
	max-width: 100%;
	min-height: 100px;
	@media screen and (max-width: variables.$sm-max) {
		width: $in-video-chat-width-small;
	}
	pointer-events: none;

	&.portrait-chat-dock {
		width: 100%;
		height: auto;
		min-height: 0;
		margin-top: 8px;
		padding: 0;
		pointer-events: auto;
	}

	&.portrait-chat-open {
		position: fixed;
		top: calc(var(--portrait-vv-top, 0px) + var(--portrait-video-height));
		left: 0;
		right: 0;
		z-index: 1104;
		width: 100%;
		height: calc(var(--portrait-vv-height, 100dvh) - var(--portrait-video-height));
		min-height: 0;
		margin-top: 0;
		padding: 0;
		pointer-events: auto;
	}
}

// Collapsed on desktop: only the floating handle remains, so the player re-centers.
.notes-expand.ott-btn {
	position: absolute;
	top: 12px;
	right: 12px;
	z-index: 6;
}

.video-container.with-notes {
	// Keep the notes panel from touching the player surface.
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
	z-index: 120;
	max-width: 90%;
	padding: 10px 16px;
	border-radius: 8px;
	background: rgba(0, 0, 0, 0.78);
	color: white;
	text-align: center;
	pointer-events: none;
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

	.now-playing-edit {
		pointer-events: auto;
		flex-shrink: 0;
	}
}

@media (pointer: coarse) {
	.now-playing-edit {
		min-width: 40px;
		min-height: 40px;
	}
}

.user-invite-container {
	flex: 0 0 340px;
	max-width: 35%;
	min-width: 0;

	> * {
		margin-bottom: 10px;
	}
}

.under-video-tabs .queue-tab-content.ott-window {
	// Keep the queue tools beside the tabs and the settings footer sticky to the viewport.
	overflow: clip visible;
}

.room-tabs.ott-tabs {
	@media (prefers-reduced-motion: reduce) {
		.ott-tab,
		.ott-btn {
			transition: none;
		}
	}
	border-bottom: 1px solid var(--line);
	color: var(--muted-foreground);

	.ott-tab {
		min-width: 0;
		padding-inline: 14px;
		border-radius: 6px 6px 0 0;
		font-size: 0.9rem;
		font-weight: 600;
		gap: 7px;

		&:focus-visible {
			outline-offset: -3px;
		}
	}
	.ott-icon {
		font-size: 18px;
	}
	.room-tab-count {
		font: 500 0.78rem var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	@container room-tools (max-width: 520px) {
		.ott-tab {
			flex: 1 1 auto;
			padding-inline: 4px;
			font-size: 0.8125rem;
			gap: 4px;
		}
		.ott-icon {
			display: none;
		}
	}

	@container room-tools (max-width: 345px) {
		.room-tab-count {
			display: none;
		}
	}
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

.flip-list-move {
	transition: transform 0.5s;
}
.no-move {
	transition: transform 0s;
}

.cinema-fade-enter-active,
.cinema-fade-leave-active {
	transition: opacity 0.22s var(--ease-cinema);
}

.cinema-fade-enter-from,
.cinema-fade-leave-to {
	opacity: 0;
}

.room {
	width: 100%;
	max-width: 1600px;
	margin: 0 auto;
	padding: 16px 24px 24px;

	/* Without the companion sidebar, cap the column to 1280px so the video stage and
	   the lower queue/add/settings panel share one clean visual axis. */
	&.layout-default:not(.has-sidebar) {
		max-width: 1280px;
	}
}

.player-fullscreen .ott-dialog-wrapper:has(.room-invite-dialog) {
	align-items: flex-start;

	.room-invite-dialog {
		margin-block: max(8px, env(safe-area-inset-top));
	}
}

.room-invite-dialog {
	overflow-y: auto;
	overscroll-behavior: contain;

	.ott-card-actions {
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px 12px 10px;
	}

	.ott-btn {
		min-height: 44px;
		text-transform: none;
	}
}

.room-footer {
	max-width: 1552px;
	margin: 40px auto 24px;
	padding-inline: 24px;
}

.overlay-disconnected {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;

	.content {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 100%;
		height: 100%;
		position: inherit;
	}
}

.banners {
	margin: 10px 0;
}

.room-screening-ticket {
	margin: 10px 0;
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

	&.single-column .under-video-tabs {
		max-width: 100%;
	}

	@media screen and (max-width: variables.$sm-max) {
		flex-direction: column;
	}

	/* One column on narrow screens: keep the Queue/Add/Settings tabs immediately below
	   the player so the primary add-video flow stays in the first viewport, followed by
	   the invite card and viewer list. */
	@media screen and (max-width: variables.$sm-max) {
		.user-invite-container {
			display: contents;
		}

		.under-video-tabs {
			order: 1;
		}

		.share-invite {
			order: 2;
			width: 100%;
		}

		.user-list {
			order: 3;
		}
	}
}

.under-video-tabs {
	container: room-tools / inline-size;
	flex: 1 1 0;
	min-width: 0;
	--panel-gutter: clamp(4px, 1.25cqi, 18px);

	.queue-tab-content > .v-window__container > .v-window-item {
		padding-inline: var(--panel-gutter);
	}

	:where(.ott-btn, summary):focus-visible {
		outline-offset: -3px;
	}

	@media screen and (max-width: variables.$sm-max) {
		width: 100%;
	}
}

.room.layout-theater {
	max-width: none;
	padding: 0;

	.room-header,
	.under-video-grid {
		padding: 16px;
	}
}

@media (max-width: variables.$sm-max) {
	.room {
		padding: 16px 12px;
	}
	.video-container {
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: minmax(200px, 56.25vw) auto;
	}
	.out-video-chat {
		width: 100%;
	}
	.user-invite-container {
		flex-basis: auto;
		width: 100%;
		max-width: none;
	}
}

@media (max-width: 719px), (orientation: landscape) and (max-height: 540px) {
	.room:not(.is-watching):not(.fullscreen):not(.portrait-chat-open) {
		.video-container {
			grid-template-rows: auto;
		}

		.video-subcontainer {
			aspect-ratio: auto;
			height: auto;
			min-height: 290px;
		}

		.player-container {
			flex: 1 0 auto;
			height: auto;
		}
	}
}

@media (orientation: landscape) and (max-height: 540px) {
	.room:not(.is-watching):not(.fullscreen):not(.portrait-chat-open) {
		.video-subcontainer {
			min-height: 220px;
		}
	}
}

// A phone in landscape is wide enough for a film, but not for two headers and a 16:9 row.
// Keep the invitation, room settings and any save prompt immediately below the stage.
@media (orientation: landscape) and (max-height: 540px) {
	.room.is-watching:not(.fullscreen):not(.portrait-chat-open) {
		display: flex;
		flex-direction: column;
		padding-top: 0;
		padding-inline: 0;

		> .video-container {
			order: -1;
			grid-template-rows: max(180px, calc(100dvh - var(--v-layout-top, 52px))) auto;
			margin-bottom: 12px;
		}

		.video-subcontainer {
			border: 0;
			border-radius: 0;
		}

		> :not(.video-container) {
			width: auto;
			min-width: 0;
			margin-inline: 12px;
		}
	}
}

.video-subcontainer {
	--caption-clearance: max(5%, env(safe-area-inset-bottom, 0px));

	&.with-details {
		--details-width: clamp(12rem, 36%, 17rem);
		--details-left: max(8px, env(safe-area-inset-left, 0px));
		--details-clearance: calc(var(--details-left) + var(--details-width) + 12px);
	}

	// Portrait fullscreen cannot put the panel under the player. Leave the
	// bottom of the picture for captions and the center for loading feedback.
	@media (max-width: 519px) and (orientation: portrait) {
		&.with-details.player-fullscreen:not(.player-rotated) {
			--details-width: calc(100% - 16px);
			--details-clearance: 0px;
			--details-height: 38%;
			--details-top-clearance: calc(38% + 12px);
		}
	}

	&.with-transport {
		--caption-clearance: calc(var(--player-controls-height, 90px) + 4px);
		--ass-bottom: var(--caption-clearance);
	}
}
</style>
