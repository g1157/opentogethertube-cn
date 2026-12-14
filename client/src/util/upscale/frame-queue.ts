// One frame executing, one queued. Never block the main thread waiting for either.
// An explicit redraw (pause, completed seek, resize) must survive even a full queue.
const MAX_IN_FLIGHT = 2;

/** One invalid upload can cascade through many GPU errors before the next submission. */
export function frameErrorTracker() {
	let last = -Infinity;
	let failures = 0;
	return (submitted: number) => {
		if (submitted === last) {
			return "duplicate";
		}
		failures = submitted - last <= 2 ? failures + 1 : 1;
		last = submitted;
		return failures >= 3 ? "fatal" : "transient";
	};
}

type CompletionQueue = { onSubmittedWorkDone?: () => Promise<void> };

/** Destroying a device while it still owns a video upload can disconnect the decoder.
 * Only drain on teardown, never in the playback loop. Allow a hung GPU to time out. */
export async function drainVideoUploads(queue: CompletionQueue): Promise<boolean> {
	if (!queue.onSubmittedWorkDone) {
		return true;
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			queue.onSubmittedWorkDone().then(() => true),
			new Promise<boolean>(resolve => {
				timer = setTimeout(() => resolve(false), 2000);
			}),
		]);
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

export function webGpuFrameQueue(queue: CompletionQueue) {
	let pending = 0;
	let skipped = 0;
	const release = () => {
		pending--;
	};
	return {
		allow(redraw: boolean) {
			if (!redraw && pending >= MAX_IN_FLIGHT) {
				skipped++;
				return false;
			}
			return true;
		},
		submitted() {
			if (!queue.onSubmittedWorkDone) {
				return;
			}
			const done = queue.onSubmittedWorkDone();
			pending++;
			// The renderer handles device loss. A rejected fence must also return its slot.
			void done.then(release, release);
		},
		skipped: () => skipped,
	};
}

export function webGlFrameQueue(gl: WebGL2RenderingContext) {
	const fences: WebGLSync[] = [];
	let skipped = 0;
	let supported = typeof gl.fenceSync === "function" && typeof gl.clientWaitSync === "function";
	function clear() {
		for (const fence of fences) {
			gl.deleteSync(fence);
		}
		fences.length = 0;
	}
	return {
		allow(redraw: boolean) {
			if (fences.length < MAX_IN_FLIGHT) {
				return true;
			}
			const oldest = fences[0];
			if (!redraw) {
				const state = gl.clientWaitSync(oldest, 0, 0);
				if (state === gl.TIMEOUT_EXPIRED) {
					skipped++;
					return false;
				}
				if (state === gl.WAIT_FAILED) {
					clear();
					supported = false;
					return true;
				}
			}
			gl.deleteSync(oldest);
			fences.shift();
			return true;
		},
		submitted() {
			if (!supported) {
				return;
			}
			const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
			if (fence) {
				fences.push(fence);
			}
		},
		skipped: () => skipped,
		clear,
	};
}
