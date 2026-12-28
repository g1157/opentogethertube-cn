<template>
	<div class="player">
		<MediaLoadingNotice
			v-if="showLoadingNotice"
			:key="`${sourceKey}:${loadingAttempt}`"
			:state="loadingNoticeState"
			:room-playing="roomStore.isPlaying"
			:can-retry="!!player?.retry"
			:preparation-failed="preparationFailed"
			:preparation="roomStore.playbackPreparation"
			:resuming="preparingPlayback"
			:waiting-for-viewer="waitingForPreparedPlayback"
			:details-open="detailsOpen"
			@show-stats="emit('show-stats')"
			@retry="retryLocalMedia"
		/>
		<!--
			A browser that refuses to start a muted-autoplay-eligible video without a gesture
			leaves the second person to join staring at a still frame. Nothing else on screen says
			why, so say it here and make the whole surface the button.
		-->
		<div
			v-if="playbackBlocked && !!source?.id && !showPlaybackError"
			class="playback-blocked"
			role="alertdialog"
			aria-live="assertive"
			data-cy="playback-blocked"
			@click.stop="emit('unblock-playback')"
		>
			<div class="playback-blocked-card">
				<UiIcon :icon="mdiPlayCircleOutline" size="34" />
				<p class="playback-blocked-title">{{ $t("player.blocked.title") }}</p>
				<p class="playback-blocked-text">{{ $t("player.blocked.text") }}</p>
				<UiButton
					color="primary"
					size="large"
					data-cy="playback-blocked-start"
					@click.stop="emit('unblock-playback')"
				>
					{{ $t("player.blocked.action") }}
				</UiButton>
			</div>
		</div>
		<UiAlert prominent variant="tonal" class="playback-error" v-if="showPlaybackError">
			<div class="playback-error-text">
				<h1 class="playback-error-title">
					<UiIcon :icon="mdiAlertCircle" size="22" />
					<span>{{
						$t(`player.playback-error-title.${currentPlaybackError?.type ?? "unknown"}`)
					}}</span>
				</h1>
				<p class="playback-error-message">
					{{ $t(`player.playback-error-message.${playbackErrorMessageKey}`) }}
				</p>
				<p v-if="currentPlaybackError?.message" class="playback-error-detail">
					<em>{{ currentPlaybackError?.message }}</em>
				</p>
				<div v-if="player?.retry" class="playback-error-retry">
					<UiButton
						color="primary"
						data-cy="retry-local-media"
						@click.stop="retryLocalMedia"
					>
						{{ $t("player.retry-local") }}
					</UiButton>
					<p>{{ $t("player.retry-local-hint") }}</p>
				</div>
			</div>
		</UiAlert>

		<Suspense>
			<YoutubePlayer
				v-if="!!source && source.service === 'youtube'"
				ref="player"
				:video-id="source.id"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
				@buffer-progress="onBufferProgress"
			/>
			<VimeoPlayer
				v-else-if="!!source && source.service === 'vimeo'"
				ref="player"
				:video-id="source.id"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
			/>
			<HlsPlayer
				v-else-if="
					!!source &&
					(['hls', 'reddit', 'tubi', 'pluto'].includes(source.service) ||
						(source.service === 'odysee' &&
							(source.mime?.includes('application/vnd.apple.mpegurl') ||
								source.mime?.includes('application/x-mpegURL'))))
				"
				ref="player"
				:video-url="source.hls_url ?? source.id"
				:thumbnail="source.thumbnail"
				:subtitle-url="source.subtitleUrl"
				:referrer-policy="source.mediaAccess?.referrerPolicy"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
				@buffer-progress="onBufferProgress"
				@buffer-spans="onBufferSpans"
				@duration="onDuration"
				@loading-state="onLoadingState"
				@end="onEnd"
			/>
			<DashPlayer
				v-else-if="!!source && source.service === 'dash'"
				ref="player"
				:video-url="source.dash_url ?? source.id"
				:thumbnail="source.thumbnail"
				:subtitle-url="source.subtitleUrl"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
				@buffer-progress="onBufferProgress"
				@buffer-spans="onBufferSpans"
				@duration="onDuration"
				@loading-state="onLoadingState"
				@end="onEnd"
			/>
			<DirectPlayer
				v-else-if="
					!!source &&
					(['direct', 'googledrive'].includes(source.service) ||
						(source.service === 'odysee' && source.mime?.includes('video/mp4')))
				"
				ref="player"
				:service="source.service"
				:video-url="source.src_url ?? source.id"
				:video-mime="source.mime!"
				:thumbnail="source.thumbnail"
				:subtitle-url="source.subtitleUrl"
				:referrer-policy="source.mediaAccess?.referrerPolicy"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
				@buffer-progress="onBufferProgress"
				@buffer-spans="onBufferSpans"
				@duration="onDuration"
				@loading-state="onLoadingState"
				@end="onEnd"
			/>
			<PeertubePlayer
				v-else-if="!!source && source.service === 'peertube'"
				ref="player"
				:video-id="source.id"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@ready="onReady"
				@buffering="onBuffering"
				@error="onError"
			/>
			<BilibiliPlayer
				v-else-if="!!source && source.service === 'bilibili'"
				ref="player"
				:video-id="source.id"
				class="player"
				@apiready="onApiReady"
				@playing="onPlaying"
				@paused="onPaused"
				@buffering="onBuffering"
			/>
			<div
				v-else
				class="no-video"
				:data-cy="postWatchMeta ? 'post-watch-stage' : 'zero-state-stage'"
				@pointerdown.stop
				@click.stop
			>
				<div v-if="postWatchMeta" class="zero-stage-card post-watch-card">
					<div class="post-watch-eyebrow-row">
						<span class="post-watch-eyebrow">
							{{ $t("video.post-watch.eyebrow") }}
						</span>
						<span
							v-if="postWatchMeta.episode"
							class="post-watch-badge"
							data-cy="post-watch-episode"
						>
							{{ postWatchMeta.episode }}
						</span>
					</div>
					<h1 class="zero-stage-title post-watch-title" data-cy="post-watch-title">
						{{ postWatchMeta.title }}
					</h1>
					<p class="zero-stage-subtitle">
						{{ $t("video.post-watch.subtitle") }}
					</p>

					<div v-if="hasPostWatchActions" class="post-watch-actions">
						<UiButton
							v-if="canAddVideo"
							color="primary"
							variant="flat"
							size="small"
							:prepend-icon="mdiReplay"
							class="zero-stage-btn"
							data-cy="post-watch-replay"
							@click="emit('replay-last', postWatchMeta.item)"
						>
							{{ $t("video.post-watch.replay") }}
						</UiButton>
						<UiButton
							v-if="canKeepPostWatchRoom"
							variant="tonal"
							size="small"
							:prepend-icon="mdiBookmarkPlusOutline"
							class="zero-stage-btn"
							data-cy="post-watch-keep"
							@click="emit('keep-room')"
						>
							{{ $t("video.post-watch.keep-room") }}
						</UiButton>
						<UiButton
							v-if="canLeavePostWatchNote"
							variant="tonal"
							size="small"
							:prepend-icon="mdiNoteEditOutline"
							class="zero-stage-btn"
							data-cy="post-watch-notes"
							@click="emit('open-post-watch-notes')"
						>
							{{ $t("video.post-watch.leave-note") }}
						</UiButton>
					</div>

					<form
						v-if="canAddVideo"
						class="zero-stage-form post-watch-form"
						@submit.prevent="submitQuickAdd"
					>
						<input
							v-model="quickAddInput"
							type="text"
							class="zero-stage-input"
							:placeholder="$t(quickAddPlaceholder)"
							data-cy="zero-state-input"
							@keydown.stop
						/>
						<UiButton
							type="submit"
							color="primary"
							variant="tonal"
							class="zero-stage-submit"
							:disabled="!quickAddInput.trim()"
							data-cy="zero-state-submit"
						>
							{{ $t("video.zero-state-submit") }}
						</UiButton>
					</form>

					<div class="zero-stage-actions post-watch-secondary-actions">
						<UiButton
							v-if="canAddVideo"
							variant="tonal"
							size="small"
							:prepend-icon="mdiServerNetwork"
							class="zero-stage-btn"
							data-cy="zero-state-emby"
							@click="emit('open-emby')"
						>
							{{ $t("video.zero-state-emby") }}
						</UiButton>
						<UiButton
							variant="outlined"
							size="small"
							:prepend-icon="inviteCopied ? mdiCheck : mdiLinkVariant"
							:color="inviteCopied ? 'success' : undefined"
							class="zero-stage-btn"
							data-cy="zero-state-invite"
							@click="onCopyInviteClick"
						>
							{{
								inviteCopied
									? $t("room.invite-copied")
									: $t("video.zero-state-invite")
							}}
						</UiButton>
					</div>
				</div>
				<div v-else class="zero-stage-card">
					<div class="zero-stage-icon" aria-hidden="true">
						<UiIcon :icon="mdiMovieOpenPlayOutline" size="28" />
					</div>
					<h1 class="zero-stage-title">
						{{
							canAddVideo
								? $t("video.zero-state-title")
								: $t("video.zero-state-waiting")
						}}
					</h1>
					<p v-if="canAddVideo" class="zero-stage-subtitle">
						{{ $t("video.zero-state-subtitle") }}
					</p>
					<p v-else class="zero-stage-subtitle">
						{{ $t("video.zero-state-viewers", { count: viewerCount }) }}
					</p>

					<form
						v-if="canAddVideo"
						class="zero-stage-form"
						@submit.prevent="submitQuickAdd"
					>
						<input
							v-model="quickAddInput"
							type="text"
							class="zero-stage-input"
							:placeholder="$t(quickAddPlaceholder)"
							data-cy="zero-state-input"
							@keydown.stop
						/>
						<UiButton
							type="submit"
							color="primary"
							variant="flat"
							class="zero-stage-submit"
							:disabled="!quickAddInput.trim()"
							data-cy="zero-state-submit"
						>
							{{ $t("video.zero-state-submit") }}
						</UiButton>
					</form>

					<div class="zero-stage-actions">
						<UiButton
							v-if="canAddVideo"
							variant="tonal"
							size="small"
							:prepend-icon="mdiServerNetwork"
							class="zero-stage-btn"
							data-cy="zero-state-emby"
							@click="emit('open-emby')"
						>
							{{ $t("video.zero-state-emby") }}
						</UiButton>
						<UiButton
							variant="outlined"
							size="small"
							:prepend-icon="inviteCopied ? mdiCheck : mdiLinkVariant"
							:color="inviteCopied ? 'success' : undefined"
							class="zero-stage-btn"
							data-cy="zero-state-invite"
							@click="onCopyInviteClick"
						>
							{{
								inviteCopied
									? $t("room.invite-copied")
									: $t("video.zero-state-invite")
							}}
						</UiButton>
					</div>
				</div>
			</div>
			<template #fallback>
				<div class="no-video">
					<UiSpinner indeterminate />
				</div>
			</template>
		</Suspense>
		<!--
			Firefox keeps painting the page's picture while the PiP window shows its own copy, so the
			room ends up with two videos on screen. The element has to stay rendered and playing for
			the PiP window to survive, so it is covered instead of hidden. The WebGPU/WebGL2 chain is
			stopped while this is up: the floating window carries the raw video anyway.
		-->
		<div v-if="pictureInPictureActive" class="pip-placeholder" role="status">
			<UiIcon :icon="mdiPictureInPictureBottomRight" size="44" />
			<p>{{ $t("room.pip-active") }}</p>
			<UiButton variant="text" color="primary" size="small" @click="exitPictureInPicture">
				{{ $t("room.pip-exit") }}
			</UiButton>
		</div>
	</div>
</template>

<script lang="ts" setup>
import {
	mdiAlertCircle,
	mdiBookmarkPlusOutline,
	mdiCheck,
	mdiLinkVariant,
	mdiMovieOpenPlayOutline,
	mdiNoteEditOutline,
	mdiPictureInPictureBottomRight,
	mdiPlayCircleOutline,
	mdiReplay,
	mdiServerNetwork,
} from "@mdi/js";
import { ALL_VIDEO_SERVICES } from "ott-common";
import { mediaLabel, nowPlayingDetails } from "ott-common/media-label";
import { PlayerStatus } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import {
	computed,
	defineAsyncComponent,
	nextTick,
	onBeforeUnmount,
	type PropType,
	type Ref,
	ref,
	watch,
	watchEffect,
} from "vue";
import { useI18n } from "vue-i18n";
import { useSettingsStore, useRoomStore, useUsersStore, useAppStore } from "@/store";
import { isEdgePreview } from "@/edge-preview";
import { mediaBufferWindow } from "@/util/media-buffer";
import { mediaSourceKey } from "@/util/media-access";
import { getSearchEnabled } from "@/util/backend-status";
import { useGrants } from "../composables/grants";
import type { MediaLoadingState } from "@/util/media-loading-state";
import {
	createPlayerStateWriter,
	type MediaPlayer,
	type MediaPlayerError,
	type MediaPlayerWithAudioBoost,
	type MediaPlayerWithCaptions,
	type MediaPlayerWithPlaybackRate,
	type MediaPlayerWithQuality,
	useCaptions,
	useMediaPlayer,
	usePlaybackRate,
	useQualities,
	useVolume,
} from "../composables";
import MediaLoadingNotice from "./MediaLoadingNotice.vue";
import { pictureInPictureActive, togglePictureInPicture } from "@/util/picture-in-picture";

const props = defineProps({
	source: {
		type: Object as PropType<QueueItem | null>,
		validator: (source: QueueItem | null) => {
			return !source || ALL_VIDEO_SERVICES.includes(source.service);
		},
	},
	detailsOpen: { type: Boolean, default: false },
	playbackBlocked: { type: Boolean, default: false },
	seekingPlayback: { type: Boolean, default: false },
	preparationFailed: { type: Boolean, default: false },
	preparingPlayback: { type: Boolean, default: false },
	waitingForPreparedPlayback: { type: Boolean, default: false },
	canKeepRoom: { type: Boolean, default: false },
});

const emit = defineEmits<{
	"apiready": [];
	"playing": [];
	"paused": [];
	"ready": [];
	"buffering": [];
	"error": [];
	"loading-state": [state: MediaLoadingState];
	"end": [];
	"retry": [];
	"quick-add": [value: string];
	"open-emby": [];
	"copy-invite": [];
	"unblock-playback": [];
	"show-stats": [];
	"replay-last": [item: QueueItem];
	"keep-room": [];
	"open-post-watch-notes": [];
	"playback-error-change": [active: boolean];
}>();

const YoutubePlayer = defineAsyncComponent(() => import("./YoutubePlayer.vue"));
const VimeoPlayer = defineAsyncComponent(() => import("./VimeoPlayer.vue"));
const BilibiliPlayer = defineAsyncComponent(() => import("./BilibiliPlayer.vue"));
const HlsPlayer = defineAsyncComponent(() => import("./HlsPlayer.vue"));
const DashPlayer = defineAsyncComponent(() => import("./DashPlayer.vue"));
const DirectPlayer = defineAsyncComponent(() => import("./DirectPlayer.vue"));
const PeertubePlayer = defineAsyncComponent(() => import("./PeertubePlayer.vue"));

const settingsStore = useSettingsStore();
const roomStore = useRoomStore();
const usersStore = useUsersStore();
const appStore = useAppStore();
const { t } = useI18n();
const granted = useGrants();
const canAddVideo = computed(() => granted("manage-queue.add"));
const canKeepPostWatchRoom = computed(
	() => !isEdgePreview && roomStore.isTemporary && props.canKeepRoom,
);
const canLeavePostWatchNote = computed(
	() => !isEdgePreview && !roomStore.isTemporary && granted("configure-room.set-notes"),
);
const hasPostWatchActions = computed(
	() => canAddVideo.value || canKeepPostWatchRoom.value || canLeavePostWatchNote.value,
);
let activeSourceSnapshot: QueueItem | null = props.source?.id ? { ...props.source } : null;
let playedCurrentSource = false;
let endedCurrentSource: QueueItem | null = null;
const lastFinishedSource = ref<QueueItem | null>(null);
const postWatchMeta = computed(() => {
	const item = lastFinishedSource.value;
	if (!item) {
		return null;
	}
	const label = mediaLabel(item);
	const details = nowPlayingDetails(item);
	const title = label?.title || item.title || item.id;
	const episode = details.episode
		? t(details.season ? "player.season-episode" : "player.episode", {
				episode: details.episode,
				season: details.season ?? "",
			})
		: null;
	return { item, title, episode };
});
const viewerCount = computed(() => Math.max(1, usersStore.users.size));
const quickAddInput = ref("");
const quickAddPlaceholder = ref(
	isEdgePreview ? "edge-preview.add-placeholder" : "add-preview.placeholder-no-search",
);
watch(
	() => !props.source && canAddVideo.value,
	async visible => {
		if (visible && !isEdgePreview && (await getSearchEnabled())) {
			quickAddPlaceholder.value = "video.zero-state-placeholder";
		}
	},
	{ immediate: true },
);
const inviteCopied = ref(false);
let inviteCopiedTimer: ReturnType<typeof setTimeout> | null = null;

function submitQuickAdd() {
	const value = quickAddInput.value.trim();
	if (!value) {
		return;
	}
	emit("quick-add", value);
	quickAddInput.value = "";
}

function onCopyInviteClick() {
	emit("copy-invite");
	inviteCopied.value = true;
	if (inviteCopiedTimer) {
		clearTimeout(inviteCopiedTimer);
	}
	inviteCopiedTimer = setTimeout(() => {
		inviteCopied.value = false;
	}, 2000);
}

onBeforeUnmount(() => {
	if (inviteCopiedTimer) {
		clearTimeout(inviteCopiedTimer);
	}
});

const player: Ref<MediaPlayer | null> = ref(null);

/** Leaves the floating window from the placeholder the room shows while it is up. */
async function exitPictureInPicture() {
	await togglePictureInPicture(player.value?.getVideoElement?.() ?? null);
}

const sourceKey = computed(() => mediaSourceKey(props.source));
const usesNativeVideo = computed(() => {
	const source = props.source;
	return (
		!!source &&
		(["direct", "googledrive", "dash", "hls", "reddit", "tubi", "pluto"].includes(
			source.service,
		) ||
			(source.service === "odysee" &&
				["video/mp4", "application/vnd.apple.mpegurl", "application/x-mpegURL"].some(mime =>
					source.mime?.includes(mime),
				)))
	);
});
const loadingState = ref<MediaLoadingState>({
	phase: "preparing",
	currentTime: null,
	bufferAhead: null,
});
const loadingAttempt = ref(0);
const loadingNoticeState = computed<MediaLoadingState>(() =>
	props.seekingPlayback
		? { ...loadingState.value, phase: "seeking" }
		: props.preparationFailed || props.waitingForPreparedPlayback
			? { ...loadingState.value, phase: loadingState.value.phase ?? "waiting-frame" }
			: loadingState.value,
);
const showLoadingNotice = computed(
	() =>
		!!props.source?.id &&
		(usesNativeVideo.value ||
			["youtube", "vimeo", "peertube", "bilibili"].includes(props.source.service)) &&
		loadingNoticeState.value.phase !== null &&
		!props.playbackBlocked &&
		!showPlaybackError.value,
);

function onLoadingState(state: MediaLoadingState) {
	loadingState.value = state;
	emit("loading-state", state);
	maybeResumeFromBuffering();
}

function embeddedPlayerReady() {
	if (!usesNativeVideo.value) {
		loadingState.value = { phase: null, currentTime: null, bufferAhead: null };
	}
}

const controls = useMediaPlayer();

function implementsCaptions(p: MediaPlayer | null): p is MediaPlayerWithCaptions {
	return !!p && p.isCaptionsSupported();
}

function implementsQualities(p: MediaPlayer | null): p is MediaPlayerWithQuality {
	return !!p && p.isQualitySupported();
}

function implementsPlaybackRate(p: MediaPlayer | null): p is MediaPlayerWithPlaybackRate {
	return !!p && p.getAvailablePlaybackRates().length > 1;
}

function implementsAudioBoost(p: MediaPlayer | null): p is MediaPlayerWithAudioBoost {
	return !!p && "setAudioBoost" in p;
}

function isCaptionsSupported() {
	if (!controls.checkForPlayer(player.value)) {
		return false;
	}
	return implementsCaptions(player.value);
}

function isQualitySupported() {
	if (!controls.checkForPlayer(player.value)) {
		return false;
	}
	return implementsQualities(player.value);
}

const volume = useVolume();
const captions = useCaptions();
const qualities = useQualities();
const playerState = createPlayerStateWriter();
watch(
	() => settingsStore.audioBoost,
	v => {
		if (player.value && implementsAudioBoost(player.value)) {
			player.value.setAudioBoost(v);
		}
	},
);
watch(
	() => settingsStore.audioEqPreset,
	v => {
		if (player.value && implementsAudioBoost(player.value)) {
			player.value.setAudioEq(v);
		}
	},
);
// Ducking multiplies the user's volume instead of overwriting it, so voice can lower the video
// without the slider jumping. A preparation round silences it the same way: the opening must
// not be audible before the room starts.
const effectiveVolume = computed(
	() => volume.volume.value * volume.duckFactor.value * volume.preparationFactor.value,
);
watch(effectiveVolume, v => {
	if (player.value) {
		player.value.setVolume(v);
	}
});
watch(player, v => {
	console.debug("Player changed", v);
	// note that we have to wait for the player's api to be ready before we can call any methods on it
	controls.setPlayer(v);
	if (!v) {
		captions.reportState({ supported: false });
		qualities.isQualitySupported.value = false;
		qualities.isAutoQualitySupported.value = false;
		playbackRate.resetRates();
	}
});
function applyCaptionsEnabled(enabled: boolean) {
	if (player.value && implementsCaptions(player.value)) {
		console.debug("Setting captions enabled", enabled);
		player.value.setCaptionsEnabled(enabled);
		captions.reportState({ tracks: player.value.getCaptionsTracks() });
	}
}
function applyCaptionsTrack(track: number) {
	if (track >= 0 && player.value && implementsCaptions(player.value)) {
		player.value.setCaptionsTrack(track);
		captions.reportState({ tracks: player.value.getCaptionsTracks() });
	}
}
const unbindCaptionsCommands = captions.bindCommands({
	setEnabled: applyCaptionsEnabled,
	setTrack: applyCaptionsTrack,
});
// Keep direct caption ref writes working for legacy callers/tests while preventing player-reported
// state updates from echoing back into the active player.
watch(
	captions.isCaptionsEnabled,
	v => {
		if (captions.isReportingState()) {
			return;
		}
		applyCaptionsEnabled(v);
	},
	{ flush: "sync" },
);
watch(
	captions.currentTrack,
	v => {
		if (captions.isReportingState()) {
			return;
		}
		if (captions.isCaptionsEnabled.value && v !== null && v >= 0) {
			applyCaptionsTrack(v);
		}
	},
	{ flush: "sync" },
);
watch(qualities.currentVideoTrack, v => {
	if (player.value && implementsQualities(player.value) && v !== null) {
		player.value.setVideoTrack(v);
	}
});
const playbackRate = usePlaybackRate();
watch(playbackRate.playbackRate, v => {
	if (player.value && implementsPlaybackRate(player.value)) {
		player.value.setPlaybackRate(v);
	}
});
watchEffect(() => {
	playbackRate.setRoomRate(roomStore.playbackSpeed);
});
// Clear error state when source changes; capture post-watch curtain when a played video ends into an empty queue.
watch(
	sourceKey,
	() => {
		playerState.clearErrorStatus();
		currentPlaybackError.value = null;
		onLoadingState({ phase: "preparing", currentTime: null, bufferAhead: null });
		playerState.resetBuffer();
		if (!props.source?.id) {
			playerState.setStatus(PlayerStatus.none);
			if (
				(endedCurrentSource || (playedCurrentSource && activeSourceSnapshot)) &&
				roomStore.queue.length === 0
			) {
				lastFinishedSource.value = endedCurrentSource ?? activeSourceSnapshot;
			}
			activeSourceSnapshot = null;
			playedCurrentSource = false;
			endedCurrentSource = null;
		} else {
			activeSourceSnapshot = { ...props.source };
			playedCurrentSource = false;
			endedCurrentSource = null;
			lastFinishedSource.value = null;
		}
	},
	{ flush: "sync" },
);
watch(
	() => props.source,
	next => {
		if (next?.id) {
			activeSourceSnapshot = { ...next };
			lastFinishedSource.value = null;
		}
	},
	{ flush: "sync", deep: true },
);
watch(
	() => roomStore.name,
	() => {
		lastFinishedSource.value = null;
		activeSourceSnapshot = props.source?.id ? { ...props.source } : null;
		playedCurrentSource = false;
		endedCurrentSource = null;
	},
);
// player events re-emitted or data stored
async function onApiReady() {
	// mounted may emit before Vue assigns the template ref. The same component may also
	// emit again after a source/manifest change, so waiting for a new ref would deadlock.
	const keyAtCall = sourceKey.value;
	await nextTick();
	if (!player.value || sourceKey.value !== keyAtCall) {
		return;
	}

	controls.markApiReady();
	captions.reportState({
		supported: isCaptionsSupported(),
		...(implementsCaptions(player.value) ? { tracks: player.value.getCaptionsTracks() } : {}),
	});
	qualities.isQualitySupported.value = isQualitySupported();
	if (player.value) {
		player.value.setVolume(effectiveVolume.value);
		if (implementsAudioBoost(player.value)) {
			player.value.setAudioBoost(settingsStore.audioBoost);
			player.value.setAudioEq(settingsStore.audioEqPreset);
		}
	}
	if (implementsQualities(player.value)) {
		qualities.videoTracks.value = player.value.getVideoTracks();
		qualities.isAutoQualitySupported.value = player.value.isAutoQualitySupported();
	}
	if (implementsPlaybackRate(player.value)) {
		playbackRate.reportAvailableRates(player.value.getAvailablePlaybackRates());
		player.value.setPlaybackRate(playbackRate.playbackRate.value);
	}
	emit("apiready");
}

const BUFFER_RESUME_MIN_SECONDS = 1.5;

/**
 * When a native `<video>` is already marked `buffering` while the room is playing or held by
 * the buffer gate, a stale `loadeddata` / `seeked` at `HAVE_CURRENT_DATA` with almost zero
 * buffered runway must NOT prematurely report `ready` and release the gate back into a stall.
 */
function hasEnoughBufferToLeaveBuffering(): boolean {
	if (
		!usesNativeVideo.value ||
		appStore.playerStatus !== PlayerStatus.buffering ||
		(!roomStore.isPlaying && !roomStore.bufferingGateHeld)
	) {
		return true;
	}
	const media = player.value?.getVideoElement?.();
	if (!media || media.ended) {
		return true;
	}
	if (media.readyState < 2) {
		return false;
	}
	const win = mediaBufferWindow(media);
	if (win.ahead === null) {
		return true;
	}
	const remaining =
		Number.isFinite(media.duration) && media.duration > 0
			? Math.max(0, media.duration - media.currentTime)
			: Number.POSITIVE_INFINITY;
	if (remaining <= BUFFER_RESUME_MIN_SECONDS + 0.5) {
		return true;
	}
	return media.readyState >= 3 && win.ahead >= BUFFER_RESUME_MIN_SECONDS;
}

function maybeResumeFromBuffering() {
	if (
		appStore.playerStatus !== PlayerStatus.buffering ||
		(!roomStore.isPlaying && !roomStore.bufferingGateHeld) ||
		player.value?.isSeeking?.() ||
		player.value?.isRecovering?.()
	) {
		return;
	}
	if (hasEnoughBufferToLeaveBuffering()) {
		onReady();
	}
}

function onReady() {
	embeddedPlayerReady();
	currentPlaybackError.value = null;
	if (hasEnoughBufferToLeaveBuffering()) {
		playerState.setStatus(PlayerStatus.ready);
	}
	emit("ready");
}

function hackReadyEdgeCase() {
	if (props.source && props.source.service === "youtube") {
		embeddedPlayerReady();
		playerState.setStatus(PlayerStatus.ready);
	}
}

function onPlaying() {
	embeddedPlayerReady();
	currentPlaybackError.value = null;
	playedCurrentSource = true;
	playerState.setStatus(PlayerStatus.ready);
	controls.playing.value = true;
	emit("playing");
}

function onPaused() {
	hackReadyEdgeCase();
	controls.playing.value = false;
	emit("paused");
}

function onEnd() {
	playedCurrentSource = true;
	if (props.source?.id) {
		endedCurrentSource = { ...props.source };
	}
	controls.playing.value = false;
	emit("end");
}

function onBuffering() {
	if (!usesNativeVideo.value) {
		loadingState.value = { phase: "buffering", currentTime: null, bufferAhead: null };
	}
	currentPlaybackError.value = null;
	// Ignore paused buffering only when the room itself is intentionally paused (not playing
	// and not held by the buffer gate). During a seek-hold, recovery reload, or buffer-gate
	// pause, the `<video>` element is temporarily paused while genuinely waiting for media data.
	const media = player.value?.getVideoElement?.();
	if (
		!media?.paused ||
		roomStore.isPlaying ||
		roomStore.bufferingGateHeld ||
		appStore.playerStatus === PlayerStatus.error
	) {
		playerState.setStatus(PlayerStatus.buffering);
	}
	emit("buffering");
}

const currentPlaybackError = ref<MediaPlayerError | null>(null);
const showPlaybackError = computed(() => {
	return appStore.playerStatus === PlayerStatus.error;
});

watch(
	showPlaybackError,
	active => {
		emit("playback-error-change", active);
	},
	{ immediate: true },
);
const playbackErrorMessageKey = computed(() => {
	const error = currentPlaybackError.value;
	if (!error) {
		return "unknown";
	}
	// An unreachable source fails with the same media error code as an unplayable format, so the
	// player reports which one it confirmed and the copy follows.
	if (error.type === "unsupported" && error.sourceUnreachable) {
		return "unsupported-unreachable";
	}
	return error.type;
});

function onError(errorType?: MediaPlayerError) {
	currentPlaybackError.value = errorType ?? { type: "unknown" };
	playerState.setStatus(PlayerStatus.error);
	emit("error");
}

async function retryLocalMedia() {
	const currentPlayer = player.value;
	if (!currentPlayer?.retry) {
		return;
	}
	loadingAttempt.value++;
	onLoadingState({ phase: "preparing", currentTime: null, bufferAhead: null });
	emit("retry");
	playerState.resetBuffer();
	onBuffering();
	try {
		await currentPlayer.retry();
	} catch {
		if (currentPlayer === player.value) {
			onError({ type: "unknown" });
		}
	}
}

function onBufferProgress(percent: number) {
	playerState.setBufferProgress(percent);
}

function onDuration(duration: number) {
	playerState.setDuration(duration);
}

function onBufferSpans(spans: TimeRanges) {
	playerState.setBufferSpans(spans);
	maybeResumeFromBuffering();
}

onBeforeUnmount(() => {
	unbindCaptionsCommands();
	if (controls.player.value === player.value) {
		controls.setPlayer(null);
		controls.playing.value = false;
	}
});
</script>

<style lang="scss" scoped>
/* Covers the whole picture: the frame the viewer is looking at is the only thing that
   explains why nothing is playing, so the explanation belongs on top of it. */
.playback-blocked {
	position: absolute;
	inset: 0;
	z-index: 2;
	display: flex;
	align-items: center;
	justify-content: center;
	padding: 16px;
	background: color-mix(in srgb, var(--ink) 55%, transparent);
	cursor: pointer;
	text-align: center;
}

.playback-blocked-card {
	display: flex;
	max-width: 380px;
	flex-direction: column;
	align-items: center;
	gap: 10px;
	padding: 22px 26px;
	border: 1px solid var(--line);
	border-radius: 14px;
	background: color-mix(in srgb, var(--card) 92%, transparent);
	box-shadow: 0 18px 40px rgb(0 0 0 / 45%);
	color: var(--foreground);
}

.playback-blocked-title {
	margin: 0;
	font-size: 1.05rem;
	font-weight: 600;
}

.playback-blocked-text {
	margin: 0;
	color: var(--muted-foreground);
	font-size: 0.86rem;
	line-height: 1.5;
}

.no-video {
	display: flex;
	height: 100%;
	align-items: center;
	flex-direction: column;
	justify-content: safe center;
	overflow-y: auto;

	padding: 16px;
	background: var(--card);
	color: var(--muted-foreground);
	text-align: center;
	border-radius: inherit;
}

.player {
	width: 100%;
	height: 100%;
	position: relative;
}

/*
 * Covers the picture while the browser plays it in its own window: Firefox draws both, which
 * leaves a second, smaller copy in the room. Opaque on purpose — the video underneath keeps
 * playing for the floating window, it just must not be seen twice.
 */
.pip-placeholder {
	position: absolute;
	inset: 0;
	/* Above the player and its enhancement canvas, below the playback-error alert (1). */
	z-index: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 8px;
	background: var(--card);
	color: var(--muted-foreground);
	text-align: center;
	padding: 16px;

	p {
		margin: 0;
	}
}

.playback-error {
	color: var(--foreground);
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	display: flex;
	align-items: center;
	justify-content: center;
	border: none;
	border-radius: inherit;
	background-color: var(--background);
	z-index: 1;
	padding: 24px 24px max(24px, var(--player-controls-height, 0px));
	text-align: center;

	:deep(> div) {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
	}
}

.playback-error-text {
	width: min(560px, 100%);
	margin: 0 auto;
	display: flex;
	flex-direction: column;
	align-items: center;
	text-align: center;
}

.playback-error-title {
	margin: 0 0 10px;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 8px;
	font-size: 1.05rem;
	font-weight: 600;
	line-height: 1.4;
}

.playback-error-message {
	margin: 0;
	max-width: 48ch;
	color: var(--muted-foreground);
	font-size: 0.9rem;
	line-height: 1.6;
}

.playback-error-detail {
	margin: 12px 0 0;
	max-width: 48ch;
	color: var(--muted-foreground);
	font-size: 0.84rem;
}

.playback-error-retry {
	margin-top: 20px;
	display: flex;
	flex-direction: column;
	align-items: center;

	p {
		margin: 10px 0 0;
		font-size: 0.84rem;
		color: var(--muted-foreground);
	}
}

.zero-stage-card {
	display: flex;
	flex-direction: column;
	align-items: center;
	width: min(520px, calc(100% - 32px));
	padding: 32px 28px;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: color-mix(in srgb, var(--card) 86%, transparent);
	backdrop-filter: blur(12px);
	box-shadow: var(--surface-highlight), var(--shadow-panel);
	text-align: center;
}

.zero-stage-icon {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 52px;
	height: 52px;
	margin-bottom: 16px;
	border: 1px solid var(--line);
	border-radius: var(--r-lg);
	background: color-mix(in srgb, var(--foreground) 5%, transparent);
	color: var(--foreground);
}

.zero-stage-title {
	margin: 0;
	font-size: 1.2rem;
	font-weight: 600;
	letter-spacing: -0.015em;
	line-height: 1.35;
	color: var(--foreground);
}

.zero-stage-subtitle {
	margin: 8px 0 0;
	max-width: 420px;
	color: var(--muted-foreground);
	font-size: 0.875rem;
	line-height: 1.65;
}

.zero-stage-form {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	margin-top: 18px;
}

.zero-stage-input {
	flex: 1 1 auto;
	min-width: 0;
	height: 38px;
	padding: 0 12px;
	border: 1px solid var(--line-strong);
	border-radius: 10px;
	background: var(--surface-2, var(--surface));
	color: var(--foreground);
	font: inherit;
	font-size: 0.875rem;
	outline: none;
	transition: border-color 0.15s ease;

	&::placeholder {
		color: var(--muted-foreground);
	}

	&:focus {
		border-color: var(--primary);
	}
}

.zero-stage-submit {
	height: 38px;
	border-radius: 10px;
	text-transform: none;
	font-weight: 600;
}

.zero-stage-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
	margin-top: 14px;
}

.zero-stage-btn {
	border-radius: 10px;
	text-transform: none;
}

.post-watch-card {
	border-color: var(--line-strong);
	background:
		radial-gradient(
			circle at 50% 0%,
			color-mix(in srgb, var(--signal) 7%, transparent),
			transparent 62%
		),
		color-mix(in srgb, var(--card) 88%, transparent);
}

.post-watch-eyebrow-row {
	display: inline-flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: center;
	gap: 8px;
	margin-bottom: 10px;
}

.post-watch-eyebrow {
	color: var(--muted-foreground);
	font-size: 0.76rem;
	font-weight: 500;
	letter-spacing: 0.06em;
}

.post-watch-badge {
	padding: 2px 8px;
	border: 1px solid var(--line);
	border-radius: 999px;
	background: color-mix(in srgb, var(--foreground) 6%, transparent);
	color: var(--foreground);
	font-size: 0.72rem;
	font-weight: 500;
}

.post-watch-title {
	max-width: 100%;
	overflow-wrap: anywhere;
	text-wrap: balance;
}

.post-watch-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: center;
	gap: 8px;
	margin-top: 16px;
}

.post-watch-form {
	margin-top: 16px;
	padding-top: 14px;
	border-top: 1px solid var(--line);
}

.post-watch-secondary-actions {
	margin-top: 10px;
}

@media (max-width: 520px) {
	.no-video {
		padding: 48px 12px 16px;
	}

	.zero-stage-card {
		width: 100%;
		padding: 18px 16px;
	}

	.zero-stage-form {
		flex-direction: column;
		align-items: stretch;
	}

	.zero-stage-input,
	.zero-stage-submit {
		height: 40px;
		min-height: 40px;
	}

	.zero-stage-btn {
		min-height: 40px;
	}
}

@media (max-height: 540px) {
	.no-video {
		padding: 10px 14px;
	}

	.zero-stage-card {
		padding: 14px 16px;
	}

	.zero-stage-icon {
		display: none;
	}

	.zero-stage-title {
		font-size: 1.05rem;
	}

	.zero-stage-subtitle {
		margin-top: 4px;
		font-size: 0.8rem;
		line-height: 1.35;
	}

	.post-watch-eyebrow-row {
		margin-bottom: 6px;
	}

	.post-watch-actions,
	.zero-stage-form {
		margin-top: 10px;
	}

	.post-watch-form {
		margin-top: 10px;
		padding-top: 10px;
	}

	.zero-stage-actions,
	.post-watch-secondary-actions {
		margin-top: 8px;
	}
}
</style>
