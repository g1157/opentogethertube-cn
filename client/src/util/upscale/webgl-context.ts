// The layer can unmount before its driver has loaded. Calling getContext at that point
// would allocate a fresh GPU context just to lose it. Track successful acquisitions only.
const contexts = new WeakMap<HTMLCanvasElement, WebGL2RenderingContext>();

export function existingContext(canvas: HTMLCanvasElement) {
	return contexts.get(canvas);
}

export function acquireContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
	const current = existingContext(canvas);
	if (current) {
		return current;
	}
	const gl = canvas.getContext("webgl2", {
		alpha: false,
		antialias: false,
		// Paused playback has no new frames. Keep the last draw across recomposition.
		preserveDrawingBuffer: true,
		// A hint only: the browser or OS may have already chosen the integrated GPU.
		powerPreference: "high-performance",
	});
	if (!gl) {
		throw new Error("WebGL2 unavailable");
	}
	contexts.set(canvas, gl);
	return gl;
}
