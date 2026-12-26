/**
 * Session memory of which media hosts allow cross-origin reads. The server records this as
 * metadata when a link is added, and a live fallback adds the verdict for anything it did
 * not know, so a source that cannot be read cross-origin is never tried that way twice.
 */
const verdicts = new Map<string, boolean>();

function originOf(url: string): string | null {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

export function rememberedCors(url: string): boolean | undefined {
	const origin = originOf(url);
	return origin ? verdicts.get(origin) : undefined;
}

export function rememberCors(url: string, allows: boolean): void {
	const origin = originOf(url);
	if (!origin) {
		return;
	}
	// A crossorigin load that already succeeded is stronger evidence than a later
	// transient failure; never let the failure turn enhancement off for the origin.
	if (!allows && verdicts.get(origin) === true) {
		return;
	}
	verdicts.set(origin, allows);
}

/**
 * Resolve whether the browser may read the source cross-origin. An explicit server verdict
 * that CORS is allowed wins over a provisional session denial, and a confirmed session load
 * wins over a stale server denial. Only when neither side has spoken do we assume allowed.
 */
export function resolveCorsAllowed(url: string, serverAllows?: boolean): boolean {
	const remembered = rememberedCors(url);
	if (remembered === true || serverAllows === true) {
		return true;
	}
	if (remembered === false) {
		return false;
	}
	return serverAllows !== false;
}

/** Tests only: forget every verdict so a spec does not leak into the next one. */
export function forgetCorsVerdicts(): void {
	verdicts.clear();
}
