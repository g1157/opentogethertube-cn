export interface UpscaleRenderer {
	stop(): void;
	redraw?(): void;
	/** Distinct video frames deliberately skipped while GPU work was still pending. */
	skippedFrames?(): number;
	/** Distinct playback draw attempts, including any later declined by the GPU queue. */
	frameAttempts?(): number;
	enableFrameAssist?(): void;
	frameAssistActive?(): boolean;
	/** Wall-clock milliseconds from submission until the queue signals completion. */
	timing?: { reset(): void; completionP95(): number | undefined };
}
