import { ref } from "vue";
import { playerCoordinates } from "./player-coordinates";

interface PlayerGestureOptions {
	getPosition(): number;
	getBounds(): { start: number; end: number } | null;
	getSeekStep(): number;
	canSeek(): boolean;
	isPlaying(): boolean;
	onTap(): void;
	onDoubleTap(): void;
	onDoubleClick(): void;
	onSeek(position: number): void;
	onSeekDenied(): void;
	onHoldStart(): boolean;
	onHoldEnd(): void;
	/**
	 * Whether a vertical drag may adjust the picture levels (brightness on the left half,
	 * volume on the right) instead of scrolling the page. Only meaningful in fullscreen,
	 * where there is nothing to scroll.
	 */
	canAdjustLevels?(): boolean;
	onLevelStart?(side: LevelSide): void;
	/**
	 * `delta` is the drag since the previous report, as a fraction of the player's height;
	 * up is positive. Reports are incremental on purpose: the caller accumulates them, so
	 * the finger can keep pulling (or come back) without the screen edge becoming a limit.
	 */
	onLevelMove?(side: LevelSide, delta: number): void;
	onLevelEnd?(side: LevelSide): void;
}

export type LevelSide = "left" | "right";

interface Gesture {
	id: number;
	pointerType: string;
	element: HTMLElement;
	axes: ReturnType<typeof playerCoordinates>;
	x: number;
	y: number;
	position: number;
	startedAt: number;
	doubleTap: boolean;
	moved: boolean;
	phase: "pending" | "swiping" | "holding" | "levels" | "cancelled";
	/** Levels phase only: the last reported Y and how tall the surface is. */
	levelLastY?: number;
	levelHeight?: number;
	levelSide?: LevelSide;
}

/** A single pointer owns a gesture. Only pointer-up commits a horizontal seek. */
export function createPlayerGestures(options: PlayerGestureOptions) {
	const preview = ref<{ position: number; delta: number } | null>(null);
	let gesture: Gesture | null = null;
	let holdTimer: ReturnType<typeof setTimeout> | null = null;
	let clickTimer: ReturnType<typeof setTimeout> | null = null;
	let lastClick: { x: number; y: number; time: number; pointerType: string } | null = null;

	function clearHoldTimer() {
		if (holdTimer !== null) {
			clearTimeout(holdTimer);
		}
		holdTimer = null;
	}

	function clearClickTimer() {
		if (clickTimer !== null) {
			clearTimeout(clickTimer);
		}
		clickTimer = null;
		lastClick = null;
	}

	function releasePointer(current: Gesture | null) {
		if (current?.element.hasPointerCapture?.(current.id)) {
			current.element.releasePointerCapture(current.id);
		}
	}

	/** Drag since the last report, in player-heights; up is positive. */
	function levelDelta(current: Gesture, clientY: number): number {
		const from = current.levelLastY ?? clientY;
		current.levelLastY = clientY;
		return (from - clientY) / Math.max(1, current.levelHeight ?? 1);
	}

	function cancel() {
		clearHoldTimer();
		clearClickTimer();
		const current = gesture;
		gesture = null;
		preview.value = null;
		if (current?.phase === "holding") {
			options.onHoldEnd();
		} else if (current?.phase === "levels") {
			options.onLevelEnd?.(current.levelSide ?? "left");
		}
		releasePointer(current);
	}

	function pointerDown(event: PointerEvent) {
		if (!event.isPrimary || (gesture && gesture.id !== event.pointerId)) {
			cancel();
			return;
		}
		if (event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) {
			return;
		}
		// Leave system edge navigation and multi-finger gestures to the browser.
		if (
			event.pointerType !== "mouse" &&
			(event.clientX < 24 || event.clientX > window.innerWidth - 24)
		) {
			return;
		}
		const doubleTap = !!(
			lastClick &&
			lastClick.pointerType === event.pointerType &&
			Date.now() - lastClick.time < 280 &&
			Math.hypot(event.clientX - lastClick.x, event.clientY - lastClick.y) <
				(event.pointerType === "mouse" ? 12 : 32)
		);
		if (lastClick) {
			// The previous tap already toggled the controls; undo that for a double tap so
			// the pair acts as play/pause instead.
			clearClickTimer();
			if (doubleTap) {
				options.onTap();
			}
		}
		const axes = playerCoordinates(event.currentTarget);
		gesture = {
			id: event.pointerId,
			pointerType: event.pointerType,
			element: event.currentTarget,
			axes,
			x: axes.x(event),
			y: axes.y(event),
			position: options.getPosition(),
			startedAt: Date.now(),
			doubleTap,
			moved: false,
			phase: "pending",
		};
		event.currentTarget.setPointerCapture?.(event.pointerId);
		if (options.isPlaying()) {
			holdTimer = setTimeout(() => {
				holdTimer = null;
				if (gesture?.phase !== "pending" || gesture.moved) {
					return;
				}
				clearClickTimer();
				gesture.phase = options.onHoldStart() ? "holding" : "cancelled";
			}, 500);
		}
	}

	function pointerMove(event: PointerEvent) {
		const current = gesture;
		if (!current || current.id !== event.pointerId) {
			return;
		}
		// The levels gesture follows the finger anywhere on the screen; the other phases
		// stand down when the pointer leaves the surface (a seek preview makes no sense off
		// the picture). Leaving used to kill a level drag halfway through.
		if (current.phase !== "levels") {
			const bounds = current.element.getBoundingClientRect();
			if (
				event.clientX < bounds.left ||
				event.clientX > bounds.right ||
				event.clientY < bounds.top ||
				event.clientY > bounds.bottom
			) {
				cancel();
				return;
			}
		}
		if (current.phase === "holding" || current.phase === "cancelled") {
			return;
		}
		const { axes } = current;
		const y = axes.y(event);
		if (current.phase === "levels") {
			event.preventDefault();
			options.onLevelMove?.(current.levelSide ?? "left", levelDelta(current, y));
			return;
		}
		const dx = axes.x(event) - current.x;
		const dy = y - current.y;
		if (Math.hypot(dx, dy) > 10) {
			current.moved = true;
			clearHoldTimer();
			clearClickTimer();
		}
		// Mouse drags are not touch swipes or level gestures; mark them moved above so a
		// release is never mistaken for a click/double-click, then stop here.
		if (current.pointerType === "mouse") {
			return;
		}
		if (current.phase === "pending" && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
			// Fullscreen has nothing to scroll, so a vertical drag there belongs to the
			// levels; anywhere else it stands down and lets the page move instead.
			if (options.canAdjustLevels?.()) {
				const bounds = current.element.getBoundingClientRect();
				current.phase = "levels";
				current.levelLastY = current.y;
				current.levelHeight = Math.max(1, axes.height(bounds));
				current.levelSide =
					current.x < axes.left(bounds) + axes.width(bounds) / 2 ? "left" : "right";
				event.preventDefault();
				options.onLevelStart?.(current.levelSide);
				options.onLevelMove?.(current.levelSide, levelDelta(current, y));
				return;
			}
			current.phase = "cancelled";
			return;
		}
		if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.4) {
			preview.value = null;
			return;
		}
		const range = options.getBounds();
		if (!range) {
			current.phase = "cancelled";
			return;
		}
		if (!options.canSeek()) {
			current.phase = "cancelled";
			options.onSeekDenied();
			return;
		}
		current.phase = "swiping";
		event.preventDefault();
		const position = Math.min(
			range.end,
			Math.max(range.start, current.position + Math.sign(dx) * options.getSeekStep()),
		);
		preview.value = { position, delta: position - current.position };
	}

	function pointerUp(event: PointerEvent) {
		const current = gesture;
		if (!current || current.id !== event.pointerId) {
			return;
		}
		clearHoldTimer();
		gesture = null;
		const target = preview.value;
		preview.value = null;
		if (current.phase === "levels") {
			options.onLevelEnd?.(current.levelSide ?? "left");
		} else if (current.phase === "holding") {
			options.onHoldEnd();
		} else if (current.phase === "swiping" && target && options.canSeek()) {
			const range = options.getBounds();
			if (range) {
				options.onSeek(Math.min(range.end, Math.max(range.start, target.position)));
			}
		} else if (
			current.phase === "pending" &&
			!current.moved &&
			Date.now() - current.startedAt < 500
		) {
			if (current.doubleTap) {
				if (current.pointerType === "mouse") {
					options.onDoubleClick();
				} else {
					options.onDoubleTap();
				}
			} else {
				clearClickTimer();
				lastClick = {
					x: event.clientX,
					y: event.clientY,
					time: Date.now(),
					pointerType: current.pointerType,
				};
				// Toggle immediately; a double tap rolls the toggle back on its second press.
				options.onTap();
				clickTimer = setTimeout(() => {
					clearClickTimer();
				}, 280);
			}
		}
		releasePointer(current);
	}

	function pointerCancel(event: PointerEvent) {
		if (gesture?.id === event.pointerId) {
			cancel();
		}
	}

	/**
	 * Leaving the surface ends the seek preview, but a level drag may roam: the finger can
	 * cross the element's edge while the gesture is still the viewer's own.
	 */
	function pointerLeave(event: PointerEvent) {
		if (gesture?.id === event.pointerId && gesture.phase !== "levels") {
			cancel();
		}
	}

	return { preview, pointerDown, pointerMove, pointerUp, pointerCancel, pointerLeave, cancel };
}
