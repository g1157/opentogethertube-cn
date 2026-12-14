/**
 * Some compositors advance the video more often than they deliver video callbacks.
 * When that happens, also sample the presentation count at display refresh. Both
 * paths consume the same counter. No new presentation means no GPU upload.
 */
export function createFrameAssist(video: HTMLVideoElement, paint: () => void) {
	let animation: number | undefined;
	let lastPainted = 0;
	let lastCallback = 0;
	let stale = 0;
	let unavailable = false;
	const active = () => animation !== undefined;

	function presented(): number | undefined {
		try {
			const quality = video.getVideoPlaybackQuality();
			const count = quality.totalVideoFrames - quality.droppedVideoFrames;
			if (Number.isSafeInteger(count) && count >= 0) {
				return count;
			}
		} catch {
			// The normal video callback still works when the quality API does not.
		}
		return undefined;
	}

	function stop() {
		if (animation !== undefined) {
			cancelAnimationFrame(animation);
			animation = undefined;
		}
		stale = 0;
	}

	function playing() {
		return (
			!document.hidden &&
			!video.paused &&
			!video.seeking &&
			!video.ended &&
			video.readyState >= video.HAVE_FUTURE_DATA
		);
	}

	function sample(fromVideo: boolean) {
		const count = presented();
		if (fromVideo && count !== undefined) {
			stale = count === lastCallback ? stale + 1 : 0;
			lastCallback = count;
		}
		// A non-advancing or resetting counter must never leave a frozen canvas on screen.
		if (count === undefined || count < lastPainted || stale >= 2) {
			unavailable = true;
			stop();
			if (fromVideo) {
				paint();
			}
			return;
		}
		if (count > lastPainted) {
			lastPainted = count;
			paint();
		}
	}

	function tick() {
		if (!active() || !playing()) {
			stop();
			return;
		}
		sample(false);
		if (active()) {
			animation = requestAnimationFrame(tick);
		}
	}

	function enable() {
		if (unavailable || active() || !playing() || typeof requestAnimationFrame !== "function") {
			return;
		}
		const current = presented();
		if (!current) {
			return;
		}
		lastCallback = current;
		lastPainted = current;
		animation = requestAnimationFrame(tick);
	}

	function onVideoFrame() {
		if (active()) {
			sample(true);
		} else {
			paint();
		}
	}
	return { enable, active, stop, onVideoFrame };
}
