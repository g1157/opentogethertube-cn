// A caller may leave without cancelling the shared grant for other rooms.
export async function waitWithin(
	ms: number,
	signal?: AbortSignal,
	work?: Promise<void>,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stop!: () => void;
	const expired = new Promise<void>(resolve => {
		stop = resolve;
		timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", stop, { once: true });
	});
	try {
		await (work ? Promise.race([work, expired]) : expired);
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", stop);
	}
}
