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
			}"
			v-if="!showDisconnectedOverlay"
		>
			<div class="room-header" v-if="!store.state.fullscreen">
				<h1 class="room-title" :title="roomDisplayTitle">
					{{ roomDisplayTitle }}
				</h1>
				<ClientSettingsDialog />
				<div class="grow"><!-- Spacer --></div>
				<div class="room-status">
					<v-btn
						class="room-visibility-badge"
						data-cy="room-visibility"
						variant="plain"
						size="default"
						slim
						:prepend-icon="roomVisibilityIcon"
						@click="onVisibilityClick"
					>
						{{ roomVisibilityLabel }}
						<v-tooltip activator="parent" location="top">
							{{ $t("room.visibility-badge-label") }}
						</v-tooltip>
					</v-btn>
					<v-icon :icon="mdiCircle" :color="connectionStatusColor" size="small" start />
					<span id="connectStatus">{{ connectionStatus }}</span>
				</div>
			</div>
			<RoomConnectionNotice />
			<div class="video-container" :class="{ 'with-notes': showNotesSidebar }">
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
							<v-btn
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
							v-show="chatInside"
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
						<PlayerShortcutsDialog v-model="shortcutHelp" />
					</v-defaults-provider>
				</div>
				<div class="video-side">
					<div class="out-video-chat" ref="outVideoChatTarget" v-show="!chatInside"></div>
					<aside v-if="showNotesSidebar" class="notes-sidebar" data-cy="notes-sidebar">
						<div class="notes-sidebar-header">
							<span>{{ $t("room.tabs.notes") }}</span>
							<v-btn
								icon
								size="x-small"
								variant="text"
								data-cy="notes-collapse"
								@click="setNotesPanelOpen(false)"
							>
								<v-icon :icon="mdiChevronDoubleRight" />
								<v-tooltip activator="parent" location="left">
									{{ $t("player.notes-collapse") }}
								</v-tooltip>
							</v-btn>
						</div>
						<div class="notes-sidebar-body">
							<RoomNotes />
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
					<v-icon :icon="mdiNoteTextOutline" />
					<v-tooltip activator="parent" location="left">
						{{ $t("player.notes-expand") }}
					</v-tooltip>
				</v-btn>
				<Teleport v-if="chatTarget" :to="chatTarget">
					<Chat
						ref="chat"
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
						<v-tab :aria-label="$t('room.tabs.settings')">
							<v-icon :icon="mdiWrench" />
							<span class="tab-text">{{ $t("room.tabs.settings") }}</span>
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
						<v-window-item>
							<RoomSettingsForm ref="settings" />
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
					<UserList :users="Array.from(store.state.users.users.values())" />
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
	mdiWrench,
	mdiEarth,
	mdiEyeOff,
	mdiLock,
	mdiChevronDoubleRight,
	mdiChevronLeft,
	mdiChevronRight,
	mdiCircle,
	mdiNoteTextOutline,
	mdiMicrophone,
	mdiMicrophoneOff,
	mdiPhoneHangup,
} from "@mdi/js";

import {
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
import AddPreview from "@/components/AddPreview.vue";
import OmniPlayer from "@/components/players/OmniPlayer.vue";
import Chat from "@/components/Chat.vue";
import UserList from "@/components/UserList.vue";
import VideoQueue from "@/components/VideoQueue.vue";
import { useDisplay, useGoTo } from "vuetify";
import RoomSettingsForm from "@/components/RoomSettingsForm.vue";
import RoomNotes from "@/components/RoomNotes.vue";
import ShareInvite from "@/components/ShareInvite.vue";
import ClientSettingsDialog from "@/components/ClientSettingsDialog.vue";
import RoomDisconnected from "../components/RoomDisconnected.vue";
import RoomPasswordDialog from "@/components/RoomPasswordDialog.vue";
import RoomConnectionNotice from "@/components/RoomConnectionNotice.vue";
import BufferGateNotice from "@/components/BufferGateNotice.vue";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { useStore } from "@/store";
import { useI18n } from "vue-i18n";
import { useRouter, useRoute } from "vue-router";
import { useScreenOrientation } from "@vueuse/core";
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
import { PlayerStatus, Visibility, OttWebsocketError } from "ott-common/models/types";
import toast from "@/util/toast";
import { ToastStyle } from "@/models/toast";
import { PHONE_MAX_QUERY } from "@/util/breakpoints";
import { PlayerControlsActivityKey, usePlayerControls } from "@/util/player-controls";
import { usePlayerBrightness } from "@/util/player-brightness";
import PlayerShortcutsDialog from "@/components/PlayerShortcutsDialog.vue";
import PlayerStatsPanel from "@/components/PlayerStatsPanel.vue";
import AppFooter from "@/components/AppFooter.vue";
import { nowPlayingDetails } from "@/util/now-playing";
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
		ShareInvite,
		ClientSettingsDialog,
		RoomDisconnected,
		RoomPasswordDialog,
		RoomConnectionNotice,
		BufferGateNotice,
		RestoreQueue,
		VoteSkip,
		PlayerShortcutsDialog,
		PlayerStatsPanel,
		AppFooter,
	},
	setup() {
		const store = useStore();
		const connection = useConnection();
		const roomapi = useRoomApi(connection);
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
		const notesPanelOpen = computed(() => store.state.settings.notesPanelOpen);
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
		const notesCount = computed(() => store.state.notes.notes.length);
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
		const granted = useGrants();
		const { available: danmakuAvailable } = useDanmaku();
		const chat = ref<InstanceType<typeof Chat> | null>(null);
		const chatOpen = ref(false);
		const chatDraft = ref("");
		const shortcutHelp = ref(false);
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
		const chatTarget = computed(() =>
			chatInside.value ? inVideoChatTarget.value : outVideoChatTarget.value,
		);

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
		const isMobile = computed(() => window.matchMedia(PHONE_MAX_QUERY).matches);
		const orientation = useScreenOrientation();
		const queueTab = ref(0);
		let fullscreenHintShown = false;
		const roomSettingsForm = ref<typeof RoomSettingsForm | null>(null);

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

		watch(queueTab, async newTab => {
			if (roomSettingsForm.value && newTab === 2) {
				await roomSettingsForm.value.loadRoomSettings();
			}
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
		});

		const roomVisibility = computed(() => store.state.room.visibility);

		const roomVisibilityIcon = computed(() => {
			switch (roomVisibility.value) {
				case Visibility.Public:
					return mdiEarth;
				case Visibility.Unlisted:
					return mdiEyeOff;
				case Visibility.Private:
					return mdiLock;
				default:
					return mdiEyeOff;
			}
		});

		const roomVisibilityLabel = computed(() => {
			switch (roomVisibility.value) {
				case Visibility.Public:
					return t("room-settings.public");
				case Visibility.Unlisted:
					return t("room-settings.unlisted");
				case Visibility.Private:
					return t("room-settings.private");
				default:
					console.warn(`Unknown room visibility: ${String(roomVisibility.value)}`);
					return t("room.visibility-unknown");
			}
		});

		async function onVisibilityClick() {
			queueTab.value = 2;
			await nextTick();
			if (roomSettingsForm.value) {
				await roomSettingsForm.value.loadRoomSettings();
				await nextTick();
				roomSettingsForm.value.openVisibilityMenu();
				goTo(roomSettingsForm.value.$el);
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
			dimmerOpacity,
			onSurfacePointerDown,
			onSurfaceContextMenu,
			onVideoTap,
			chat,
			chatOpen,
			chatDraft,
			chatInside,
			chatTarget,
			shortcutHelp,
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
			showNotesSidebar,
			showNotesExpandButton,
			showNotesTabButton,
			setNotesPanelOpen,
			notesCount,
			settings: roomSettingsForm,
			addpreview,
			onVideoAdded,
			setAddPreviewText,
			roomDisplayTitle,
			queuePendingText,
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

			roomVisibilityIcon,
			roomVisibilityLabel,
			onVisibilityClick,

			// MDI Icons
			mdiPlay,
			mdiFormatListBulleted,
			mdiPlus,
			mdiWrench,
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
		width: 80%;
		justify-self: center;

		@media (max-width: variables.$md-max) {
			width: 100%;
		}
	}

	// Docking notes takes width from the column; keeping the 80% cap would shrink the video twice.
	.video-container.with-notes .video-subcontainer {
		width: 100%;
		justify-self: stretch;
	}
}

.layout-theater {
	padding: 0;

	.video-container {
		grid-template-rows: minmax(400px, 85vh);
	}

	.room-title {
		font-size: 24px;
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
	display: flex;
	flex-direction: column;
	gap: 10px;
	min-width: 0;
	height: 100%;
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
	border: 1px solid var(--line-strong);
	border-radius: 8px;
	background: var(--card);
}

.notes-sidebar-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 4px 4px 4px 12px;
	border-bottom: 1px solid var(--line-strong);
	color: var(--text-dim);
	font-size: 12px;
	letter-spacing: 0.04em;
}

.notes-sidebar-body {
	flex: 1 1 auto;
	min-height: 0;
	overflow-y: auto;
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
	column-gap: 20px;
}

.video-container.with-notes .video-side {
	width: 400px;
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
	margin: 0 8px;

	/* Below the phone breakpoint the tabs are icon only; the name stays in the aria-label
	   so screen readers still announce them. */
	@media (max-width: variables.$phone-max) {
		display: none;
	}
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

.flip-list-move {
	transition: transform 0.5s;
}
.no-move {
	transition: transform 0s;
}

.room {
	width: 100%;
	max-width: 1600px;
	margin: 0 auto;
	padding: 24px;
}

.room-header {
	display: flex;
	flex-direction: row;
	flex-wrap: wrap;
	align-items: center;
	gap: 12px;
	margin: 0 0 20px;
	> .grow {
		display: none;
	}
}

.room-title {
	position: relative;
	min-width: 0;
	padding-left: 16px;
	font-size: 30px;
	line-height: 1.3;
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
	flex: 1 1 0;
	min-width: 0;
	border: 1px solid var(--line);
	border-radius: var(--radius-lg);
	background: var(--card);

	> .v-tabs {
		border-bottom: 1px solid var(--line-strong);
	}

	@media screen and (max-width: variables.$sm-max) {
		width: 100%;
	}
}

.room-status {
	display: flex;
	align-items: center;
	margin-left: auto;
	font-family: var(--font-mono);
	font-size: 12px;
	font-weight: 500;
	white-space: nowrap;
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
		grid-template-rows: minmax(240px, 56.25vw) auto;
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

@media (max-width: variables.$xs-max) {
	.room-title {
		flex: 1;
		font-size: 18px;
		line-height: 1.3;
	}
	.room-status {
		width: 100%;
		justify-content: flex-end;
	}
	.room-status .room-visibility-badge {
		margin-right: auto;
	}
	.tab-text {
		margin: 0 4px;
		font-size: 12px;
	}
	.under-video-tabs .v-tab {
		padding: 0 10px;
	}
}
</style>
