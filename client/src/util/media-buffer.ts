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
	/** Start time of the next buffered range across a gap, if one exists. */
	nextStart: number | null;
}

const UNKNOWN_BUFFER: Readonly<MediaBufferWindow> = {
	ahead: null,
	behind: null,
	gap: null,
	nextStart: null,
};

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
				return {
					ahead: span.end - time,
					behind: time - span.start,
					gap: from - span.end,
					nextStart: from,
				};
			}
			if (time < from) {
				return { ahead: 0, behind: null, gap: from - time, nextStart: from };
			}
			span = { start: from, end: to };
		}
		return span && time <= span.end
			? { ahead: span.end - time, behind: time - span.start, gap: null, nextStart: null }
			: { ahead: 0, behind: null, gap: null, nextStart: null };
	} catch {
		return UNKNOWN_BUFFER;
	}
}

/**
 * Copies a live DOM `TimeRanges` into a plain immutable `TimeRanges`-compatible snapshot.
 * Vue/Pinia reactivity misses in-place updates on host `TimeRanges` objects and MSE
 * players frequently mutate `video.buffered` without firing `progress`.
 */
export function snapshotTimeRanges(ranges: TimeRanges): TimeRanges {
	const pairs: Array<readonly [number, number]> = [];
	try {
		for (let i = 0; i < ranges.length; i++) {
			const start = ranges.start(i);
			const end = ranges.end(i);
			if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
				pairs.push([start, end]);
			}
		}
	} catch {
		// Detached MediaSource can throw while reading ranges.
	}
	return {
		length: pairs.length,
		start(index: number) {
			const pair = pairs[index];
			if (!pair) {
				throw new RangeError(`TimeRanges index out of bounds: ${index}`);
			}
			return pair[0];
		},
		end(index: number) {
			const pair = pairs[index];
			if (!pair) {
				throw new RangeError(`TimeRanges index out of bounds: ${index}`);
			}
			return pair[1];
		},
	};
}

/** Returns true when two buffered-range snapshots match within `epsilon` seconds. */
export function sameTimeRanges(
	a: TimeRanges | null,
	b: TimeRanges | null,
	epsilon = 0.05,
): boolean {
	if (a === b) {
		return true;
	}
	if (!a || !b || a.length !== b.length) {
		return false;
	}
	try {
		for (let i = 0; i < a.length; i++) {
			if (
				Math.abs(a.start(i) - b.start(i)) > epsilon ||
				Math.abs(a.end(i) - b.end(i)) > epsilon
			) {
				return false;
			}
		}
		return true;
	} catch {
		return false;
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
