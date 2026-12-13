import { ref } from "vue";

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
	rotated: boolean;
	x: number;
	y: number;
	position: number;
	startedAt: number;
	doubleTap: boolean;
	moved: boolean;
	phase: "pending" | "swiping" | "holding" | "levels" | "cancelled";
	/** Levels phase only: the last reported player-vertical coordinate and how tall the surface is. */
	levelLastY?: number;
	levelHeight?: number;
	levelSide?: LevelSide;
}

/**
 * Under iOS's 90deg clockwise `.player-rotated` fallback, visual right runs down viewport Y
 * and visual down runs left along viewport -X. Map raw viewport coordinates into the player's
 * own visual axes so horizontal seek and vertical brightness/volume keep matching what the user sees.
 */
function isRotatedSurface(element: HTMLElement): boolean {
	return element.closest(".player-rotated") !== null;
}

function toVisualDelta(rawDx: number, rawDy: number, rotated: boolean): { dx: number; dy: number } {
	return rotated ? { dx: rawDy, dy: -rawDx } : { dx: rawDx, dy: rawDy };
}

function toVisualAxisY(clientX: number, clientY: number, rotated: boolean): number {
	return rotated ? -clientX : clientY;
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
	function levelDelta(current: Gesture, clientX: number, clientY: number): number {
		const axisY = toVisualAxisY(clientX, clientY, current.rotated);
		const from = current.levelLastY ?? axisY;
		current.levelLastY = axisY;
		return (from - axisY) / Math.max(1, current.levelHeight ?? 1);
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
		gesture = {
			id: event.pointerId,
			pointerType: event.pointerType,
			element: event.currentTarget,
			rotated: isRotatedSurface(event.currentTarget),
			x: event.clientX,
			y: event.clientY,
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
		if (current.phase === "levels") {
			event.preventDefault();
			options.onLevelMove?.(
				current.levelSide ?? "left",
				levelDelta(current, event.clientX, event.clientY),
			);
			return;
		}
		const { dx, dy } = toVisualDelta(
			event.clientX - current.x,
			event.clientY - current.y,
			current.rotated,
		);
		if (Math.hypot(dx, dy) > 10) {
			current.moved = true;
			clearHoldTimer();
			clearClickTimer();
		}
		if (
			current.phase === "pending" &&
			current.pointerType !== "mouse" &&
			Math.abs(dy) > 10 &&
			Math.abs(dy) > Math.abs(dx)
		) {
			// Fullscreen has nothing to scroll, so a vertical touch drag there belongs to the
			// levels; anywhere else it stands down and lets the page move instead.
			if (options.canAdjustLevels?.()) {
				const bounds = current.element.getBoundingClientRect();
				current.phase = "levels";
				current.levelLastY = toVisualAxisY(current.x, current.y, current.rotated);
				current.levelHeight = Math.max(1, current.rotated ? bounds.width : bounds.height);
				current.levelSide = current.rotated
					? current.y < bounds.top + bounds.height / 2
						? "left"
						: "right"
					: current.x < bounds.left + bounds.width / 2
						? "left"
						: "right";
				event.preventDefault();
				options.onLevelStart?.(current.levelSide);
				options.onLevelMove?.(
					current.levelSide,
					levelDelta(current, event.clientX, event.clientY),
				);
				return;
			}
			current.phase = "cancelled";
			return;
		}
		// Mouse drags are not touch swipes; dragging sliders has its own event surface.
		if (current.pointerType === "mouse") {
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
