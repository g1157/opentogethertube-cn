/** Allow a coarse media sample (about one 24 fps frame) plus a little scheduling noise. */
const SAMPLE_JITTER_SECONDS = 0.05;
/** Correct persistent drift at most 4% faster/slower than the current playback rate. */
const MAX_SLEW = 0.04;
/** Also bounds extrapolation if the picture stalls without a waiting event. */
const MAX_CLOCK_LEAD_SECONDS = 0.25;

/** Display-frame clock for the overlay only. Never writes the player's time or rate. */
export class DanmakuClock {
	private lastFrameMs: number | null = null;
	private position = 0;

	get current(): number | null {
		return this.lastFrameMs === null ? null : this.position;
	}

	reset() {
		this.lastFrameMs = null;
	}

	tick(frameMs: number, mediaTime: number, playbackRate: number): number {
		const previous = this.lastFrameMs;
		this.lastFrameMs = frameMs;
		const elapsed = previous === null ? 0 : Math.max(0, (frameMs - previous) / 1000);
		const advance = elapsed * Math.max(0, playbackRate);
		const predicted = this.position + advance;
		const error = mediaTime - predicted;
		const ceiling = mediaTime + MAX_CLOCK_LEAD_SECONDS;
		if (
			previous === null ||
			elapsed > MAX_CLOCK_LEAD_SECONDS ||
			error > MAX_CLOCK_LEAD_SECONDS ||
			this.position > ceiling
		) {
			// First frame, long suspension or a discontinuity without a seeked event.
			this.position = mediaTime;
		} else {
			// Use media time as a reference, not as a new origin on every changed sample.
			// Otherwise two and three display frames alternate for a 24 Hz clock at 60 Hz.
			const drift = Math.max(0, Math.abs(error) - SAMPLE_JITTER_SECONDS);
			const correction = Math.min(drift * elapsed, advance * MAX_SLEW);
			this.position = Math.min(ceiling, predicted + Math.sign(error) * correction);
		}
		return this.position;
	}
}
