import { Mutex } from "@divine/synchronization";

import { Dirtyable } from "./util/index.js";
import type { QueueItem, QueueItemExtras, Video, VideoId } from "ott-common/models/video.js";
import _ from "lodash";
import { VideoNotFoundException } from "./exceptions.js";
import { DEFAULT_MAX_QUEUE_ITEMS } from "ott-common/constants.js";
import { queueCapacityError } from "./queue-limits.js";

/** A concurrently safe orderable queue for videos. */
export class VideoQueue extends Dirtyable {
	private _items: QueueItem[] = [];
	private readonly _maxItems: number;
	private lock: Mutex;

	constructor(items?: (Video | QueueItem)[], maxItems = DEFAULT_MAX_QUEUE_ITEMS) {
		super();
		this.lock = new Mutex();
		this._maxItems = Number.isFinite(maxItems)
			? Math.max(1, Math.trunc(maxItems))
			: DEFAULT_MAX_QUEUE_ITEMS;

		if (items) {
			this._items = items.filter(v => v !== null && v !== undefined);
		}
	}

	get items() {
		return this._items;
	}

	get length() {
		return this._items.length;
	}

	get maxItems() {
		return this._maxItems;
	}

	isAllVideos(items: (Video | QueueItem)[]): boolean {
		return !items.some(item => item === null || item === undefined);
	}

	/** Override all items in the queue */
	async set(items: (Video | QueueItem)[]): Promise<void> {
		await this.lock.protect(() => {
			this._items = items;
			this.markDirty();
		});
	}

	/** Add the given videos to the bottom of the queue. */
	async enqueue(...videos: (Video | QueueItem)[]): Promise<void> {
		if (videos.length === 0) {
			return;
		}
		if (!this.isAllVideos(videos)) {
			throw new Error("Cannot enqueue null or undefined items");
		}
		await this.lock.protect(() => {
			if (this._items.length + videos.length > this._maxItems) {
				throw queueCapacityError(this._maxItems, this._items.length);
			}
			this._items.push(...videos);
			this.markDirty();
		});
	}

	/** Dequeue the next video in the queue. */
	async dequeue(
		onDequeue?: (item: QueueItem | undefined) => void,
	): Promise<QueueItem | undefined> {
		return this.lock.protect(() => {
			const item = this._items.shift();
			// Publish the queue-to-current handoff under this lock, so an extras update
			// never observes the item missing from both locations between await turns.
			onDequeue?.(item);
			this.markDirty();
			return item;
		});
	}

	/**
	 * Re-enqueue during Loop playback. The caller dequeues the next item immediately, so a
	 * transient +1 at the cap is what keeps a full loop queue cycling instead of failing.
	 * Never expose this to a client request: those use enqueue() and the cap applies.
	 */
	async enqueueOverflow(...videos: (Video | QueueItem)[]) {
		if (videos.length === 0) {
			return;
		}
		if (!this.isAllVideos(videos)) {
			throw new Error("Cannot enqueue null or undefined items");
		}
		await this.lock.protect(() => {
			this._items.push(...videos);
			this.markDirty();
		});
	}

	/** Push the given videos on to the top of the queue. */
	async pushTop(...videos: (Video | QueueItem)[]) {
		if (videos.length === 0) {
			return;
		}
		if (!this.isAllVideos(videos)) {
			throw new Error("Cannot enqueue null or undefined items");
		}
		await this.lock.protect(() => {
			if (this._items.length + videos.length > this._maxItems) {
				throw queueCapacityError(this._maxItems, this._items.length);
			}
			this._items.unshift(...videos);
			this.markDirty();
		});
	}

	/** Insert the given video at the given index. */
	async insert(video: Video | QueueItem, index: number) {
		if (video === null || video === undefined) {
			throw new Error("Cannot enqueue null or undefined items");
		}
		await this.lock.protect(() => {
			// Check against the length under the lock: another queued operation may have
			// shrunk the queue between the caller reading `items` and this insertion.
			if (index < 0 || index > this._items.length) {
				throw new Error("Index out of bounds");
			}
			if (this._items.length + 1 > this._maxItems) {
				throw queueCapacityError(this._maxItems, this._items.length);
			}
			const newItems = this._items.splice(0, index);
			newItems.push(video);
			newItems.push(...this._items);
			this._items = newItems;
			this.markDirty();
		});
	}

	/**
	 * Move the item at index `fromIdx` to index `toIdx`.
	 */
	async move(fromIdx: number, toIdx: number): Promise<void> {
		if (fromIdx === toIdx) {
			return;
		}
		return this.lock.protect(() => {
			if (fromIdx < 0 || fromIdx >= this._items.length) {
				throw new Error("'fromIdx' out of bounds");
			}
			if (toIdx < 0 || toIdx >= this._items.length) {
				throw new Error("'toIdx' out of bounds");
			}
			const item = this._items.splice(fromIdx, 1)[0];
			this._items.splice(toIdx, 0, item);
			this.markDirty();
		});
	}

	findIndex(video: VideoId): number {
		const matchIdx = _.findIndex(
			this._items,
			item => item.service === video.service && item.id === video.id,
		);
		return matchIdx;
	}

	contains(video: VideoId): boolean {
		const matchIdx = this.findIndex(video);
		return matchIdx >= 0;
	}

	/** Remove the video from the queue. */
	async evict(video: VideoId): Promise<[number, QueueItem]> {
		return this.lock.protect(() => {
			const matchIdx = this.findIndex(video);
			if (matchIdx >= 0) {
				const removed = this._items.splice(matchIdx, 1)[0];
				this.markDirty();
				return [matchIdx, removed];
			} else {
				throw new VideoNotFoundException();
			}
		});
	}

	/** Replace a queued item's source in place, preserving its position in the queue. */
	async replace(
		video: VideoId,
		replacement: QueueItem,
	): Promise<{ index: number; previous: QueueItem; replacement: QueueItem }> {
		return this.lock.protect(() => {
			const matchIdx = this.findIndex(video);
			if (matchIdx < 0) {
				throw new VideoNotFoundException();
			}
			const previous = this._items[matchIdx];
			this._items.splice(matchIdx, 1, replacement);
			this.markDirty();
			return { index: matchIdx, previous, replacement };
		});
	}

	/** Update extras in the queue, or on a matching current item during a handoff. */
	async update(
		video: VideoId,
		patch: Partial<QueueItemExtras>,
		currentItem?: () => QueueItem | null,
	): Promise<QueueItem> {
		return this.lock.protect(() => {
			const matchIdx = this.findIndex(video);
			const target = matchIdx >= 0 ? this._items[matchIdx] : currentItem?.();
			if (!target || target.service !== video.service || target.id !== video.id) {
				throw new VideoNotFoundException();
			}
			Object.assign(target, patch);
			if (matchIdx >= 0) {
				this.markDirty();
			}
			return target;
		});
	}

	/** Reorder the queue based on the given criteria. Takes the same arguments as lodash `_.orderBy()`. */
	async orderBy(
		iteratees: _.Many<_.ListIterator<QueueItem, _.NotVoid>>,
		orders: string | boolean | readonly (boolean | "asc" | "desc")[] | string[],
	) {
		await this.lock.protect(() => {
			const _oldOrder = _.clone(this._items);
			// @ts-expect-error I'm too lazy to fix the type annotation for iteratees, but it's ok because we dont touch it, and just pass it through.
			this._items = _.orderBy(this._items, iteratees, orders);
			if (
				this._items.length > 0 &&
				!this._items.every((value, index) => _.isEqual(value, _oldOrder[index]))
			) {
				this.markDirty();
			}
		});
	}

	async shuffle() {
		await this.lock.protect(() => {
			this._items = _.shuffle(this._items);
			// Unlike orderBy there is no cheap equality check; mark unconditionally so the
			// new order is broadcast and persisted instead of dying on this node.
			this.markDirty();
		});
	}

	toJSON() {
		return this.items;
	}
}
