import { MAX_QUEUE_ADD_BATCH } from "ott-common/constants.js";
import { BadApiArgumentException } from "./exceptions.js";

/**
 * One error shape for every queue capacity rejection. Callers show the room cap and the
 * remaining space instead of a bare "queue is full", which is what lets a batch importer
 * tell the viewer how much of its request could fit.
 */
export function queueCapacityError(maxItems: number, queued: number): BadApiArgumentException {
	const remaining = Math.max(0, maxItems - queued);
	return new BadApiArgumentException(
		"queue",
		`The queue cannot hold more than ${maxItems} items (${remaining} remaining)`,
	);
}

/** REST and WebSocket adds must reject the same batch sizes with the same argument name. */
export function assertQueueBatchSize(count: number): void {
	if (!Number.isInteger(count) || count < 0) {
		throw new BadApiArgumentException("videos", "Expected an array");
	}
	if (count > MAX_QUEUE_ADD_BATCH) {
		throw new BadApiArgumentException(
			"videos",
			`At most ${MAX_QUEUE_ADD_BATCH} videos can be added per request`,
		);
	}
}

export function assertQueueCapacity(maxItems: number, queued: number, requested: number): void {
	if (requested > 0 && queued + requested > maxItems) {
		throw queueCapacityError(maxItems, queued);
	}
}
