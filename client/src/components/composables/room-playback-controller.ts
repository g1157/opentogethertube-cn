import { computed, nextTick, onMounted, onUnmounted, provide, ref, watch, type Ref } from "vue";
import clamp from "lodash/clamp";
import type { PermissionName } from "ott-common/permissions";
import type { ServerMessageSync } from "ott-common/models/messages";
import { PlayerStatus } from "ott-common/models/types";
import type { QueueItem } from "ott-common/models/video";
import { calculateCurrentPosition } from "ott-common/timestamp";
import type { Store } from "vuex";
import type { OttRoomConnection } from "@/plugins/connection";
import type { FullOTTStoreState } from "@/store";
import type { RoomApi } from "@/util/roomapi";
import { mediaSourceKey } from "@/util/media-access";
import { mediaBufferWindow } from "@/util/media-buffer";
import type { MediaLoadingState } from "@/util/media-loading-state";
import {
	createPlaybackPreparation,
	preparationSilenceFactor,
	type PlaybackPreparationState,
} from "@/util/playback-preparation";
import { createPlaybackSync } from "@/util/playback-sync";
import { createPlaybackQuality, sendPlaybackQualityReport } from "@/util/playback-quality";
import { collectPlaybackDiagnostics } from "@/util/playback-diagnostics";
import {
	getRttEstimateMs,
	getServerClockOffsetMs,
	isServerClockUncertain,
} from "@/util/connection-latency";
import { canStartPreparedLocally, preparedStartDelayMs } from "@/util/prepared-start";
import { PlaybackWaitsKey, syncMetrics } from "@/util/playback-sync-diagnostics";
import { installMediaSession } from "@/util/media-session";
import { createNextMediaPrefetch } from "@/util/next-media-prefetch";
import { PlayerActionsKey } from "@/util/player-actions";
import { isUsableDuration, resolveVideoLength } from "@/util/video-length";
import { useRoomClock } from "./room-clock";
import type {
	MediaPlayerV2,
	MediaPlayerWithPlaybackRate,
	MediaPlayerWithQuality,
} from "./media-player";
import { createPlayerStateWriter } from "./player-state-writer";

/** The clock ticks at 4 Hz; a play() self-heal needs at most one attempt per second. */
const PLAYBACK_SELF_HEAL_INTERVAL_MS = 1000;
/**
 * The confirming sync is one round trip behind the scheduled start. A start the room never
 * confirms was not going to happen (someone paused, sought, skipped or replaced the round).
 */
const PREPARED_START_CONFIRM_MS = 3000;

export interface UseRoomPlaybackControllerOptions {
	store: Store<FullOTTStoreState>;
	connection: OttRoomConnection;
	roomapi: RoomApi;
	granted: (permission: PermissionName) => boolean;
	hasRoomSync: Ref<boolean>;
	currentSource: Readonly<Ref<QueueItem | null>>;
	player: MediaPlayerV2;
	volume: { preparationFactor: Ref<number> };
	statsVideoElement: Readonly<Ref<HTMLVideoElement | undefined>>;
	setVideoControlsVisibility: (visible: boolean) => void;
	activateVideoControls: () => void;
	rewriteUrlToRoomName: () => void;
}

/**
 * Single room-scoped playback coordinator uniting first-frame preparation, scheduled local
 * start, drift/rate-bend sync, playback quality/diagnostics telemetry, MediaSession, and
 * next-episode prefetching.
 */
export function useRoomPlaybackController(options: UseRoomPlaybackControllerOptions) {
	const {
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
	} = options;
	const playerState = createPlayerStateWriter(store);

	let disposed = false;
	let playbackApplication = 0;
	let lastPlaybackSelfHealAt = 0;
	let diagnosticsTimer: ReturnType<typeof setInterval> | null = null;
	let lastDiagnosticsSample: { at: number; bufferAhead: number | null } | null = null;
	let localSeekTimer: ReturnType<typeof setTimeout> | undefined;
	let playbackStatusUnsub: (() => void) | null = null;
	let handledSeekId: number | undefined;
	let syncedMediaKey: string | undefined;
	const mediaKey = computed(() => mediaSourceKey(currentSource.value));
	let mediaFrameVersion = 0;

	const mediaPlaybackBlocked = ref(false);
	const mediaEnded = ref(false);
	const pendingLocalSeek = ref(false);
	const pendingSeekTarget = ref<number | null>(null);
	const localPlaying = ref(false);
	const localMediaState = ref<MediaLoadingState | null>(null);
	const playbackPreparationState = ref<PlaybackPreparationState>({
		phase: "idle",
		active: false,
		priming: false,
		failed: false,
	});
	const locallyStartedRound = ref<string | null>(null);
	const localStartIsActive = computed(
		() =>
			locallyStartedRound.value !== null &&
			locallyStartedRound.value === store.state.room.playbackPreparation?.id &&
			!store.state.room.isPlaying,
	);

	const waitingForPreparedPlayback = computed(
		() =>
			hasRoomSync.value &&
			!!store.state.room.playbackPreparation &&
			!store.state.room.isPlaying &&
			!localStartIsActive.value &&
			(!playbackPreparationState.value.active ||
				playbackPreparationState.value.phase === "waiting-ack"),
	);
	const playerHasPicture = computed(() => {
		const loading = localMediaState.value;
		return loading !== null
			? loading.phase === null
			: store.state.playerStatus === PlayerStatus.ready;
	});
	const shouldJoinPlayback = computed(
		() =>
			hasRoomSync.value &&
			connection.connected.value &&
			store.state.room.isPlaying &&
			!!currentSource.value?.id &&
			player.apiReady.value &&
			store.state.playerStatus !== PlayerStatus.error &&
			!localPlaying.value &&
			!pendingLocalSeek.value &&
			!mediaEnded.value &&
			(mediaPlaybackBlocked.value ||
				(playerHasPicture.value &&
					!playbackPreparationState.value.active &&
					!playbackPreparationState.value.priming &&
					!waitingForPreparedPlayback.value)),
	);
	const needsLocalPlayback = computed(
		() => mediaPlaybackBlocked.value || shouldJoinPlayback.value,
	);
	const showStartRoundPrompt = computed(
		() =>
			hasRoomSync.value &&
			!store.state.room.isPlaying &&
			granted("playback.play-pause") &&
			store.state.room.playbackPreparation?.fallback === "none",
	);

	function startPreparedRound() {
		if (!connection.connected.value) {
			return;
		}
		roomapi.play();
	}

	function seekBounds() {
		const video = currentSource.value;
		if (!video) {
			return null;
		}
		const length = resolveVideoLength(video.length, store.state.playerDuration);
		if (length === null) {
			return null;
		}
		const start = 0;
		const end = Math.min(length, video.endAt ?? length);
		return end > start ? { start, end } : null;
	}

	function roomPosition() {
		if (!currentSource.value?.id) {
			return 0;
		}
		return store.state.room.isPlaying
			? calculateCurrentPosition(
					store.state.room.playbackStartTime,
					new Date(),
					store.state.room.playbackPosition,
					store.state.room.playbackSpeed,
				)
			: store.state.room.playbackPosition;
	}

	provide(PlayerActionsKey, {
		playbackBlocked: needsLocalPlayback,
		togglePlayback,
		seek: requestRoomSeek,
	});

	function missingSourceDuration() {
		if (
			!store.state.room.playbackPreparation ||
			isUsableDuration(currentSource.value?.length)
		) {
			return undefined;
		}
		const measured = resolveVideoLength(
			statsVideoElement.value?.duration,
			store.state.playerDuration,
		);
		return measured !== null && measured <= 7 * 24 * 60 * 60 ? measured : undefined;
	}

	const playbackPreparation = createPlaybackPreparation({
		getState: () => ({
			preparation: hasRoomSync.value ? store.state.room.playbackPreparation : null,
			clientId: store.state.users.you.id,
			source: currentSource.value?.id ? currentSource.value : null,
			durationSeconds: missingSourceDuration(),
			player: player.player.value,
			connected: connection.connected.value,
			roomPlaying: store.state.room.isPlaying,
			ready: player.apiReady.value,
			playing: localPlaying.value,
			blocked: mediaPlaybackBlocked.value,
			error: store.state.playerStatus === PlayerStatus.error,
			seeking: player.isSeeking(),
			recovering: player.isRecovering(),
			loading: localMediaState.value,
			frameVersion: mediaFrameVersion,
			visible: !document.hidden,
		}),
		getPosition: () => player.getPosition(),
		setPosition: position => player.setPosition(position),
		pause: () => player.pause(),
		sendReady: playbackPrepared => {
			const rttMs = getRttEstimateMs();
			connection.send({
				action: "status",
				status: PlayerStatus.ready,
				playbackPrepared: {
					...playbackPrepared,
					...(rttMs !== null ? { rttMs: Math.ceil(rttMs) } : {}),
				},
			});
		},
		sendFailed: (preparationId, reason) =>
			connection.send({
				action: "status",
				status: PlayerStatus.ready,
				playbackPrepared: {
					id: preparationId,
					position: 0,
					failed: true,
					reason: reason.slice(0, 200),
				},
			}),
		onChange: state => {
			playbackPreparationState.value = state;
		},
		onError: error => console.warn("Could not prepare the saved playback position", error),
	});

	watch(
		[
			() => store.state.room.playbackPreparation,
			() => store.state.room.isPlaying,
			() => store.state.users.you.id,
			() => store.state.playerStatus,
			hasRoomSync,
			connection.connected,
			player.apiReady,
			mediaPlaybackBlocked,
			localMediaState,
		],
		() => void playbackPreparation.tick(),
		{ flush: "post" },
	);
	watch(
		() => playbackPreparationState.value.priming,
		() => void applyIsPlaying(),
		{ flush: "post" },
	);

	// Local scheduled start for multi-viewer prepared rounds.
	let firedRoundId: string | null = null;
	let preparedStartTimer: ReturnType<typeof setTimeout> | null = null;
	let preparedStartRevokeTimer: ReturnType<typeof setTimeout> | null = null;

	const preparationSilence = computed(() =>
		localStartIsActive.value || store.state.room.isPlaying
			? 1
			: preparationSilenceFactor(playbackPreparationState.value, store.state.room.isPlaying),
	);
	watch(
		preparationSilence,
		silence => {
			volume.preparationFactor.value = silence;
		},
		{ immediate: true, flush: "sync" },
	);

	function clearPreparedStartTimers() {
		if (preparedStartTimer !== null) {
			clearTimeout(preparedStartTimer);
			preparedStartTimer = null;
		}
		if (preparedStartRevokeTimer !== null) {
			clearTimeout(preparedStartRevokeTimer);
			preparedStartRevokeTimer = null;
		}
	}

	function revokePreparedStart() {
		clearPreparedStartTimers();
		if (locallyStartedRound.value === null) {
			return;
		}
		locallyStartedRound.value = null;
		void applyIsPlaying();
	}

	function firePreparedStart(roundId: string) {
		preparedStartTimer = null;
		if (
			disposed ||
			store.state.room.isPlaying ||
			!connection.connected.value ||
			document.hidden
		) {
			return;
		}
		if (store.state.room.playbackPreparation?.id !== roundId) {
			return;
		}
		if (
			playbackPreparationState.value.phase !== "waiting-ack" ||
			getServerClockOffsetMs() === null
		) {
			return;
		}
		firedRoundId = roundId;
		locallyStartedRound.value = roundId;
		void applyIsPlaying().then(applied => {
			if (!applied && !disposed && locallyStartedRound.value === roundId) {
				revokePreparedStart();
			}
		});
		preparedStartRevokeTimer = setTimeout(() => {
			preparedStartRevokeTimer = null;
			if (!store.state.room.isPlaying) {
				revokePreparedStart();
			}
		}, PREPARED_START_CONFIRM_MS);
	}

	function reconcilePreparedStart() {
		if (disposed) {
			return;
		}
		const preparation = store.state.room.playbackPreparation;
		if (store.state.room.isPlaying) {
			clearPreparedStartTimers();
			locallyStartedRound.value = null;
			return;
		}
		if (locallyStartedRound.value !== null) {
			if (
				locallyStartedRound.value !== preparation?.id ||
				playbackPreparationState.value.phase !== "waiting-ack"
			) {
				revokePreparedStart();
			}
			return;
		}
		if (preparedStartTimer !== null) {
			clearTimeout(preparedStartTimer);
			preparedStartTimer = null;
		}
		if (preparation && preparation.id === firedRoundId) {
			return;
		}
		const startAt = preparation?.startAt ?? null;
		const offsetMs = getServerClockOffsetMs();
		if (!canStartPreparedLocally(playbackPreparationState.value.phase, startAt, offsetMs)) {
			return;
		}
		const roundId = preparation!.id;
		const delay = preparedStartDelayMs(startAt as number, offsetMs as number);
		preparedStartTimer = setTimeout(() => firePreparedStart(roundId), delay);
	}

	watch(
		[
			() => store.state.room.playbackPreparation,
			() => store.state.room.isPlaying,
			() => playbackPreparationState.value.phase,
		],
		() => reconcilePreparedStart(),
		{ flush: "post" },
	);

	function localBufferAhead() {
		const video = statsVideoElement.value;
		return video
			? mediaBufferWindow(video).ahead
			: (localMediaState.value?.bufferAhead ?? null);
	}

	const playbackSync = createPlaybackSync({
		getState: () => ({
			// A new metadata object must not trigger a cold seek on the next clock tick.
			source: currentSource.value?.id ? mediaKey.value : null,
			player: player.player.value,
			ready:
				player.apiReady.value &&
				!playbackPreparationState.value.active &&
				!isServerClockUncertain(),
			error: store.state.playerStatus === PlayerStatus.error,
			blocked: mediaPlaybackBlocked.value,
			seeking: player.isSeeking(),
			recovering: player.isRecovering(),
			buffering: store.state.playerStatus === PlayerStatus.buffering,
			bufferAhead: localBufferAhead(),
			live: currentSource.value?.isLive === true,
			playing: store.state.room.isPlaying,
			temporarySpeed: store.state.room.temporaryPlaybackSpeed != null,
			position: roomPosition(),
		}),
		getPosition: () => player.getPosition(),
		setPosition: position => {
			playbackQuality.noteSeek();
			return player.setPosition(position);
		},
		getBendBase: () => (player.supportsRateBend() ? store.state.room.playbackSpeed : null),
		allowRateBend: () => store.state.settings.rateBendEnabled,
		seekIsExpensive: () => !player.supportsRateBend(),
		getSeekLimit: () => seekBounds()?.end ?? null,
		setLocalRate: rate => {
			const instance = player.player.value;
			if (instance?.supportsRateBend === true) {
				return (instance as MediaPlayerWithPlaybackRate).setPlaybackRate(rate);
			}
		},
		setPreservesPitch: preserve => {
			const instance = player.player.value;
			const setter = (instance as MediaPlayerWithPlaybackRate | null)?.setPreservesPitch;
			if (instance?.supportsRateBend !== true || typeof setter !== "function") {
				return false;
			}
			return setter.call(instance, preserve);
		},
		onError: error => console.warn("Could not synchronize playback position", error),
	});

	watch(
		[
			() => store.state.room.playbackSpeed,
			() => store.state.room.isPlaying,
			() => store.state.room.temporaryPlaybackSpeed,
		],
		() => playbackSync.invalidateRate(),
		{ flush: "post" },
	);

	const playbackQuality = createPlaybackQuality({
		service: () => currentSource.value?.service ?? null,
		send: sendPlaybackQualityReport,
		getSyncCounters: () => playbackSync.getMetrics(),
		getFrameQuality: () => {
			try {
				const quality = statsVideoElement.value?.getVideoPlaybackQuality?.();
				return quality
					? { total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames }
					: null;
			} catch {
				return null;
			}
		},
	});

	provide(PlaybackWaitsKey, playbackQuality.getWaits);

	const flushPlaybackQuality = () => playbackQuality.flush();
	const onVisibilityFlush = () => {
		void playbackPreparation.tick();
		if (document.hidden) {
			flushPlaybackQuality();
		}
	};

	let reportedSourceKey: string | null = null;
	let reportedPlayer: object | null = null;
	watch(
		[currentSource, player.player],
		() => {
			const source = currentSource.value;
			const key = source?.id ? mediaKey.value : null;
			const nextPlayer = player.player.value;
			const playerChanged = nextPlayer !== reportedPlayer;
			if (key === reportedSourceKey && !playerChanged) {
				return;
			}
			if (key !== reportedSourceKey) {
				reportedSourceKey = key;
				playbackQuality.noteSourceChanged(source?.service ?? null);
			}
			reportedPlayer = nextPlayer;
			playbackApplication++;
			localPlaying.value = false;
			localMediaState.value = null;
			mediaFrameVersion++;
			mediaPlaybackBlocked.value = false;
			clearPendingLocalSeek();
			lastDiagnosticsSample = null;
			playbackSync.reset();
		},
		{ flush: "sync" },
	);

	function sendPlaybackDiagnostics() {
		if (disposed || !connection.connected.value) {
			return;
		}
		const source = currentSource.value;
		const instance = player.player.value;
		if (!source?.id || !instance) {
			return;
		}
		const video = statsVideoElement.value;
		const qualityPlayer = instance as Partial<MediaPlayerWithQuality> & {
			getBandwidthEstimate?: () => number | null;
		};
		const bandwidth = qualityPlayer.getBandwidthEstimate?.() ?? null;
		const levelIndex = qualityPlayer.getCurrentActiveQuality?.() ?? -1;
		const tracks = qualityPlayer.getVideoTracks?.() ?? [];
		const level = levelIndex >= 0 ? tracks[levelIndex] : undefined;
		const bufferAhead = localBufferAhead();
		const diagnostics = collectPlaybackDiagnostics({
			video,
			source,
			playerKind: ["youtube", "vimeo", "peertube", "bilibili"].includes(source.service)
				? "embedded"
				: "native",
			hidden: document.hidden,
			autoplayBlocked: mediaPlaybackBlocked.value,
			recovering: player.isRecovering(),
			seeking: player.isSeeking(),
			bufferAhead,
			previous: lastDiagnosticsSample,
			quality: playbackQuality.snapshot(),
			sync: playbackSync.getMetrics(),
			wsRttMs: getRttEstimateMs(),
			hls:
				bandwidth !== null || level
					? {
							bandwidthKbps:
								bandwidth === null ? undefined : Math.round(bandwidth / 1000),
							levelHeight: level?.height,
							levelCount: tracks.length,
						}
					: null,
		});
		lastDiagnosticsSample = { at: diagnostics.sampledAt, bufferAhead };
		connection.send({ action: "diagnostics", diagnostics });
	}

	const mediaSession = installMediaSession({
		getMetadata: () => {
			const source = currentSource.value;
			if (!source?.id || !source.title) {
				return null;
			}
			return {
				title: source.title,
				artist: store.state.room.name,
				album: "OpenTogetherTube",
				artwork: source.thumbnail || undefined,
			};
		},
		getPositionState: () => ({
			duration:
				resolveVideoLength(currentSource.value?.length, store.state.playerDuration) ?? 0,
			position: truePosition.value,
			playbackRate: store.state.room.playbackSpeed,
		}),
		getPlaybackState: () => {
			if (!currentSource.value?.id) {
				return "none";
			}
			return localPlaying.value ? "playing" : "paused";
		},
		onPlay: () => setRoomPlayback(true),
		onPause: () => setRoomPlayback(false),
		onSeekTo: position => requestRoomSeek(position),
		onNextTrack: () => {
			if (connection.connected.value && granted("playback.skip")) {
				roomapi.skip();
			}
		},
	});

	const nextPrefetch = createNextMediaPrefetch({
		getRemainingSeconds: () => {
			const length = resolveVideoLength(
				currentSource.value?.length,
				store.state.playerDuration,
			);
			return length !== null ? length - truePosition.value : null;
		},
		getNext: () => store.state.room.queue[0],
		canWarm: () => {
			if (
				store.state.playerStatus === PlayerStatus.buffering ||
				player.isSeeking() ||
				player.isRecovering()
			) {
				return false;
			}
			const ahead = localBufferAhead();
			return ahead === null || ahead >= 5 * Math.max(1, store.state.room.playbackSpeed);
		},
	});
	const nextQueueKey = computed(() => {
		const next = store.state.room.queue[0];
		return next?.id ? `${next.service}:${next.id}` : null;
	});
	watch([() => currentSource.value?.id, nextQueueKey], () => nextPrefetch.reset());

	const clock = useRoomClock({
		beforeTick: getServerClockOffsetMs,
		roomPosition,
		getLength: () =>
			resolveVideoLength(store.state.room.currentSource?.length, store.state.playerDuration),
		getPendingSeekTarget: () => pendingSeekTarget.value,
		onTick: () => {
			mediaSession.update();
			nextPrefetch.tick();
			void playbackPreparation.tick();
			void playbackSync.tick();
			const metrics = playbackSync.getMetrics();
			if (syncMetrics.rateWrites !== metrics.rateWrites) {
				syncMetrics.rateWrites = metrics.rateWrites;
			}
			if (syncMetrics.deadlineSeeks !== metrics.deadlineSeeks) {
				syncMetrics.deadlineSeeks = metrics.deadlineSeeks;
			}
			if (syncMetrics.maxAbsDrift !== metrics.maxAbsDrift) {
				syncMetrics.maxAbsDrift = metrics.maxAbsDrift;
			}
			if (
				store.state.room.isPlaying &&
				!localPlaying.value &&
				player.apiReady.value &&
				!mediaPlaybackBlocked.value &&
				!playbackPreparationState.value.active &&
				!pendingLocalSeek.value &&
				!mediaEndedRecently.value &&
				Date.now() - lastPlaybackSelfHealAt >= PLAYBACK_SELF_HEAL_INTERVAL_MS
			) {
				lastPlaybackSelfHealAt = Date.now();
				void applyIsPlaying();
				return true;
			}
			return false;
		},
	});
	const { truePosition, sliderPosition } = clock;

	function timestampUpdate(): boolean {
		return clock.tick();
	}

	watch(
		() => store.state.settings.rateBendEnabled,
		() => {
			playbackSync.resetMetrics();
			syncMetrics.rateWrites = 0;
			syncMetrics.deadlineSeeks = 0;
			syncMetrics.maxAbsDrift = 0;
		},
	);

	function wantsPlayback() {
		return (
			!pendingLocalSeek.value &&
			(store.state.room.isPlaying ||
				playbackPreparationState.value.priming ||
				localStartIsActive.value)
		);
	}

	async function applyIsPlaying(unblock = false): Promise<boolean> {
		const source = currentSource.value;
		const currentPlayer = player.player.value;
		const playing = wantsPlayback();
		const preparationId = store.state.room.playbackPreparation?.id;
		if (
			disposed ||
			!source?.id ||
			!currentPlayer ||
			!player.apiReady.value ||
			store.state.playerStatus === PlayerStatus.error ||
			(playing && mediaPlaybackBlocked.value && !unblock)
		) {
			return false;
		}
		const application = ++playbackApplication;
		const key = mediaKey.value;
		const stillCurrent = () =>
			!disposed &&
			application === playbackApplication &&
			mediaKey.value === key &&
			player.player.value === currentPlayer &&
			playing === wantsPlayback() &&
			preparationId === store.state.room.playbackPreparation?.id;
		try {
			if (playing) {
				await player.play(unblock);
			} else {
				await player.pause();
			}
			if (stillCurrent()) {
				mediaPlaybackBlocked.value = false;
				void playbackPreparation.tick();
				return true;
			}
		} catch (error) {
			if (!stillCurrent() || (playing && localPlaying.value)) {
				return false;
			}
			if (error instanceof DOMException && error.name === "NotAllowedError") {
				localPlaying.value = false;
				mediaPlaybackBlocked.value = true;
			} else if (error instanceof DOMException && error.name === "AbortError") {
				// pause(), a seek or a source replacement can abort an older play().
			} else {
				localPlaying.value = false;
				playbackPreparation.fail(error);
				console.warn("Could not apply room playback state", error);
			}
		}
		return false;
	}

	async function onSyncMsg(msg: ServerMessageSync) {
		if (disposed) {
			return;
		}
		if (typeof msg.name === "string" && "currentSource" in msg) {
			if (!hasRoomSync.value) {
				playerState.setStatus(PlayerStatus.none);
				playerState.resetBuffer();
				store.commit("notes/CLEAR");
			}
			hasRoomSync.value = true;
		}
		if (!hasRoomSync.value) {
			return;
		}
		rewriteUrlToRoomName();
		const key = mediaKey.value;
		let sourceChanged = false;
		if ("currentSource" in msg) {
			await nextTick();
			if (disposed || mediaKey.value !== key) {
				return;
			}
			sourceChanged = key !== syncedMediaKey || typeof msg.name === "string";
			syncedMediaKey = key;
		}
		const explicitSeek = typeof msg.seekId === "number" && msg.seekId !== handledSeekId;
		if (explicitSeek) {
			handledSeekId = msg.seekId;
			await playbackPreparation.tick();
		} else {
			void playbackPreparation.tick();
		}
		// The server includes a fresh clock sample with a caption or title edit. Vuex
		// already accepted that anchor. Leave rate correction and pending gestures alone.
		const metadataClock =
			"currentSource" in msg &&
			!sourceChanged &&
			!explicitSeek &&
			typeof msg.serverTime === "number" &&
			msg.isPlaying === undefined &&
			msg.playbackSpeed === undefined &&
			!("temporaryPlaybackSpeed" in msg) &&
			!("playbackPreparation" in msg);
		if (metadataClock) {
			return;
		}
		const pauseFirst = msg.isPlaying === false;
		if (pauseFirst) {
			await applyIsPlaying();
		}
		// A subtitle or duration update must not seek, or clear a seek awaiting its echo.
		if (msg.playbackPosition !== undefined || sourceChanged || explicitSeek) {
			if (!playbackPreparationState.value.active) {
				if (explicitSeek) {
					await playbackSync.requestSeek("room-seek");
				} else {
					void playbackSync.requestSeek("room-sync", {
						tolerateSmallDrift: true,
					});
				}
			}
			clearPendingLocalSeek();
			timestampUpdate();
		}
		if (
			!pauseFirst &&
			(msg.isPlaying !== undefined ||
				msg.playbackPosition !== undefined ||
				"playbackPreparation" in msg)
		) {
			await applyIsPlaying();
		}
	}

	function togglePlayback() {
		if (!connection.connected.value || !currentSource.value?.id) {
			return;
		}
		if ((mediaPlaybackBlocked.value || shouldJoinPlayback.value) && wantsPlayback()) {
			onClickUnblockPlayback();
			return;
		}
		if (!granted("playback.play-pause")) {
			return;
		}
		playbackPreparation.cancel();
		if (store.state.room.isPlaying) {
			roomapi.pause();
		} else {
			roomapi.play();
		}
	}

	function setRoomPlayback(play: boolean) {
		if (!connection.connected.value) {
			return;
		}
		if (play && !currentSource.value?.id) {
			return;
		}
		if (play && (mediaPlaybackBlocked.value || shouldJoinPlayback.value) && wantsPlayback()) {
			onClickUnblockPlayback();
			return;
		}
		if (!granted("playback.play-pause")) {
			return;
		}
		playbackPreparation.cancel();
		if (play) {
			roomapi.play();
		} else {
			roomapi.pause();
		}
	}

	function seekDelta(delta: number) {
		const bounds = seekBounds();
		if (bounds && connection.connected.value) {
			const base = pendingSeekTarget.value ?? truePosition.value;
			requestRoomSeek(clamp(base + delta, bounds.start, bounds.end));
		}
	}

	function clearPendingLocalSeek() {
		clearTimeout(localSeekTimer);
		localSeekTimer = undefined;
		pendingLocalSeek.value = false;
		pendingSeekTarget.value = null;
	}

	function requestRoomSeek(position: number) {
		const bounds = seekBounds();
		if (
			!bounds ||
			!Number.isFinite(position) ||
			!connection.connected.value ||
			!granted("playback.seek")
		) {
			return;
		}
		playbackQuality.noteSeek();
		playbackPreparation.cancel();
		clearPendingLocalSeek();
		pendingLocalSeek.value = true;
		const target = clamp(position, bounds.start, bounds.end);
		pendingSeekTarget.value = target;
		void applyIsPlaying();
		roomapi.seek(target);
		activateVideoControls();
		localSeekTimer = setTimeout(() => {
			clearPendingLocalSeek();
			void applyIsPlaying();
		}, 5000);
	}

	function onClickUnblockPlayback(): void {
		const key = mediaKey.value;
		void applyIsPlaying(true).then(applied => {
			if (
				applied &&
				!disposed &&
				mediaKey.value === key &&
				!playbackPreparationState.value.active
			) {
				void playbackSync.requestSeek("unblock");
			}
		});
	}

	const mediaEndedRecently = ref(false);
	let mediaEndedTimer: ReturnType<typeof setTimeout> | undefined;
	function onMediaEnded() {
		mediaEndedRecently.value = true;
		mediaEnded.value = true;
		clearTimeout(mediaEndedTimer);
		mediaEndedTimer = setTimeout(() => {
			mediaEndedRecently.value = false;
		}, 2500);
	}

	function onMediaLoadingState(state: MediaLoadingState) {
		localMediaState.value = state;
		mediaFrameVersion++;
		mediaEndedRecently.value = false;
		mediaEnded.value = false;
		void playbackPreparation.tick();
	}

	function onPlayerRetry() {
		localPlaying.value = false;
		mediaPlaybackBlocked.value = false;
		playbackPreparation.retry();
	}

	function onPlayerApiReady() {
		if (!timestampUpdate()) {
			void applyIsPlaying();
		}
	}

	async function onPlaybackChange(changeTo: boolean) {
		localPlaying.value = changeTo;
		playbackQuality.notePlaying(changeTo);
		if (!changeTo && player.isSeeking() && wantsPlayback()) {
			// Native seek holds pause the element until the target frame is ready.
			// Keep localPlaying honest for self-heal and autoplay handling without
			// popping controls, blinking MediaSession, or issuing a redundant play().
			return;
		}
		mediaSession.update(true);
		if (changeTo) {
			mediaPlaybackBlocked.value = false;
		}
		void playbackPreparation.tick();
		if (!changeTo) {
			setVideoControlsVisibility(true);
		} else {
			activateVideoControls();
		}
		if (changeTo === wantsPlayback()) {
			return;
		}
		if (!changeTo && mediaEndedRecently.value) {
			return;
		}
		await applyIsPlaying();
	}

	function onPlayerReady() {
		if (!timestampUpdate()) {
			void applyIsPlaying();
		}
	}

	onMounted(() => {
		diagnosticsTimer = setInterval(sendPlaybackDiagnostics, 5000);
		playbackStatusUnsub = store.subscribe(mutation => {
			if (mutation.type !== "PLAYBACK_STATUS") {
				return;
			}
			const status = mutation.payload as PlayerStatus;
			playbackQuality.noteBuffering(status === PlayerStatus.buffering);
			if (status === PlayerStatus.error) {
				playbackQuality.noteError();
			}
			if (status === PlayerStatus.buffering) {
				sendPlaybackDiagnostics();
			}
		});
		window.addEventListener("pagehide", flushPlaybackQuality);
		document.addEventListener("visibilitychange", onVisibilityFlush);
	});

	onUnmounted(() => {
		disposed = true;
		playbackApplication++;
		clearPendingLocalSeek();
		clearTimeout(mediaEndedTimer);
		nextPrefetch.reset();
		clearPreparedStartTimers();
		playbackPreparation.dispose();
		playbackSync.dispose();
		// The multiplier is a module singleton; always restore it so the next room starts audible.
		volume.preparationFactor.value = 1;
		playbackStatusUnsub?.();
		playbackStatusUnsub = null;
		window.removeEventListener("pagehide", flushPlaybackQuality);
		document.removeEventListener("visibilitychange", onVisibilityFlush);
		playbackQuality.flush();
		mediaSession.dispose();
		if (diagnosticsTimer !== null) {
			clearInterval(diagnosticsTimer);
			diagnosticsTimer = null;
		}
	});

	return {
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
		tickPreparation: () => void playbackPreparation.tick(),
		cancelPreparation: () => playbackPreparation.cancel(),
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
	};
}
