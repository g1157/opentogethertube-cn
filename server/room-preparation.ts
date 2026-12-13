import { randomUUID } from "node:crypto";
import dayjs, { type Dayjs } from "dayjs";
import { Counter } from "prom-client";
import {
	PLAYBACK_HARD_FALLBACK_MS,
	PLAYBACK_READY_WAIT_MS,
	PLAYBACK_START_LEAD_MS,
	playbackReadyBufferSeconds,
} from "ott-common/constants.js";
import type { PlaybackPreparation, PlaybackPrepared } from "ott-common/models/messages.js";
import { PlayerStatus, type ClientId } from "ott-common/models/types.js";
import type { QueueItem } from "ott-common/models/video.js";

const NATIVE_ODYSEE_MIME_REGEX = /video\/mp4|application\/(?:vnd\.apple\.mpegurl|x-mpegURL)/;
const MIN_START_LEAD_MS = 350;
const START_DISPATCH_MARGIN_MS = 200;

export interface RoomPreparationParticipant {
	id: ClientId;
}

export interface RoomPreparationHost {
	getUsers(): readonly RoomPreparationParticipant[];
	canControlPlayback(user: RoomPreparationParticipant): boolean;
	getCurrentSource(): QueueItem | null;
	getPlaybackPosition(): number;
	isPlaying(): boolean;
	isBufferingGateHeld(): boolean;
	getPreparation(): PlaybackPreparation | null;
	setPreparation(value: PlaybackPreparation | null): void;
	getResumeOnNextJoin(): boolean;
	setResumeOnNextJoin(value: boolean): void;
	markDirty(
		prop: "playbackPreparation" | "isPlaying" | "playbackPosition" | "currentSource",
	): void;
	onClearBufferGate(): void;
	onPauseClock(): void;
	onEndTemporarySpeed(): void;
	onStartPrepared(position: number, startAt: Dayjs): void;
	onClearRestoredFromStorage(): void;
	onHoldClock(): void;
	onResetPlaybackStart(): void;
}

/**
 * Coordinates synchronized first-frame preparation rounds: holding the room clock when a new
 * source loads or an empty room resumes, tracking eligible viewers' ready buffers, and firing
 * the scheduled synchronized start.
 */
export class RoomPreparationManager {
	private startTimer: ReturnType<typeof setTimeout> | null = null;
	private waitingSince = 0;
	private scheduledAt: number | null = null;
	private readonly roundTrips = new Map<ClientId, number>();

	constructor(private readonly host: RoomPreparationHost) {}

	public canPreparePlayback(): boolean {
		const source = this.host.getCurrentSource();
		if (!source || source.isLive) {
			return false;
		}
		return (
			["direct", "googledrive", "hls", "reddit", "tubi", "pluto", "dash"].includes(
				source.service,
			) ||
			(source.service === "odysee" && !!source.mime?.match(NATIVE_ODYSEE_MIME_REGEX))
		);
	}

	/** The viewers who can report readiness for a held source, snapshotted at round start. */
	private eligiblePreparers(): RoomPreparationParticipant[] {
		return this.host.getUsers().filter(user => this.host.canControlPlayback(user));
	}

	/**
	 * Whether a new source can wait for the first frame: only sources with a real player can be
	 * positioned and confirmed, and someone present has to be able to prime it.
	 */
	public canHoldPlayback(): boolean {
		return this.canPreparePlayback() && this.eligiblePreparers().length > 0;
	}

	public clearTimer(): void {
		if (this.startTimer) {
			clearTimeout(this.startTimer);
			this.startTimer = null;
		}
		this.scheduledAt = null;
	}

	public cancel(): void {
		this.clearTimer();
		this.roundTrips.clear();
		if (this.host.getPreparation()) {
			this.host.setPreparation(null);
			this.host.markDirty("playbackPreparation");
		}
		if (this.host.getResumeOnNextJoin()) {
			this.host.setResumeOnNextJoin(false);
			// This also checkpoints the private Redis-only resume intent.
			this.host.markDirty("isPlaying");
		}
	}

	/**
	 * A new source must not run its clock while everyone is still loading it — the room would
	 * resume seconds into the video and every viewer would seek past the opening. Hold the
	 * clock at the source's start position and let the priming handshake start it.
	 */
	public holdForNewSource(): void {
		this.host.onEndTemporarySpeed();
		this.host.onHoldClock();
		this.host.setResumeOnNextJoin(true);
		// Checkpoints both the paused clock and the Redis-only resume intent.
		this.host.markDirty("isPlaying");
		this.prepareEmptyRoom();
	}

	/** Also protect older Redis snapshots, or a play request sent while the room was empty. */
	public holdEmptyPlaybackForJoin(skipForReconnect = false): void {
		if (
			this.host.getUsers().length > 0 ||
			skipForReconnect ||
			(!this.host.isPlaying() && !this.host.isBufferingGateHeld()) ||
			!this.canPreparePlayback()
		) {
			return;
		}
		this.host.onClearBufferGate();
		this.host.onPauseClock();
		this.host.setResumeOnNextJoin(true);
		this.host.markDirty("isPlaying");
	}

	/** Hold the saved position until the eligible viewers have rendered playback. */
	public prepareEmptyRoom(): void {
		const source = this.host.getCurrentSource();
		const position = this.host.getPlaybackPosition();
		if (
			!this.host.getResumeOnNextJoin() ||
			this.host.isPlaying() ||
			this.host.getPreparation() ||
			!this.canPreparePlayback() ||
			!source ||
			!Number.isFinite(position) ||
			position < 0
		) {
			return;
		}
		const eligible = this.eligiblePreparers().map(user => user.id);
		if (eligible.length === 0) {
			return;
		}
		this.clearTimer();
		this.roundTrips.clear();
		this.waitingSince = performance.now();
		const now = Date.now();
		this.host.setPreparation({
			id: randomUUID(),
			clientId: eligible[0],
			video: { service: source.service, id: source.id },
			position,
			eligible,
			ready: [],
			deadlineAt: now + PLAYBACK_READY_WAIT_MS,
			hardDeadlineAt: now + PLAYBACK_HARD_FALLBACK_MS,
			startAt: null,
			fallback: null,
		});
		this.host.onResetPlaybackStart();
		this.host.markDirty("playbackPreparation");
	}

	public async tick(): Promise<void> {
		if (!this.host.getPreparation()) {
			return;
		}
		this.refresh();
		const preparation = this.host.getPreparation();
		if (preparation && (preparation.startAt === undefined || preparation.startAt === null)) {
			const elapsed = performance.now() - this.waitingSince;
			if (this.allEligibleReady(preparation)) {
				this.scheduleStart(null);
			} else if (elapsed >= PLAYBACK_READY_WAIT_MS) {
				const readyCount = preparation.ready?.length ?? 0;
				if (readyCount > 0) {
					this.scheduleStart("partial");
				} else if (elapsed >= PLAYBACK_HARD_FALLBACK_MS) {
					this.scheduleStart("forced");
				} else if (preparation.fallback !== "none") {
					preparation.fallback = "none";
					this.host.markDirty("playbackPreparation");
				}
			}
		}
		if (this.scheduledAt !== null && performance.now() >= this.scheduledAt) {
			await this.startPrepared();
		}
	}

	public handleParticipantLeft(clientId: ClientId): void {
		const preparation = this.host.getPreparation();
		if (!preparation) {
			return;
		}
		const eligible = preparation.eligible ?? [preparation.clientId];
		if (!eligible.includes(clientId)) {
			return;
		}
		if (this.playbackEligibleIds(preparation).length > 0) {
			this.dropParticipant(clientId);
			return;
		}
		// Rebuild the round so a stale acknowledgement cannot be attributed to the
		// replacement viewer. The remaining viewers get a fresh deadline.
		this.cancel();
		this.host.setResumeOnNextJoin(true);
		this.host.markDirty("isPlaying");
		this.prepareEmptyRoom();
	}

	public async finish(
		clientId: ClientId,
		status: PlayerStatus | undefined,
		prepared: PlaybackPrepared | undefined,
	): Promise<void> {
		const preparation = this.host.getPreparation();
		const source = this.host.getCurrentSource();
		if (
			!preparation ||
			!prepared ||
			typeof prepared.id !== "string" ||
			prepared.id !== preparation.id ||
			!this.playbackEligibleIds(preparation).includes(clientId) ||
			source?.service !== preparation.video.service ||
			source?.id !== preparation.video.id ||
			this.host.getPlaybackPosition() !== preparation.position ||
			this.host.isPlaying()
		) {
			return;
		}
		if (prepared.failed || prepared.visible === false) {
			this.dropParticipant(clientId);
			return;
		}
		if (
			status !== PlayerStatus.ready ||
			prepared.firstFrame === false ||
			!Number.isFinite(prepared.position) ||
			prepared.position < 0 ||
			Math.abs(prepared.position - preparation.position) > 1 ||
			!this.readyBufferIsEnough(preparation, prepared)
		) {
			return;
		}
		this.notePreparedDuration(preparation, prepared);
		if (
			prepared.rttMs !== undefined &&
			Number.isFinite(prepared.rttMs) &&
			prepared.rttMs >= 0
		) {
			this.roundTrips.set(clientId, prepared.rttMs);
		} else {
			this.roundTrips.delete(clientId);
		}
		preparation.ready = (preparation.ready ?? []).filter(
			report => report.clientId !== clientId,
		);
		preparation.ready.push({
			clientId,
			firstFrame: true,
			bufferAhead: prepared.bufferAhead ?? null,
			at: Date.now(),
		});
		this.host.markDirty("playbackPreparation");
		if (this.allEligibleReady(preparation)) {
			this.scheduleStart(null);
		}
	}

	private playbackEligibleIds(preparation: PlaybackPreparation): ClientId[] {
		const eligible = preparation.eligible ?? [preparation.clientId];
		const permitted = new Set(this.eligiblePreparers().map(user => user.id));
		return eligible.filter(id => permitted.has(id));
	}

	private allEligibleReady(preparation: PlaybackPreparation): boolean {
		const eligible = this.playbackEligibleIds(preparation);
		if (eligible.length === 0) {
			return false;
		}
		const ready = new Set((preparation.ready ?? []).map(report => report.clientId));
		return eligible.every(id => ready.has(id));
	}

	private readyBufferIsEnough(
		preparation: PlaybackPreparation,
		prepared: PlaybackPrepared,
	): boolean {
		if (prepared.bufferAhead === undefined || prepared.bufferAhead === null) {
			// Older clients only report the first frame. Accept them rather than deadlocking
			// a mixed-version room; new clients always include the buffer runway.
			return true;
		}
		const source = this.host.getCurrentSource();
		const length = source?.length;
		const duration =
			typeof length === "number" && Number.isFinite(length) && length > 0
				? length
				: prepared.durationSeconds;
		return (
			prepared.bufferAhead >=
			playbackReadyBufferSeconds(
				preparation.video.service,
				preparation.position,
				duration,
				source?.endAt,
			)
		);
	}

	private startLead(eligible: ClientId[]): number {
		let lead = MIN_START_LEAD_MS;
		for (const clientId of eligible) {
			const rtt = this.roundTrips.get(clientId);
			if (rtt === undefined) {
				return PLAYBACK_START_LEAD_MS;
			}
			lead = Math.max(lead, START_DISPATCH_MARGIN_MS + 2 * rtt);
		}
		return Math.min(PLAYBACK_START_LEAD_MS, Math.ceil(lead));
	}

	private scheduleStart(fallback: PlaybackPreparation["fallback"]): void {
		const preparation = this.host.getPreparation();
		if (!preparation || (preparation.startAt !== undefined && preparation.startAt !== null)) {
			return;
		}
		const now = Date.now();
		const eligible = this.playbackEligibleIds(preparation);
		preparation.fallback = fallback;
		this.clearTimer();
		const remaining = this.waitingSince + PLAYBACK_HARD_FALLBACK_MS - performance.now();
		const lead =
			eligible.length <= 1 ? 0 : Math.min(this.startLead(eligible), Math.floor(remaining));
		if (lead <= 0) {
			preparation.startAt = now;
			this.host.markDirty("playbackPreparation");
			void this.startPrepared();
			return;
		}
		this.scheduledAt = performance.now() + lead;
		preparation.startAt = now + lead;
		this.host.markDirty("playbackPreparation");
		this.startTimer = setTimeout(() => {
			if (this.host.getPreparation() === preparation) {
				this.refresh();
				void this.startPrepared();
			}
		}, lead);
		this.startTimer.unref?.();
	}

	public async startPrepared(): Promise<void> {
		const preparation = this.host.getPreparation();
		if (!preparation || preparation.startAt === undefined || preparation.startAt === null) {
			return;
		}
		const startAt =
			this.scheduledAt === null
				? preparation.startAt
				: Date.now() - Math.max(0, Math.round(performance.now() - this.scheduledAt));
		counterPlaybackStart.inc({
			result: preparation.fallback ?? "all-ready",
			service: preparation.video.service,
		});
		this.clearTimer();
		this.roundTrips.clear();
		this.host.setPreparation(null);
		this.host.setResumeOnNextJoin(false);
		// The visitor asked for this item explicitly (playNow, or a prepared dequeue), so
		// the storage-restored "hand it over paused" marker must not survive into the next
		// dequeue and freeze the clock there. Only play() used to clear it, which the
		// prepared-start path never reaches.
		this.host.onClearRestoredFromStorage();
		this.host.onStartPrepared(preparation.position, dayjs(startAt));
		this.host.markDirty("playbackPreparation");
		this.host.markDirty("isPlaying");
		this.host.markDirty("playbackPosition");
	}

	private dropParticipant(clientId: ClientId): void {
		const preparation = this.host.getPreparation();
		if (!preparation) {
			return;
		}
		const eligible = preparation.eligible ?? [preparation.clientId];
		if (!eligible.includes(clientId)) {
			return;
		}
		this.updateEligible(
			preparation,
			this.playbackEligibleIds(preparation).filter(id => id !== clientId),
		);
		if (this.host.getPreparation() === preparation && this.allEligibleReady(preparation)) {
			this.scheduleStart(null);
		}
	}

	private refresh(): void {
		const preparation = this.host.getPreparation();
		if (!preparation) {
			return;
		}
		const eligible = this.playbackEligibleIds(preparation);
		const previous = preparation.eligible ?? [preparation.clientId];
		if (eligible.length === previous.length && eligible.length > 0) {
			return;
		}
		this.updateEligible(preparation, eligible);
	}

	private updateEligible(preparation: PlaybackPreparation, eligible: ClientId[]): void {
		if (eligible.length === 0 && this.eligiblePreparers().length === 0) {
			this.cancel();
			return;
		}
		if (preparation.eligible?.length === 0 && eligible.length === 0) {
			return;
		}
		preparation.eligible = eligible;
		const remaining = new Set(eligible);
		for (const clientId of this.roundTrips.keys()) {
			if (!remaining.has(clientId)) {
				this.roundTrips.delete(clientId);
			}
		}
		preparation.ready = (preparation.ready ?? []).filter(report =>
			remaining.has(report.clientId),
		);
		if (
			eligible.length === 0 ||
			(preparation.fallback === "partial" && !preparation.ready.length)
		) {
			this.clearTimer();
			preparation.startAt = null;
			preparation.fallback = "none";
		}
		preparation.clientId = eligible[0] ?? preparation.clientId;
		this.host.markDirty("playbackPreparation");
	}

	/**
	 * A Direct/HLS/DASH source whose probe failed has no length, so the room cannot see the
	 * end and the next queue item never starts. The native player knows the duration by the
	 * time it reports a first frame; accept it only for the source this round is preparing,
	 * and only while the source still has no usable length. The object is mutated in place:
	 * assigning `currentSource` would cancel the round that is reporting it.
	 */
	private notePreparedDuration(
		preparation: PlaybackPreparation,
		prepared: PlaybackPrepared,
	): void {
		const duration = prepared.durationSeconds;
		if (
			duration === undefined ||
			!Number.isFinite(duration) ||
			duration <= preparation.position
		) {
			return;
		}
		const source = this.host.getCurrentSource();
		if (
			!source ||
			source.isLive ||
			source.service !== preparation.video.service ||
			source.id !== preparation.video.id
		) {
			return;
		}
		const current = source.length;
		if (typeof current === "number" && Number.isFinite(current) && current > 0) {
			return;
		}
		source.length = duration;
		this.host.markDirty("currentSource");
	}
}

const counterPlaybackStart = new Counter({
	name: "ott_playback_start_total",
	help: "Playback start rounds by how they were released.",
	labelNames: ["result", "service"],
});
