import { isDanmakuSoaView } from "ott-common/danmaku-soa";
import type { DanmakuArea } from "@/stores/settings";
import type { DanmakuItem, DanmakuTrack } from "./parse";

/** One on-screen comment, in CSS pixels relative to the video content box. */
export interface DanmakuRenderItem {
	text: string;
	color: string;
	x: number;
	y: number;
}

export interface DanmakuEngineConfig {
	/** Video content box size in CSS pixels (letterbox bars excluded). */
	width: number;
	height: number;
	/** Keep text below the player title even as the controls appear and disappear. */
	topInset?: number;
	/** Destination font size in CSS pixels; lane geometry is derived from it. */
	fontPx: number;
	/** Seconds for a comment to cross the full width at speed 1. */
	scrollDuration: number;
	/** User speed multiplier; higher moves comments faster. */
	speed: number;
	antiCollision: boolean;
	maxOnScreen: number;
	blockScroll: boolean;
	blockTop: boolean;
	blockBottom: boolean;
	blockColored: boolean;
	/** Which part of the picture the comments may use: the whole box, or one half. */
	area: DanmakuArea;
	/**
	 * Comments accepted per second; the excess is dropped like a busy lane's. Infinity
	 * keeps every comment the lanes can hold.
	 */
	maxPerSecond: number;
}

/** Vertical band of the picture each area uses, as [from, to] fractions of its height. */
const AREA_BANDS: Record<DanmakuArea, readonly [number, number]> = {
	full: [0, 1],
	top: [0, 0.5],
	bottom: [0.5, 1],
};

/** Fixed (top/bottom) comments hold their slot for this long, like the upstream player. */
export const FIXED_DURATION = 5;

/** Lane pitch as a multiple of the font size, from girigiri's measured 21px lanes at 19.2px. */
const LANE_HEIGHT_RATIO = 1.1;
/** A time step beyond this is a seek or a source change, not playback. */
const SEEK_GAP_SECONDS = 1;
/**
 * How far the clock may step backwards before it counts as a seek. The layer reads the
 * media clock through an extrapolating wrapper that can sit a fraction of a second ahead
 * of `video.currentTime`, so pause and redraw paths regularly take a small step back —
 * wiping the screen for one of those is what made the comments intermittently blank out
 * and reappear. Only a rewind larger than this is treated as a real seek.
 */
const BACKWARD_TOLERANCE_SECONDS = 0.5;

interface ActiveItem {
	item: DanmakuItem;
	startTime: number;
	textW: number;
	/** Scroll velocity in px/s; 0 for fixed comments. */
	v: number;
	y: number;
	expireAt: number;
}

/**
 * Schedules parsed comments into lanes and reports what should be on screen at a given
 * media time. Pure bookkeeping — text measuring is injected and drawing happens in the
 * layer, so the whole scheduler runs headless under test.
 */
export class DanmakuEngine {
	private items: DanmakuTrack = [];
	private config: DanmakuEngineConfig;
	private measure: (text: string, fontPx: number) => number;
	private active: ActiveItem[] = [];
	private scheduleIndex = 0;
	private lastTime: number | null = null;
	private laneHeight = 1;
	private firstY = 0;
	private lastY = 0;
	/** Fixed and scrolling text share the same physical rows. */
	private lanes: (ActiveItem | null)[] = [];
	/** Media times of the comments accepted in the last second, for the density limit. */
	private spawnTimes: number[] = [];

	constructor(config: DanmakuEngineConfig, measure: (text: string, fontPx: number) => number) {
		this.config = { ...config };
		this.measure = measure;
		this.rebuildLanes();
	}

	setItems(items: DanmakuTrack) {
		this.items = items;
		this.reset();
	}

	/**
	 * Swaps in a new track without disturbing the comments already on screen. The offset
	 * slider shifts one track and reloads it on every drag; a full reset would blank the
	 * screen and replay it from the right edge each time.
	 */
	replaceItems(items: DanmakuTrack) {
		this.items = items;
		if (this.lastTime !== null) {
			this.scheduleIndex = lowerBound(this.items, this.lastTime);
		}
	}

	/**
	 * Settings changes apply to future spawns; a geometry change (the picture box, the
	 * font, the band) re-places the comments already flying instead of dropping them, so
	 * a fullscreen toggle or a font tweak no longer blanks the screen.
	 */
	configure(partial: Partial<DanmakuEngineConfig>) {
		const previous = this.config;
		this.config = { ...previous, ...partial };
		if (
			this.config.width !== previous.width ||
			this.config.height !== previous.height ||
			this.config.fontPx !== previous.fontPx ||
			this.config.area !== previous.area ||
			this.config.topInset !== previous.topInset ||
			(this.config.antiCollision && !previous.antiCollision)
		) {
			this.rebuildLanes();
			this.remapActive();
		}
	}

	/** Returns what to draw at media time `now`, advancing the scheduler. */
	tick(now: number): DanmakuRenderItem[] {
		if (this.lastTime === null) {
			// First frame after a reset: everything before now is already past.
			this.scheduleIndex = lowerBound(this.items, now);
		} else if (now < this.lastTime) {
			// A small step back is clock noise, not a seek: hold the last position so a
			// repaint of a paused frame redraws the same picture instead of wiping the
			// screen and letting the comments trickle back in from the right edge.
			if (this.lastTime - now > BACKWARD_TOLERANCE_SECONDS) {
				this.seekTo(now);
			} else {
				now = this.lastTime;
			}
		} else if (now - this.lastTime > SEEK_GAP_SECONDS) {
			this.seekTo(now);
		}
		this.spawn(now);
		this.lastTime = now;
		return this.render(now);
	}

	/**
	 * Re-anchors the schedule at media time `now` and re-places the comments that belong at
	 * that instant instead of starting from a blank screen: a paused seek, or any jump,
	 * otherwise showed nothing until the next comment happened to arrive, and a pause right
	 * after one looked like the layer had thrown its comments away.
	 */
	seekTo(now: number) {
		this.clearScreen();
		this.scheduleIndex = lowerBound(this.items, now - this.primeWindow());
		this.lastTime = now;
		this.spawn(now);
	}

	reset() {
		this.clearScreen();
		this.scheduleIndex = 0;
		this.lastTime = null;
	}

	private clearScreen() {
		this.active = [];
		this.lanes.fill(null);
		this.spawnTimes = [];
	}

	/** How far back a comment can still be on screen: the traverse, or a fixed comment's hold. */
	private primeWindow(): number {
		const duration = this.config.scrollDuration / Math.max(this.config.speed, 0.1);
		return Math.max(duration, FIXED_DURATION);
	}

	get activeCount(): number {
		return this.active.length;
	}

	private rebuildLanes() {
		const { height, fontPx, area } = this.config;
		this.laneHeight = Math.max(1, fontPx * LANE_HEIGHT_RATIO);
		const [from, to] = AREA_BANDS[area] ?? AREA_BANDS.full;
		const pitch = this.laneHeight;
		this.lastY = Math.max(0, height * to - pitch);
		this.firstY = Math.min(
			this.lastY,
			Math.max(height * from + pitch, this.config.topInset ?? 0),
		);
		const count = 1 + Math.floor((this.lastY - this.firstY) / pitch);
		this.lanes = new Array(count).fill(null);
	}

	/** Re-admit only the visible track, in launch order. Clamping a lost row would stack
	 * every overflow comment on the same baseline when exiting fullscreen. */
	private remapActive() {
		const previous = this.active;
		this.active = [];
		for (const { item, startTime } of previous) {
			this.place(item, startTime, this.lastTime ?? startTime);
		}
	}

	private spawn(now: number) {
		const { maxOnScreen, blockScroll, blockTop, blockBottom, blockColored, maxPerSecond } =
			this.config;
		if (isDanmakuSoaView(this.items)) {
			const view = this.items;
			const len = view.length;
			while (this.scheduleIndex < len) {
				const idx = this.scheduleIndex;
				const time = view.timeAt(idx);
				if (time > now) {
					break;
				}
				this.scheduleIndex++;
				if (this.active.length >= maxOnScreen) {
					continue;
				}
				const modeCode = view.modeCodeAt(idx);
				if (
					(modeCode === 0 && blockScroll) ||
					(modeCode === 1 && blockTop) ||
					(modeCode === 2 && blockBottom) ||
					(blockColored && view.colorU32At(idx) !== 0xffffff)
				) {
					continue;
				}
				while (this.spawnTimes.length && time - this.spawnTimes[0] >= 1) {
					this.spawnTimes.shift();
				}
				if (this.spawnTimes.length >= maxPerSecond) {
					continue;
				}
				// Decode UTF-8 text lazily ONLY for comments that pass all filters and enter view.
				const item = view.materializeAt(idx);
				if (item && this.place(item, item.time, now)) {
					this.spawnTimes.push(item.time);
				}
			}
			return;
		}
		while (this.scheduleIndex < this.items.length) {
			const item = this.items[this.scheduleIndex];
			if (item.time > now) {
				break;
			}
			this.scheduleIndex++;
			if (
				this.active.length >= maxOnScreen ||
				(item.mode === "scroll" && blockScroll) ||
				(item.mode === "top" && blockTop) ||
				(item.mode === "bottom" && blockBottom) ||
				(blockColored && item.color.toLowerCase() !== "#ffffff")
			) {
				continue;
			}
			// Seek replay and ordinary frames advance the same sliding window in media time.
			while (this.spawnTimes.length && item.time - this.spawnTimes[0] >= 1) {
				this.spawnTimes.shift();
			}
			if (this.spawnTimes.length >= maxPerSecond) {
				continue;
			}
			if (this.place(item, item.time, now)) {
				this.spawnTimes.push(item.time);
			}
		}
	}

	private place(item: DanmakuItem, startTime: number, now: number): boolean {
		const { width, fontPx, speed, scrollDuration } = this.config;
		const scrolling = item.mode === "scroll";
		const duration = scrolling ? scrollDuration / Math.max(speed, 0.1) : FIXED_DURATION;
		const expireAt = startTime + duration;
		if (expireAt <= now) {
			return false;
		}
		const textW = this.measure(item.text, fontPx);
		const v = scrolling ? (width + textW) / duration : 0;
		const lane = this.findLane(item.mode, startTime, v);
		if (lane === null) {
			return false;
		}
		const y =
			lane === this.lanes.length - 1 && (lane > 0 || item.mode === "bottom")
				? this.lastY
				: this.firstY + lane * this.laneHeight;
		const entry = { item, startTime, textW, v, y, expireAt };
		this.lanes[lane] = entry;
		this.active.push(entry);
		return true;
	}

	private findLane(mode: DanmakuItem["mode"], start: number, v: number): number | null {
		let oldest: number | null = null;
		for (let i = 0; i < this.lanes.length; i++) {
			const lane = mode === "bottom" ? this.lanes.length - 1 - i : i;
			const previous = this.lanes[lane];
			if (!previous || previous.expireAt <= start) {
				return lane;
			}
			if (!v || !previous.v) {
				continue;
			}
			if (!this.config.antiCollision) {
				if (oldest === null || previous.startTime < this.lanes[oldest]!.startTime) {
					oldest = lane;
				}
				continue;
			}
			const width = this.config.width;
			const tail = width + previous.textW - previous.v * (start - previous.startTime);
			// The previous tail must be inside the picture at launch AND clear the left
			// edge before the new head reaches it. Check both ends of the linear motion.
			if (tail + 4 <= width * Math.min(1, previous.v / v)) {
				return lane;
			}
		}
		return oldest;
	}

	private render(now: number): DanmakuRenderItem[] {
		const out: DanmakuRenderItem[] = [];
		for (let i = this.active.length - 1; i >= 0; i--) {
			const active = this.active[i];
			if (active.item.mode === "scroll") {
				const x = this.config.width - active.v * (now - active.startTime);
				if (x + active.textW <= 0) {
					this.active.splice(i, 1);
					continue;
				}
				out.push({ text: active.item.text, color: active.item.color, x, y: active.y });
			} else {
				if (active.expireAt <= now) {
					this.active.splice(i, 1);
					continue;
				}
				out.push({
					text: active.item.text,
					color: active.item.color,
					x: (this.config.width - active.textW) / 2,
					y: active.y,
				});
			}
		}
		return out;
	}
}

function lowerBound(items: DanmakuTrack, time: number): number {
	if (isDanmakuSoaView(items)) {
		const times = items.times;
		const target = time - items.timeOffset;
		let low = 0;
		let high = items.length;
		while (low < high) {
			const mid = (low + high) >> 1;
			if (times[mid] < target) {
				low = mid + 1;
			} else {
				high = mid;
			}
		}
		return low;
	}
	let low = 0;
	let high = items.length;
	while (low < high) {
		const mid = (low + high) >> 1;
		if (items[mid].time < time) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}
	return low;
}
