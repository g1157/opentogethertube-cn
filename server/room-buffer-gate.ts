import type winston from "winston";
import {
	BUFFER_GATE_COOLDOWN_MS,
	BUFFER_GATE_MAX_WAIT_MS,
	BUFFER_GATE_START_GRACE_MS,
} from "ott-common/constants.js";
import {
	BufferGateMode,
	PlayerStatus,
	type ClientId,
	type PlaybackDiagnostics,
} from "ott-common/models/types.js";

/**
 * A hidden tab's 5 s heartbeat is itself throttled (often to once a minute), so a short
 * freshness window would bring its buffering report back into the gate. When a genuinely
 * fresh hidden report arrives it still excludes the viewer until they return.
 */
const BUFFER_GATE_DIAGNOSTICS_MAX_AGE_MS = 90_000;

export interface BufferGateParticipant {
	id: ClientId;
	username: string;
	playerStatus: PlayerStatus;
	diagnostics?: PlaybackDiagnostics;
}

export interface RoomBufferGateHost {
	getUsers(): readonly BufferGateParticipant[];
	canControlPlayback(user: BufferGateParticipant): boolean;
	hasCurrentSource(): boolean;
	isPlaying(): boolean;
	getBufferGateMode(): BufferGateMode;
	hasTemporarySpeed(): boolean;
	hasPlaybackPreparation(): boolean;
	getLastPlayAt(): number;
	log: winston.Logger;
	pauseForGate(): Promise<void>;
	resumeFromGate(): Promise<void>;
}

interface BufferGateState {
	startedAt: number;
	waitingOn: ClientId[];
	pausedByGate: boolean;
}

/**
 * Coordinates the room's transient buffering pause/resume hold so slow viewers do not drift
 * far behind in opt-in shared rooms (or solo rooms), while protecting against hidden-tab
 * holds and infinite pause/play loops.
 */
export class RoomBufferGate {
	private state: BufferGateState | null = null;
	private exhausted: Set<ClientId> = new Set();
	private cooldownUntil = -Infinity;

	constructor(private readonly host: RoomBufferGateHost) {}

	public get isHeld(): boolean {
		return this.state?.pausedByGate === true;
	}

	public onSourceChanged(): void {
		this.state = null;
		this.exhausted.clear();
	}

	public onManualPlay(): void {
		if (this.state) {
			// A viewer explicitly chose to continue; do not immediately recapture playback.
			this.state = null;
			this.cooldownUntil = Date.now() + BUFFER_GATE_COOLDOWN_MS;
			this.host.log.info("buffer gate released: playback was continued manually");
		}
	}

	public onManualPause(): void {
		this.state = null;
	}

	public onEmptyRoomHold(): void {
		this.state = null;
	}

	public clearExhausted(clientId: ClientId): void {
		this.exhausted.delete(clientId);
	}

	public async release(timedOut = false): Promise<void> {
		const gate = this.state;
		this.state = null;
		if (!gate) {
			return;
		}
		if (timedOut) {
			this.cooldownUntil = Date.now() + BUFFER_GATE_COOLDOWN_MS;
			// Only a solo room needs this: the same single viewer would otherwise put the
			// room into a permanent 15s paused / 30s playing loop. In a shared room the
			// opt-in setting keeps its meaning (wait again after the cooldown).
			if (this.host.getUsers().length === 1) {
				for (const id of gate.waitingOn) {
					this.exhausted.add(id);
				}
			}
		}
		this.host.log.info(`buffer gate released${timedOut ? " after the wait limit" : ""}`);
		if (
			gate.pausedByGate &&
			!this.host.isPlaying() &&
			this.host.getUsers().length > 0 &&
			this.host.hasCurrentSource() &&
			!this.host.hasPlaybackPreparation()
		) {
			await this.host.resumeFromGate();
		}
	}

	/**
	 * A one-line, bounded view of why the waiting viewers are buffering. This is the
	 * difference between "we are waiting for X" and knowing whether X is on a 1 Mbps link,
	 * has a 2 s RTT, is in a hidden tab, or is dropping decoded frames.
	 */
	private formatDiagnostics(waiting: readonly BufferGateParticipant[]): string {
		const now = Date.now();
		return JSON.stringify(
			waiting.map(user => {
				const d = user.diagnostics;
				return {
					user: user.username,
					sampleAgeMs: d ? now - (d.receivedAt ?? d.sampledAt) : null,
					hidden: d?.hidden,
					paused: d?.paused,
					bufferAhead: d?.bufferAhead,
					bufferGrowth: d?.bufferGrowth,
					readyState: d?.readyState,
					networkState: d?.networkState,
					wsRttMs: d?.wsRttMs,
					netType: d?.connectionEffectiveType,
					downlinkMbps: d?.connectionDownlinkMbps,
					netRttMs: d?.connectionRttMs,
					hlsBandwidthKbps: d?.hlsBandwidthKbps,
					totalFrames: d?.totalFrames,
					droppedFrames: d?.droppedFrames,
					autoplayBlocked: d?.autoplayBlocked,
					errorCode: d?.errorCode,
				};
			}),
		);
	}

	public async evaluate(): Promise<void> {
		if (this.state && Date.now() - this.state.startedAt >= BUFFER_GATE_MAX_WAIT_MS) {
			await this.release(true);
			return;
		}
		const users = this.host.getUsers();
		// A solo room gates regardless of the setting: holding the clock for its only viewer
		// costs nobody, and letting it run ahead would skip the stalled span on recovery.
		// The opt-in setting decides who gets held up in a shared room.
		const soloViewer = users.length === 1;
		if (
			(this.host.getBufferGateMode() !== BufferGateMode.Pause && !soloViewer) ||
			this.host.hasTemporarySpeed() ||
			this.host.hasPlaybackPreparation() ||
			!this.host.hasCurrentSource()
		) {
			await this.release();
			return;
		}
		const eligible = users.filter(user => this.host.canControlPlayback(user));
		// Only explicit buffering can hold the room: none/error are not a readiness vote.
		// A single viewer counts too, but someone whose wait already ran out must report
		// ready first — otherwise the hold would repeat forever.
		const waiting = eligible.filter(user => {
			if (user.playerStatus !== PlayerStatus.buffering || this.exhausted.has(user.id)) {
				return false;
			}
			// A background tab can buffer for a long time while its viewer is doing something
			// else. With an up-to-date hidden=true report it must not pause the foreground
			// audience; when it returns and reports hidden=false it can hold the room again.
			const diagnostics = user.diagnostics;
			if (
				diagnostics?.hidden === true &&
				Date.now() - (diagnostics.receivedAt ?? 0) <= BUFFER_GATE_DIAGNOSTICS_MAX_AGE_MS
			) {
				return false;
			}
			return true;
		});
		if (waiting.length === 0) {
			await this.release();
			return;
		}
		// Evaluate an existing hold even though it deliberately paused the room clock.
		if (this.state) {
			this.state.waitingOn = waiting.map(user => user.id);
			return;
		}
		// A solo viewer should not lose the first 2 seconds of a seek/resume to the shared-room
		// start grace window; manual play overrides still honor cooldownUntil.
		if (
			!this.host.isPlaying() ||
			(!soloViewer && Date.now() - this.host.getLastPlayAt() < BUFFER_GATE_START_GRACE_MS) ||
			Date.now() < this.cooldownUntil
		) {
			return;
		}
		this.state = {
			startedAt: Date.now(),
			waitingOn: waiting.map(user => user.id),
			pausedByGate: true,
		};
		this.host.log.info(
			`buffer gate engaged: holding playback for ${waiting
				.map(user => user.username)
				.join(", ")}; diagnostics=${this.formatDiagnostics(waiting)}`,
		);
		await this.host.pauseForGate();
	}
}
