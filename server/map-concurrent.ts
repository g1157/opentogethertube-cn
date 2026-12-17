/** Preserve input order while bounding in-flight work. Already running calls may be shared. */
export async function mapConcurrent<T, R>(
	items: readonly T[],
	limit: number,
	run: (item: T) => Promise<R>,
	signal?: AbortSignal,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	async function worker(): Promise<void> {
		while (next < items.length) {
			signal?.throwIfAborted();
			const index = next++;
			results[index] = await run(items[index]);
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	signal?.throwIfAborted();
	return results;
}
