/** Local diagnostics only. Keep one entry per phase, without room names or URLs. */
export function measureLatest(
	label: string,
	start: number,
	detail?: Record<string, number | boolean>,
) {
	try {
		performance.clearMeasures(label);
		performance.measure(label, { start, end: performance.now(), detail });
	} catch {
		// User Timing Level 3 is optional on older players.
	}
}
