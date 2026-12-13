// Backing-store size of the comment canvas.
//
// The canvas is composited over the video, so every repaint is a whole-canvas raster plus
// a texture upload to the compositor. Cost scales with pixel count, not with how many
// comments are on screen: a 4K picture box at device pixel ratio 2 asked for a
// 7680x4320 store — 33 megapixels, 132 MB, roughly 8 GB/s of upload traffic at 60 Hz —
// for text drawn at 19 CSS pixels. On an integrated GPU that budget is spent by the
// overlay alone, and the picture starts dropping frames.

/** Never ask for more than this; 4K of backing store is already generous for text. */
export const MAX_DANMAKU_CANVAS_PIXELS = 3840 * 2160;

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
	const pixels = Math.max(1, Math.round(width * dpr)) * Math.max(1, Math.round(height * dpr));
	if (pixels <= MAX_DANMAKU_CANVAS_PIXELS) {
		return dpr;
	}
	return Math.min(
		Math.max(1, Math.floor(width * dpr)) / width,
		Math.max(1, Math.floor(height * dpr)) / height,
		MAX_DANMAKU_CANVAS_PIXELS / Math.max(width, height),
	);
}
