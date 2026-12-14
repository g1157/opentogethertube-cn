// Backing-store size of the comment canvas.
//
// Even a partial clear of a large transparent surface can be expensive to composite.
// Size the surface itself to the occupied rows, not just the rectangle we clear.

/** Never ask for more than this; 4K of backing store is already generous for text. */
export const MAX_DANMAKU_CANVAS_PIXELS = 3840 * 2160;

/** Limit supersampling, not the CSS area available for comments. */
const BAND_PIXEL_BUDGET = 1920 * 1080;

/**
 * Two device pixels per CSS pixel is supersampled well past what the eye resolves for
 * text; the third used to multiply the per-frame cost for nothing on a 3x display.
 */
export const MAX_DANMAKU_DPR = 2;

/**
 * Floor for the ratio, so an 8K picture box does not degenerate into mush that the
 * compositor then has to blow up. The pixel budget above is the real limit.
 */
export const MIN_DANMAKU_DPR = 0.5;

function pixelCount(width: number, height: number, dpr: number): number {
	return Math.max(1, Math.round(width * dpr)) * Math.max(1, Math.round(height * dpr));
}

/**
 * Device pixel ratio to size the comment canvas with: as sharp as the display asks for,
 * capped so a repaint never uploads a pathological number of pixels.
 */
export function danmakuCanvasDpr(
	devicePixelRatio: number,
	cssWidth: number,
	cssHeight: number,
): number {
	const width = Math.max(1, cssWidth);
	const height = Math.max(1, cssHeight);
	const requested = Math.max(
		MIN_DANMAKU_DPR,
		Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1,
	);
	const dpr = Math.min(
		requested,
		MAX_DANMAKU_DPR,
		Math.sqrt(MAX_DANMAKU_CANVAS_PIXELS / (width * height)),
	);
	// Match the layer's integer backing-store dimensions. Rounding both axes up can
	// exceed the budget even when the continuous area fits exactly.
	if (pixelCount(width, height, dpr) <= MAX_DANMAKU_CANVAS_PIXELS) {
		return dpr;
	}
	return Math.min(
		Math.max(1, Math.floor(width * dpr)) / width,
		Math.max(1, Math.floor(height * dpr)) / height,
		MAX_DANMAKU_CANVAS_PIXELS / Math.max(width, height),
	);
}

/** Keep the picture's DPR when possible. Under pressure, use stable tiers rather than
 * rescaling every moving glyph to a new fractional width as each band fills up. */
export function danmakuBandDpr(frameDpr: number, width: number, height: number): number {
	if (frameDpr <= 1 || pixelCount(width, height, frameDpr) <= BAND_PIXEL_BUDGET) {
		return frameDpr;
	}
	return frameDpr > 1.5 && pixelCount(width, height, 1.5) <= BAND_PIXEL_BUDGET ? 1.5 : 1;
}

/** Enclose a nonempty frame in eighths of the picture so individual lanes can come
 * and go without reallocating the canvas. Positions remain relative to the picture. */
export function danmakuCanvasBand(items: readonly { y: number }[], height: number, fontPx: number) {
	let first = height;
	let last = 0;
	for (const { y } of items) {
		first = Math.min(first, y);
		last = Math.max(last, y);
	}
	// Leave space for the outline, padded sprite and direct-text fallback on both edges.
	const step = Math.ceil(height / 8);
	const top = Math.max(0, Math.floor((first - fontPx / 2) / step) * step);
	const bottom = Math.min(height, Math.ceil((last + fontPx * 2) / step) * step);
	return { top, height: bottom - top };
}
