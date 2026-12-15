<template>
	<div>
		<!-- HACK: For some reason, safari really doesn't like typescript enums. As a result, we are forced to not use the enums, and use their literal values instead. -->
		<v-container
			fluid
			:class="{
				'room': true,
				'is-watching': !!currentSource?.id,
				'fullscreen': store.state.fullscreen,
				'layout-default': store.state.settings.roomLayout === 'default',
				'layout-theater': store.state.settings.roomLayout === 'theater',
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
				v-show="!store.state.fullscreen"
				:room-display-title="roomDisplayTitle"
				:connection-status="connectionStatus"
				:connection-status-color="connectionStatusColor"
				:md-and-up="mdAndUp"
				:command-palette-shortcut="commandPaletteShortcut"
				:header-invite-copied="headerInviteCopied"
				:room-link="roomLink"
				:can-share="canShare"
				:fullscreen-overlay-defaults="fullscreenOverlayDefaults"
				@open-visibility="onVisibilityClick"
				@open-command-palette="openCommandPalette"
				@copy-invite="copyRoomInvite"
				@share-room="shareRoom"
			/>
			<RoomConnectionNotice />
			<KeepRoomBanner />
			<div class="video-container" :class="{ 'with-notes': showNotesSidebar }">
				<div
					class="video-subcontainer"
					:class="{
						'player-fullscreen': store.state.fullscreen,
						'player-rotated': fullscreen.rotated,
						'portrait-chat-pinned': portraitChatOpen,
						'cursor-hidden': store.state.fullscreen && !controlsVisible,
						'with-transport': controlsVisible && controlsMode === 'in-video',
						'with-details': statsOpen && !statsBelow,
					}"
					ref="fullscreenContainer"
					:style="{ '--player-controls-height': `${controlsHeight}px` }"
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
							<div
								class="voice-bar"
								:class="{ 'voice-bar-collapsed': voiceBarCollapsed }"
								v-if="voiceAvailable && controlsVisible"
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
									<v-tooltip activator="parent" location="top">
										{{ voiceToggleLabel }}
									</v-tooltip>
								</v-btn>
								<template v-if="!voiceBarCollapsed">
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
										<v-tooltip activator="parent" location="top">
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
								<!-- The expand/collapse handle only makes sense once voice is joined: before that
							     the pill is just the microphone button. -->
								<v-btn
									v-if="voiceJoined"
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
									<v-tooltip activator="parent" location="top">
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
						</Transition>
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
							:details-open="statsOpen"
							@show-stats="openStats"
							@retry="onPlayerRetry"
							@end="onMediaEnded"
							@quick-add="setAddPreviewText"
							@open-emby="openEmbyFromPalette"
							@copy-invite="copyRoomInvite"
							@unblock-playback="onClickUnblockPlayback"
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
							v-if="currentSource?.id && store.state.playerStatus !== 'error'"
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
							</div>
						</Transition>
						<div
							class="in-video-chat"
							:class="{ 'in-video-chat--open': chatOpen }"
							:style="chatSizeStyle"
							ref="inVideoChatTarget"
							v-show="chatInside"
						></div>
					</div>
					<v-defaults-provider :defaults="fullscreenOverlayDefaults">
						<VideoControls
							:slider-position="sliderPosition"
							:true-position="truePosition"
							:controls-visible="controlsVisible"
							:mode="controlsMode"
							@show-shortcuts="shortcutHelp = true"
							@show-invite="openInvite"
							@show-stats="openStats"
							@resize="controlsHeight = $event"
						/>
						<v-dialog
							v-model="showInvite"
							max-width="440"
							content-class="room-invite-dialog"
							:scrim="!store.state.fullscreen"
							:aria-label="$t('share-invite.title')"
							@after-enter="inviteCard?.selectLink()"
						>
							<ShareInvite ref="inviteCard" autofocus>
								<v-card-actions>
									<v-btn
										v-if="canShare"
										:prepend-icon="mdiShareVariant"
										data-cy="invite-system-share"
										@click="shareRoom"
									>
										{{ $t("share-invite.share") }}
									</v-btn>
									<v-spacer />
									<v-btn data-cy="invite-close" @click="showInvite = false">{{
										$t("common.close")
									}}</v-btn>
								</v-card-actions>
							</ShareInvite>
						</v-dialog>
						<PlayerShortcutsDialog v-model="shortcutHelp" />
					</v-defaults-provider>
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
				<v-btn
					v-if="showNotesExpandButton"
					class="notes-expand"
					icon
					size="small"
					variant="flat"
					data-cy="notes-expand"
					@click="setNotesPanelOpen(true)"
				>
					<v-icon :icon="mdiCommentOutline" />
					<v-tooltip activator="parent" location="left">
						{{ $t("room.sidebar.expand") }}
					</v-tooltip>
				</v-btn>
				<Teleport v-if="chatTarget" :to="chatTarget">
					<Chat
						ref="chat"
						:draft="chatDraft"
						:docked="chatDockedInSidebar"
						:below-video="portraitChatBelow"
						:keyboard-open="portraitKeyboardOpen"
						@update:draft="chatDraft = $event"
						:controls-visible="controlsVisible"
						@activation-change="chatOpen = $event"
						@link-click="setAddPreviewText"
						@chat-resize-start="onChatResizeStart"
						@chat-resize-move="onChatResizeMove"
						@chat-resize-end="onChatResizeEnd"
						@chat-resize-keydown="onChatResizeKeydown"
						@reset-chat-size="resetChatSize"
					/>
				</Teleport>
			</div>
			<div class="banners" v-show="!store.state.fullscreen">
				<RestoreQueue />
				<VoteSkip />
				<SharedPlayback
					v-if="showNotesTab && store.state.room.bookmarkSource !== undefined"
					:position="truePosition"
				/>
			</div>
			<div
				class="under-video-grid"
				:class="{ 'single-column': showNotesSidebar && !debugMode }"
				v-show="!store.state.fullscreen"
			>
				<div class="under-video-tabs">
					<v-tabs
						v-model="queueTab"
						class="room-tabs"
						height="46"
						color="primary"
						:aria-label="$t('room.tabs.label')"
					>
						<v-tab
							id="room-tab-queue"
							aria-controls="room-panel-queue"
							:aria-label="queueTabAriaLabel"
						>
							<v-icon :icon="mdiFormatListBulleted" />
							<span class="tab-text">{{ $t("room.tabs.queue") }}</span>
							<span v-if="queueCount" class="room-tab-count" aria-hidden="true">{{
								queueCount > 99 ? "99+" : $n(queueCount)
							}}</span>
						</v-tab>
						<v-tab
							id="room-tab-add"
							aria-controls="room-panel-add"
							:aria-label="$t('common.add')"
						>
							<v-icon :icon="mdiPlus" />
							<span class="tab-text">{{ $t("common.add") }}</span>
						</v-tab>
						<v-tab
							id="room-tab-settings"
							aria-controls="room-panel-settings"
							:aria-label="$t('room.tabs.settings')"
						>
							<v-icon :icon="mdiTuneVariant" />
							<span class="tab-text">{{ $t("room.tabs.settings") }}</span>
						</v-tab>
						<v-tab
							v-if="showNotesTabButton"
							id="room-tab-notes"
							aria-controls="room-panel-notes"
							data-cy="notes-tab"
							:aria-label="`${$t('room.tabs.notes')} ${notesCount}`"
						>
							<v-icon :icon="mdiNoteTextOutline" />
							<span class="tab-text">{{ $t("room.tabs.notes") }}</span>
							<span v-if="notesCount" class="room-tab-count" aria-hidden="true">{{
								notesCount
							}}</span>
						</v-tab>
					</v-tabs>
					<v-window v-model="queueTab" class="queue-tab-content">
						<v-window-item
							id="room-panel-queue"
							role="tabpanel"
							aria-labelledby="room-tab-queue"
							:transition="false"
							:reverse-transition="false"
						>
							<VideoQueue @switchtab="queueTab = 1" />
						</v-window-item>
						<v-window-item
							id="room-panel-add"
							role="tabpanel"
							aria-labelledby="room-tab-add"
							:transition="false"
							:reverse-transition="false"
						>
							<AddPreview ref="addpreview" @video-added="onVideoAdded" />
						</v-window-item>
						<v-window-item
							id="room-panel-settings"
							role="tabpanel"
							aria-labelledby="room-tab-settings"
							:transition="false"
							:reverse-transition="false"
						>
							<RoomSettingsForm
								v-if="settingsTabLoaded"
								:key="store.state.room.name"
								ref="settings"
							/>
						</v-window-item>
						<v-window-item
							v-if="showNotesTabButton"
							id="room-panel-notes"
							role="tabpanel"
							aria-labelledby="room-tab-notes"
							:transition="false"
							:reverse-transition="false"
						>
							<RoomNotes />
						</v-window-item>
					</v-window>
				</div>
				<div v-if="!showNotesSidebar || debugMode" class="user-invite-container">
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
					<ShareInvite v-if="!showNotesSidebar && roomLink" />
					<UserList v-if="!showNotesSidebar" :users="roomUsersList" />
				</div>
			</div>
		</v-container>
		<AppFooter
			class="room-footer"
			v-show="!store.state.fullscreen && !showDisconnectedOverlay"
		/>
		<v-overlay
			class="overlay-disconnected"
			:model-value="showDisconnectedOverlay"
			content-class="content"
		>
			<RoomDisconnected
				v-if="showDisconnectedOverlay"
				@enter-password="passwordPromptVisible = true"
			/>
		</v-overlay>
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

<script lang="ts">
import {
	mdiCommentOutline,
	mdiShareVariant,
	mdiPlay,
	mdiFormatListBulleted,
	mdiPlus,
	mdiTuneVariant,
	mdiChevronLeft,
	mdiChevronRight,
	mdiNoteTextOutline,
	mdiMicrophone,
	mdiMicrophoneOff,
	mdiPhoneHangup,
} from "@mdi/js";

import {
	defineComponent,
	defineAsyncComponent,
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
import type AddPreviewComponent from "@/components/AddPreview.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import Chat from "@/components/Chat.vue";
import UserList from "@/components/UserList.vue";
import VideoQueue from "@/components/VideoQueue.vue";
import { useDisplay, useGoTo } from "vuetify";

import ShareInvite from "@/components/ShareInvite.vue";
import RoomHeader from "@/components/RoomHeader.vue";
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
import KeepRoomBanner from "@/components/KeepRoomBanner.vue";
import { rememberRoom } from "@/util/recent-rooms";
import { NoteComposerKey, useNoteComposer } from "@/components/composables/note-submission";
import { useScreeningClock } from "@/components/composables/screening-clock";
import { latestBookmark, nextScreening } from "@/util/room-moments";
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
import { PlayerStatus, OttWebsocketError } from "ott-common/models/types";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import { PlayerControlsActivityKey, usePlayerControls } from "@/util/player-controls";
import { usePlayerBrightness } from "@/util/player-brightness";
import AppFooter from "@/components/AppFooter.vue";
import { mediaLabel, nowPlayingDetails } from "ott-common/media-label";
import { subscribeServerClock } from "@/util/connection-latency";
import { attachServerClock } from "@/stores/room";

// biome-ignore lint/style/noVueOptionsApi: TODO: convert to setup
export default defineComponent({
	name: "room",
	components: {
		VideoControls,
		VideoQueue,
		OmniPlayer,
		Chat,
		UserList,
		AddPreview,
		RoomSettingsForm,
		RoomNotes,
		SharedPlayback,
		ShareInvite,
		RoomHeader,
		RoomSidebar,
		RoomDisconnected,
		RoomPasswordDialog,
		RoomCommandPalette,
		RoomConnectionNotice,
		BufferGateNotice,
		RestoreQueue,
		KeepRoomBanner,
		VoteSkip,
		PlayerShortcutsDialog,
		PlayerStatsPanel,
		AppFooter,
	},
	setup() {
		const store = useStore();
		const connection = useConnection();
		const roomapi = useRoomApi(connection);
		provide(NoteComposerKey, useNoteComposer());
		const { t, n } = useI18n();
		const router = useRouter();
		const route = useRoute();
		const goTo = useGoTo();
		const roomDisplayTitle = computed(() =>
			store.state.room.title !== ""
				? store.state.room.title
				: store.state.room.isTemporary
					? t("room.title-temp")
					: store.state.room.name,
		);
		const queueCount = computed(() => store.state.room.queue.length);
		const queueTabAriaLabel = computed(
			() =>
				t("room.tabs.queue") +
				" " +
				t("room.tabs.queue-pending", { count: n(queueCount.value) }),
		);
		// The shared store survives navigation. Never start its previous video before
		// this visit receives the room's current source and playback state.
		const hasRoomSync = ref(false);
		const currentSource = computed(() =>
			hasRoomSync.value ? store.state.room.currentSource : null,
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
		} = useFloatingChatResize(store);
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
			store,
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
		const granted = useGrants();
		const { available: danmakuAvailable } = useDanmaku();
		const chat = ref<InstanceType<typeof Chat> | null>(null);
		const chatOpen = ref(false);
		const chatDraft = ref("");
		const shortcutHelp = ref(false);
		const inviteCard = ref<InstanceType<typeof ShareInvite> | null>(null);
		const {
			showInvite,
			roomLink,
			canShare,
			headerInviteCopied,
			openInvite,
			shareRoom,
			copyRoomInvite,
		} = useRoomInvite({
			store,
			hasRoomSync,
			t,
			inviteCard,
		});
		const commandPaletteOpenRef = ref(false);
		const statsOpen = ref(false);
		const narrowPortrait = useMediaQuery("(max-width: 519px) and (orientation: portrait)");
		const statsBelow = computed(() => narrowPortrait.value && !store.state.fullscreen);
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
				!store.state.fullscreen &&
				!(shortLandscape.value && isPhysicalLandscape.value),
		);
		const portraitChatOpen = computed(() => portraitChatBelow.value && chatOpen.value);
		const collapsibleChatOpen = computed(() => chatOpen.value && !chatDockedInSidebar.value);
		const floatingChatOpen = computed(
			() => collapsibleChatOpen.value && !portraitChatOpen.value,
		);
		const portraitViewport = usePortraitChatViewport(
			portraitChatOpen,
			computed(() => store.state.fullscreen),
			() => chat.value?.enforceStickToBottom?.(),
		);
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
				!store.state.room.isPlaying ||
				!currentSource.value?.id ||
				playbackBlockedRef.value ||
				store.state.playerStatus === PlayerStatus.error ||
				floatingChatOpen.value ||
				statsOpen.value ||
				showInvite.value ||
				commandPaletteOpenRef.value ||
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
			() =>
				store.state.fullscreen ||
				(controlsMode.value === "in-video" && !portraitChatBelow.value),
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

		const screeningClock = useScreeningClock();
		// Only the visible summary matters. A plain note broadcast must not bump this
		// visit, rewrite localStorage or undo a dismissal in a different tab.
		watch(
			[
				() => store.state.room.name,
				() => store.state.room.title,
				() => store.state.room.isTemporary,
				() => store.state.room.visibility,
				() => store.state.room.hasPassword,
				() =>
					latestBookmark(store.state.notes.notes, store.state.room.bookmarkSource)
						?.position,
				() =>
					nextScreening(store.state.notes.notes, screeningClock.value)?.moment?.startsAt,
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
			getVolume: () => store.state.settings.volume,
			setVolume: volume => store.commit("settings/UPDATE", { volume }),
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

		// small helper aliases
		const production = computed(() => store.state.production);

		// debug mode
		const debugMode = ref(!unref(production));
		provide("debugMode", debugMode);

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
			chatOpen: collapsibleChatOpen,
			setChatActivated: active => chat.value?.setActivated(active),
			activateAndFocusChat: () => chat.value?.activateAndFocus(),
			toggleFullscreen: () => fullscreen.toggle(),
			exitFullscreen: () => fullscreen.exit(),
			shortcutHelp,
			debugMode,
		});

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
			store,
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
		watch(
			commandPaletteOpen,
			open => {
				commandPaletteOpenRef.value = open;
			},
			{ immediate: true, flush: "sync" },
		);

		return {
			store,
			roomapi,
			granted,

			controlsVisible,
			fullscreen,
			controlsHeight,
			controls,
			gestures,
			gestureHint,
			dimmerOpacity,
			onSurfacePointerDown,
			onSurfaceContextMenu,
			onVideoTap,
			chat,
			chatOpen,
			chatDraft,
			chatInside,
			chatTarget,
			chatSizeStyle,
			isResizingChat,
			onChatResizeStart,
			onChatResizeMove,
			onChatResizeEnd,
			onChatResizeKeydown,
			resetChatSize,
			portraitChatBelow,
			portraitChatOpen,
			portraitKeyboardOpen,
			shortcutHelp,
			statsOpen,
			statsBelow,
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
			captions,
			playbackRate,
			danmakuAvailable,

			isMobile,
			mdAndUp,
			queueTab,
			showNotesTab,
			showNotesSidebar,
			showNotesExpandButton,
			showNotesTabButton,
			notesPanelOpen,
			setNotesPanelOpen,
			notesCount,
			roomUsersList,
			sidebarTab,
			headerInviteCopied,
			isResizingSidebar,
			activeSidebarWidth,
			roomStyle,
			MIN_SIDEBAR_WIDTH,
			MAX_SIDEBAR_WIDTH,
			onSidebarResizeStart,
			onSidebarResizeMove,
			onSidebarResizeEnd,
			resetSidebarWidth,
			onSidebarResizeKeydown,
			chatDockedInSidebar,
			commandPaletteOpen,
			commandPaletteLoaded,
			openCommandPalette,
			// The palette emits straight into these handlers, so they must be reachable from the
			// template; a missing one silently turned every entry into a no-op.
			seekDelta,
			requestRoomSeek,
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
			toggleChatCommand,
			focusChatCommand,
			toggleVoiceCommand,
			toggleVoiceMuteCommand,
			openPreferences,
			openRoomSettingsTab,
			openEmbyFromPalette,
			toggleSidebarCommand,
			switchSidebarTabCommand,
			navigateCommand,
			blurPointerActivatedControl,
			captionsSupportedForPalette,
			pipBrowserSupported,
			canToggleSidebar,
			roomHeader,
			roomSidebar,
			copyRoomInvite,
			canShare,
			shareRoom,
			showInvite,
			openInvite,
			inviteCard,
			roomLink,
			playQueueItem,
			skipVideo,
			settingsTabLoaded,
			settings: roomSettingsForm,
			addpreview,
			onVideoAdded,
			setAddPreviewText,
			roomDisplayTitle,
			queueCount,
			queueTabAriaLabel,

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

			commandPaletteShortcut,
			onVisibilityClick,

			// MDI Icons
			mdiCommentOutline,
			mdiShareVariant,
			mdiPlay,
			mdiFormatListBulleted,
			mdiPlus,
			mdiTuneVariant,
			mdiChevronLeft,
			mdiChevronRight,
			mdiNoteTextOutline,
			mdiMicrophone,
			mdiMicrophoneOff,
			mdiPhoneHangup,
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
		.v-menu > .v-overlay__content {
			right: 12px;
			bottom: calc(var(--player-controls-height, 90px) + 8px);
			max-height: calc(100% - var(--player-controls-height, 90px) - 20px) !important;
			max-width: calc(100% - 24px) !important;
			overscroll-behavior: contain;
		}

		.v-menu > .v-select__content {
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
.notes-expand.v-btn {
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
}

.voice-bar {
	position: absolute;
	left: 12px;
	bottom: calc(var(--player-controls-height, 0px) + 12px);
	z-index: 4;
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
	max-width: calc(100% - 24px);
	padding: 4px;
	border-radius: 999px;
	background: rgba(0, 0, 0, 0.55);
	color: white;

	&.voice-bar-collapsed {
		flex-wrap: nowrap;
		gap: 4px;
		padding: 3px 5px 3px 3px;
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
		color: #81c784;
	}

	.voice-status-relay {
		color: #ffd54f;
	}

	.voice-status-connected,
	.voice-status-connecting {
		color: #b0bec5;
	}

	.voice-status-failed {
		color: #ff8a80;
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
	flex: 0 0 340px;
	max-width: 35%;
	min-width: 0;

	> * {
		margin-bottom: 10px;
	}
}

.under-video-tabs .queue-tab-content.v-window {
	// Keep the queue tools beside the tabs and the settings footer sticky to the viewport.
	overflow: clip visible;
}

.room-tabs.v-tabs {
	@media (prefers-reduced-motion: reduce) {
		.v-tab__slider,
		.v-btn__overlay {
			transition: none;
		}
	}
	border-bottom: 1px solid var(--line);
	color: var(--muted-foreground);

	.v-tab.v-btn {
		min-width: 0;
		padding-inline: 14px;
		border-radius: 6px 6px 0 0;
		font-size: 0.9rem;
		font-weight: 600;

		&:focus-visible {
			outline-offset: -3px;
		}
	}
	.v-btn__content {
		gap: 7px;
	}
	.v-icon {
		font-size: 18px;
	}
	.v-tab__slider {
		height: 2px;
		border-radius: 2px;
	}
	.room-tab-count {
		font: 500 0.78rem var(--font-mono);
		font-variant-numeric: tabular-nums;
	}

	@container room-tools (max-width: 520px) {
		.v-tab.v-btn {
			flex: 1 1 auto;
			padding-inline: 4px;
			font-size: 0.8125rem;
		}
		.v-btn__content {
			gap: 4px;
		}
		.v-icon {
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

.player-fullscreen .v-dialog:has(.room-invite-dialog) {
	align-items: flex-start;

	.room-invite-dialog {
		margin-block: max(8px, env(safe-area-inset-top));
	}
}

.room-invite-dialog {
	overflow-y: auto;
	overscroll-behavior: contain;

	.v-card-actions {
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px 12px 10px;
	}

	.v-btn {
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

	:where(.v-btn, summary):focus-visible {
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
