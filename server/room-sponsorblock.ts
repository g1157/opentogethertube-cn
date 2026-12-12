import type winston from "winston";
import type { QueueItem } from "ott-common/models/video.js";
import {
	ResponseError as SponsorblockResponseError,
	type Category,
	type Segment,
} from "sponsorblock-api";
import { conf } from "./ott-config.js";
import { fetchSegments } from "./sponsorblock.js";

export interface RoomSponsorBlockHost {
	getCurrentSource(): QueueItem | null;
	isPlaying(): boolean;
	getRealPlaybackPosition(): number;
	getAutoSkipCategories(): readonly Category[];
	getVideoSegments(): Segment[];
	setVideoSegments(segments: Segment[]): void;
	seekRaw(position: number): void;
	publishSkipped(category: Category): Promise<void>;
	log: winston.Logger;
}

/**
 * Manages asynchronous SponsorBlock segment lookup and automatic segment skipping for a room.
 */
export class RoomSponsorBlockTracker {
	public wantFetch = false;
	public dontSkipUntil: number | null = null;
	private inFlight: Promise<void> | null = null;
	private requestId = 0;

	constructor(private readonly host: RoomSponsorBlockHost) {}

	public cancelPending(): void {
		this.requestId++;
	}

	public getSegmentForTime(time: number): Segment | undefined {
		for (const segment of this.host.getVideoSegments()) {
			if (time >= segment.startTime && time <= segment.endTime) {
				return segment;
			}
		}
		return undefined;
	}

	public onSeek(position: number): void {
		const segment = this.getSegmentForTime(position);
		if (segment) {
			this.dontSkipUntil = segment.endTime;
		} else {
			this.dontSkipUntil = null;
		}
	}

	public async fetchSegments(): Promise<void> {
		const requestId = ++this.requestId;
		const source = this.host.getCurrentSource();
		if (!source || source.service !== "youtube") {
			if (this.host.getVideoSegments().length > 0) {
				this.host.setVideoSegments([]);
			}
			return;
		}
		this.host.log.info(`fetching sponsorblock segments for ${source.service}:${source.id}`);
		const segments = await fetchSegments(source.id);
		if (this.host.getCurrentSource() === source && this.requestId === requestId) {
			this.host.setVideoSegments(segments);
		}
	}

	private async refreshSegments(): Promise<void> {
		try {
			await this.fetchSegments();
		} catch (e) {
			if (e instanceof SponsorblockResponseError) {
				if (e.status === 404) {
					this.host.log.debug("No sponsorblock segments available for this video.");
				} else {
					this.host.log.error(
						`Failed to grab sponsorblock segments: ${e.name} ${e.status} ${e.message}`,
					);
				}
			} else {
				this.host.log.error(`Failed to grab sponsorblock segments: ${String(e)}`);
			}
		} finally {
			this.inFlight = null;
		}
	}

	public async tick(): Promise<void> {
		const categories = this.host.getAutoSkipCategories();
		if (!conf.get("video.sponsorblock.enabled") || categories.length === 0) {
			return;
		}
		if (this.wantFetch && !this.inFlight) {
			this.wantFetch = false;
			// External metadata must not stall this room's clock or the other rooms' ticks.
			this.inFlight = this.refreshSegments();
		}

		const position = this.host.getRealPlaybackPosition();
		if (this.dontSkipUntil && position >= this.dontSkipUntil) {
			this.dontSkipUntil = null;
		}

		if (
			this.host.isPlaying() &&
			this.host.getVideoSegments().length > 0 &&
			this.dontSkipUntil === null
		) {
			const segment = this.getSegmentForTime(position);
			if (segment && categories.includes(segment.category)) {
				this.host.log.silly(`Segment ${segment.category} is now playing, skipping`);
				this.host.seekRaw(segment.endTime);
				await this.host.publishSkipped(segment.category);
			}
		}
	}
}
