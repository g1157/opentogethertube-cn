export interface UpscaleRenderer {
	stop(): void;
	redraw?(): void;
	/** Distinct video frames deliberately skipped while GPU work was still pending. */
	skippedFrames?(): number;
}
