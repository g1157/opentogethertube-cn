/**
 * A hidden tab usually still plays audio, but nobody sees the picture. Buffering the full
 * configured window there spends bandwidth and memory on frames that were never shown.
 *
 * Kept as a pure function so the HLS and DASH players use the same budget. It is a cap,
 * not a guarantee: the player may already hold more than this when the tab is hidden.
 */
export const HIDDEN_TAB_BUFFER_SECONDS = 60;

export function visibleBufferSeconds(configured: number, hidden: boolean): number {
	return hidden ? Math.min(configured, HIDDEN_TAB_BUFFER_SECONDS) : configured;
}

interface MediaBufferWindow {
	ahead: number | null;
	behind: number | null;
	gap: number | null;
}

const UNKNOWN_BUFFER: Readonly<MediaBufferWindow> = { ahead: null, behind: null, gap: null };

/** A real hole has zero runway. An inaccessible buffer has no measurement at all. */
export function readBufferWindow(ranges: TimeRanges, time: number): MediaBufferWindow {
	if (!Number.isFinite(time) || time < 0) {
		return UNKNOWN_BUFFER;
	}
	try {
		if (!ranges.length) {
			return UNKNOWN_BUFFER;
		}
		let span: { start: number; end: number } | undefined;
		for (let i = 0; i < ranges.length; i++) {
			const from = ranges.start(i);
			const to = ranges.end(i);
			if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
				return UNKNOWN_BUFFER;
			}
			if (span && from <= span.end) {
				span.end = Math.max(span.end, to);
				continue;
			}
			if (span && time <= span.end) {
				return { ahead: span.end - time, behind: time - span.start, gap: from - span.end };
			}
			if (time < from) {
				return { ahead: 0, behind: null, gap: from - time };
			}
			span = { start: from, end: to };
		}
		return span && time <= span.end
			? { ahead: span.end - time, behind: time - span.start, gap: null }
			: { ahead: 0, behind: null, gap: null };
	} catch {
		return UNKNOWN_BUFFER;
	}
}

/** HTMLMediaElement.buffered is a snapshot. Re-read it even without a progress event. */
export function mediaBufferWindow(media?: HTMLVideoElement) {
	try {
		return media ? readBufferWindow(media.buffered, media.currentTime) : UNKNOWN_BUFFER;
	} catch {
		// A MediaSource can detach between reading the playhead and its ranges.
		return UNKNOWN_BUFFER;
	}
}
