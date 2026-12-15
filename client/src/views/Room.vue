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
				'portrait-chat-open': portraitChatOpen,
			}"
			:style="roomStyle"
			@pointerup="blurPointerActivatedControl"
			v-if="!showDisconnectedOverlay"
		>
			<div class="room-header" v-show="!store.state.fullscreen">
				<h1 class="room-title" :title="roomDisplayTitle">{{ roomDisplayTitle }}</h1>
				<div class="room-status" role="status">
					<v-icon
						:icon="mdiCircle"
						:color="connectionStatusColor"
						size="9"
						aria-hidden="true"
					/>
					<span id="connectStatus">{{ connectionStatus }}</span>
				</div>
				<RoomVisibilityMenu @open-settings="onVisibilityClick" />
				<div class="room-tools">
					<v-btn
						v-if="mdAndUp"
						variant="text"
						class="cmd-trigger-btn"
						:prepend-icon="mdiMagnify"
						:aria-label="$t('command-palette.open')"
						:title="$t('command-palette.open')"
						data-cy="command-palette-trigger"
						@click="openCommandPalette"
					>
						<span>{{ $t("command-palette.open") }}</span>
						<kbd class="cmd-trigger-kbd">{{ commandPaletteShortcut }}</kbd>
					</v-btn>
					<v-btn
						variant="tonal"
						class="header-invite-btn"
						:color="headerInviteCopied ? 'success' : 'primary'"
						:disabled="!roomLink"
						:prepend-icon="headerInviteCopied ? mdiCheck : mdiLinkVariant"
						:aria-label="$t('room.copy-invite')"
						:title="$t('room.copy-invite')"
						data-cy="room-header-invite"
						@click="copyRoomInvite"
					>
						{{ headerInviteCopied ? $t("room.invite-copied") : $t("room.copy-invite") }}
					</v-btn>
					<v-btn
						v-if="canShare"
						variant="text"
						:icon="mdiShareVariant"
						size="44"
						:aria-label="$t('share-invite.share')"
						:title="$t('share-invite.share')"
						data-cy="room-share"
						@click="shareRoom"
					/>
					<v-defaults-provider :defaults="fullscreenOverlayDefaults">
						<ClientSettingsDialog ref="clientSettingsDialog" />
					</v-defaults-provider>
				</div>
			</div>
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
						:class="{
							'portrait-chat-dock': portraitChatBelow,
							'portrait-chat-open': portraitChatOpen,
						}"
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
									:class="{ 'is-active': sidebarTab === 'chat' }"
									:aria-selected="sidebarTab === 'chat'"
									data-cy="sidebar-tab-chat"
									@click="sidebarTab = 'chat'"
								>
									{{ $t("room.sidebar.chat") }}
								</button>
								<button
									type="button"
									role="tab"
									class="sidebar-tab-btn"
									:class="{ 'is-active': sidebarTab === 'members' }"
									:aria-selected="sidebarTab === 'members'"
									data-cy="sidebar-tab-members"
									@click="sidebarTab = 'members'"
								>
									{{ $t("room.sidebar.members") }}
									<span class="sidebar-tab-badge">{{
										roomUsersList.length
									}}</span>
								</button>
								<button
									v-if="showNotesTab"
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
							</div>
							<v-btn
								icon
								size="x-small"
								variant="text"
								:aria-label="$t('room.sidebar.collapse')"
								data-cy="notes-collapse"
								@click="setNotesPanelOpen(false)"
							>
								<v-icon :icon="mdiChevronDoubleRight" />
								<v-tooltip activator="parent" location="left">
									{{ $t("room.sidebar.collapse") }}
								</v-tooltip>
							</v-btn>
						</div>
						<div class="notes-sidebar-body">
							<div
								ref="sidebarChatTarget"
								class="sidebar-chat-target"
								v-show="sidebarTab === 'chat'"
							></div>
							<div
								v-show="sidebarTab === 'members'"
								class="sidebar-members-pane"
								data-cy="sidebar-members"
							>
								<UserList :users="roomUsersList" />
							</div>
							<RoomNotes v-if="showNotesTab && sidebarTab === 'notes'" />
						</div>
					</aside>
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
	mdiCheck,
	mdiCommentOutline,
	mdiLinkVariant,
	mdiShareVariant,
	mdiPlay,
	mdiFormatListBulleted,
	mdiPlus,
	mdiTuneVariant,
	mdiChevronDoubleRight,
	mdiChevronLeft,
	mdiChevronRight,
	mdiCircle,
	mdiMagnify,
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
import { canShareInvite, inviteLink } from "@/util/room-invite";
import ClientSettingsDialog from "@/components/ClientSettingsDialog.vue";
import RoomVisibilityMenu from "@/components/RoomVisibilityMenu.vue";
import type { QueueItem } from "ott-common/models/video";
import type RoomSettingsFormComponent from "@/components/RoomSettingsForm.vue";

const APPLE_PLATFORM = /(Mac|iPhone|iPad|iPod)/i;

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
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import { PlayerControlsActivityKey, usePlayerControls } from "@/util/player-controls";
import { usePlayerBrightness } from "@/util/player-brightness";
import AppFooter from "@/components/AppFooter.vue";
import { mediaLabel, nowPlayingDetails } from "ott-common/media-label";
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from "@/stores/settings";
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
		AddPreview,
		UserList,
		RoomSettingsForm,
		RoomNotes,
		SharedPlayback,
		ShareInvite,
		ClientSettingsDialog,
		RoomDisconnected,
		RoomPasswordDialog,
		RoomVisibilityMenu,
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
		// Notes are append-only and only permanent rooms have storage for them.
		const showNotesTab = computed(() => hasRoomSync.value && !store.state.room.isTemporary);
		// Desktop docks the companion sidebar (chat, members, and notes for permanent rooms)
		// next to the video for EVERY room including temporary rooms.
		const { mdAndUp } = useDisplay();
		const notesPanelOpen = computed(() => store.state.settings.notesPanelOpen);
		const showNotesSidebar = computed(
			() =>
				hasRoomSync.value &&
				mdAndUp.value &&
				!store.state.fullscreen &&
				notesPanelOpen.value,
		);
		const showNotesExpandButton = computed(
			() =>
				hasRoomSync.value &&
				mdAndUp.value &&
				!store.state.fullscreen &&
				!notesPanelOpen.value,
		);
		const showNotesTabButton = computed(() => showNotesTab.value && !mdAndUp.value);
		function setNotesPanelOpen(open: boolean) {
			store.commit("settings/UPDATE", { notesPanelOpen: open });
		}
		// Companion sidebar defaults to Chat so every room (including temporary rooms) opens
		// with an unobstructed, persistent chat experience.
		const sidebarTab = ref<"chat" | "members" | "notes">("chat");
		watch(showNotesTab, available => {
			if (!available && sidebarTab.value === "notes") {
				sidebarTab.value = "chat";
			}
		});
		const roomUsersList = computed(() => Array.from(store.state.users.users.values()));
		const videoSideEl = useTemplateRef<HTMLDivElement>("videoSideEl");
		const isResizingSidebar = ref(false);
		const draggingSidebarWidth = ref<number | null>(null);
		let resizeStartX = 0;
		let resizeStartWidth = 340;
		let resizeMaxWidth = MAX_SIDEBAR_WIDTH;
		const activeSidebarWidth = computed(
			() => draggingSidebarWidth.value ?? store.state.settings.sidebarWidth,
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
		const showInvite = ref(false);
		const commandPaletteOpen = ref(false);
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
		const chatDockedInSidebar = computed(
			() => showNotesSidebar.value && sidebarTab.value === "chat",
		);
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
				commandPaletteOpen.value ||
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
		const sidebarChatTarget = useTemplateRef<HTMLDivElement>("sidebarChatTarget");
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
		const isApplePlatform =
			typeof navigator !== "undefined" &&
			APPLE_PLATFORM.test(navigator.platform || navigator.userAgent || "");
		const commandPaletteShortcut = isApplePlatform ? "⌘K" : "Ctrl K";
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
		const commandPaletteLoaded = ref(false);
		const clientSettingsDialog = ref<InstanceType<typeof ClientSettingsDialog> | null>(null);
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

		function openCommandPalette() {
			commandPaletteLoaded.value = true;
			commandPaletteOpen.value = true;
		}
		function onPaletteHotkey(e: KeyboardEvent) {
			if (e.code !== "KeyK" || !(e.ctrlKey || e.metaKey) || e.altKey) {
				return;
			}
			e.preventDefault();
			// Second press closes, so the same keystroke both summons and dismisses it.
			if (commandPaletteOpen.value) {
				commandPaletteOpen.value = false;
			} else {
				openCommandPalette();
			}
		}
		onMounted(() => window.addEventListener("keydown", onPaletteHotkey));
		onUnmounted(() => window.removeEventListener("keydown", onPaletteHotkey));

		const captionsSupportedForPalette = computed(
			() =>
				currentSource.value?.service === "youtube" ||
				(captions.isCaptionsSupported.value && captions.captionsTracks.value.length > 0),
		);
		const pipBrowserSupported = computed(() => {
			if (typeof document === "undefined") {
				return false;
			}
			const pipDoc = document as Document & { pictureInPictureEnabled?: boolean };
			return Boolean(pipDoc.pictureInPictureEnabled);
		});
		const canToggleSidebar = computed(
			() => hasRoomSync.value && mdAndUp.value && !store.state.fullscreen,
		);

		function openRoomSettingsTab() {
			settingsTabLoaded.value = true;
			queueTab.value = 2;
			void nextTick().then(() => {
				if (!roomSettingsForm.value) {
					return;
				}
				void roomSettingsForm.value.loadRoomSettings();
				goTo(roomSettingsForm.value.$el);
			});
		}
		function openPreferences() {
			clientSettingsDialog.value?.open?.();
		}
		function toggleChatCommand() {
			if (chatDockedInSidebar.value) {
				chat.value?.activateAndFocus();
			} else {
				chat.value?.setActivated(!chatOpen.value);
			}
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
		function toggleSidebarCommand() {
			if (canToggleSidebar.value) {
				setNotesPanelOpen(!notesPanelOpen.value);
			}
		}
		function switchSidebarTabCommand(tab: "notes" | "chat" | "members") {
			if (canToggleSidebar.value) {
				if (tab === "notes" && !showNotesTab.value) {
					return;
				}
				setNotesPanelOpen(true);
				sidebarTab.value = tab;
			}
		}
		function navigateCommand(path: string) {
			void router.push(path);
		}
		function skipVideo() {
			if (!granted("playback.skip")) {
				return;
			}
			cancelPreparation();
			roomapi.skip();
		}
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
			activateVideoControls();
		}
		function adjustVolumeCommand(delta: number) {
			setVolumeCommand(volume.volume.value + delta);
		}
		function toggleMuteCommand() {
			volume.isMuted.value = !volume.isMuted.value;
			activateVideoControls();
		}
		function toggleCaptionsCommand() {
			if (!captionsSupportedForPalette.value) {
				return;
			}
			captions.isCaptionsEnabled.value = !captions.isCaptionsEnabled.value;
		}
		function toggleDanmakuCommand() {
			if (!danmakuAvailable.value) {
				return;
			}
			store.commit("settings/UPDATE", {
				danmakuEnabled: !store.state.settings.danmakuEnabled,
			});
		}
		function togglePipCommand() {
			if (!pipBrowserSupported.value) {
				return;
			}
			const video =
				player.player.value?.getVideoElement?.() ??
				document.querySelector<HTMLVideoElement>(".player-container video");
			if (!video) {
				return;
			}
			if (document.pictureInPictureElement) {
				void document.exitPictureInPicture();
			} else {
				void video.requestPictureInPicture().catch(() => undefined);
			}
		}
		function toggleLayoutCommand() {
			store.commit("settings/UPDATE", {
				roomLayout: store.state.settings.roomLayout === "theater" ? "default" : "theater",
			});
		}
		function toggleFullscreenCommand() {
			void fullscreen.toggle();
		}
		function openEmbyFromPalette() {
			queueTab.value = 1;
			pendingAdd.value = { emby: true };
		}
		const inviteCard = ref<InstanceType<typeof ShareInvite> | null>(null);
		const roomLink = computed(() =>
			hasRoomSync.value && store.state.room.name
				? inviteLink(window.location.href, store.state.room.name, store.state.shortUrl)
				: "",
		);
		const canShare = computed(() => canShareInvite(roomLink.value));
		const headerInviteCopied = ref(false);
		let headerInviteTimer: ReturnType<typeof setTimeout> | undefined;
		let inviteAttempt = 0;
		function resetInvite() {
			inviteAttempt++;
			clearTimeout(headerInviteTimer);
			headerInviteCopied.value = false;
			showInvite.value = false;
		}
		watch(roomLink, resetInvite, { flush: "sync" });
		onUnmounted(resetInvite);

		function openInvite() {
			if (roomLink.value) {
				showInvite.value = true;
				inviteCard.value?.selectLink();
			}
		}
		async function shareRoom() {
			if (!canShare.value) {
				openInvite();
				return;
			}
			const attempt = ++inviteAttempt;
			try {
				await navigator.share({ url: roomLink.value });
			} catch (error) {
				if (
					error &&
					typeof error === "object" &&
					"name" in error &&
					error.name === "AbortError"
				) {
					return;
				}
				if (attempt === inviteAttempt) {
					openInvite();
				}
			}
		}

		async function copyRoomInvite() {
			if (!roomLink.value) {
				return;
			}
			const attempt = ++inviteAttempt;
			try {
				await navigator.clipboard.writeText(roomLink.value);
			} catch {
				if (attempt === inviteAttempt) {
					openInvite();
				}
				return;
			}
			if (attempt !== inviteAttempt) {
				return;
			}
			headerInviteCopied.value = true;
			clearTimeout(headerInviteTimer);
			headerInviteTimer = setTimeout(() => {
				headerInviteCopied.value = false;
			}, 2000);
			toast.add({
				style: ToastStyle.Success,
				content: t("share-invite.copied"),
				duration: 3000,
			});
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
			clientSettingsDialog,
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
			mdiCheck,
			mdiCommentOutline,
			mdiLinkVariant,
			mdiShareVariant,
			mdiMagnify,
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

	// Always show a faint grip so the width is discoverably draggable; stronger on hover.
	.sidebar-resizer-pill {
		opacity: 0.45;
	}

	&:hover .sidebar-resizer-pill,
	&:focus-visible .sidebar-resizer-pill,
	&.is-dragging .sidebar-resizer-pill {
		opacity: 0.95;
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

	width: $in-video-chat-width;
	height: 300px;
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

// Notes dock next to the video on desktop: same height as the player row, scrolled inside.
.notes-sidebar {
	display: flex;
	flex-direction: column;
	flex: 1 1 auto;
	min-height: 0;
	overflow: hidden;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: var(--card);
	box-shadow: var(--surface-highlight);
}

.notes-sidebar-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 8px 8px 8px 10px;
	border-bottom: 1px solid var(--line);
	color: var(--text-dim);
	font-size: 12px;
	letter-spacing: 0.02em;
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

.room-header {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto auto auto;
	grid-template-areas: "title status visibility tools";
	align-items: center;
	gap: 12px;
	margin: 0 0 12px;

	.v-btn {
		min-width: 44px;
		min-height: 44px;
		border-radius: var(--r-md);
		text-transform: none;
		letter-spacing: normal;
	}

	.room-visibility-badge {
		grid-area: visibility;
		justify-self: start;
		background: transparent;
	}
}

.room-tools {
	grid-area: tools;
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 4px;

	.v-btn {
		font-size: 0.875rem;
	}
}

.room-title {
	grid-area: title;
	min-width: 0;
	margin: 0;
	font-size: clamp(1.125rem, 1.55vw, 1.45rem);
	font-weight: 650;
	line-height: 1.35;
	letter-spacing: -0.015em;
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
}

.room-status {
	grid-area: status;
	justify-self: end;
	display: flex;
	align-items: center;
	gap: 6px;
	color: var(--muted-foreground);
	font-size: 0.8125rem;
	white-space: nowrap;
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

@media (max-width: 719px) {
	.room-header {
		grid-template-areas:
			"title title status"
			"visibility tools tools";
		grid-template-columns: auto minmax(0, 1fr) auto;
		gap: 6px;
	}
}

// Prioritize the name and keep every action reachable with a thumb.
@media (max-width: 479px), (min-width: 720px) and (max-width: 1120px) {
	.room-tools .prefs-trigger-btn,
	.room-tools .cmd-trigger-btn {
		width: 44px;
		padding: 0;

		.v-btn__prepend {
			margin: 0;
		}
		.v-btn__content {
			display: none;
		}
	}
}

@media (max-width: 409px) {
	.room-tools .header-invite-btn {
		width: 44px;
		padding: 0;

		.v-btn__prepend {
			margin: 0;
		}
		.v-btn__content {
			display: none;
		}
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

.sidebar-members-pane {
	height: 100%;
	padding: 8px;
	overflow-y: auto;

	.v-card {
		border: 0;
		background: transparent;
		box-shadow: none;
	}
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
