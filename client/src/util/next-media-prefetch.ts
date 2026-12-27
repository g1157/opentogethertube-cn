import { measureLatest } from "./performance";
import type { QueueItem } from "ott-common/models/video";
import { referrerPolicyValue } from "./media-access";

/** How close to the end of the current item the next one starts warming. */
export const PREFETCH_LEAD_SECONDS = 30;
/** Enough of a progressive file to cover DNS, TLS and the first range request. */
export const PREFETCH_BYTES = 262_144;
/** A host that ignores Range must not keep a warm-up socket alive forever. */
const PREFETCH_TIMEOUT_MS = 8_000;

export interface MediaCandidate {
	key: string;
	service: string;
	/** Playable URL, or null when the item plays through an embedded player. */
	url: string | null;
	/** Probed requirement of the source's host, so the warm-up request matches playback. */
	referrerPolicy?: string;
}

/** Resolve the next queue item the way the player would, without starting it. */
export function resolveMediaCandidate(item: QueueItem | null | undefined): MediaCandidate | null {
	if (!item?.id || !item.service) {
		return null;
	}
	const key = `${item.service}:${item.id}`;
	const referrerPolicy = item.mediaAccess?.referrerPolicy;
	switch (item.service) {
		case "hls":
		case "reddit":
		case "tubi":
		case "pluto":
			return { key, service: item.service, url: item.hls_url ?? item.id, referrerPolicy };
		case "dash":
			return { key, service: item.service, url: item.dash_url ?? item.id, referrerPolicy };
		case "direct":
		case "googledrive":
			return { key, service: item.service, url: item.src_url ?? item.id, referrerPolicy };
		case "odysee":
			if (item.mime?.includes("mpegurl")) {
				return { key, service: item.service, url: item.hls_url ?? item.id, referrerPolicy };
			}
			if (item.mime?.includes("mp4")) {
				return { key, service: item.service, url: item.src_url ?? item.id, referrerPolicy };
			}
			return null;
		default:
			// YouTube, Vimeo and PeerTube play inside an iframe; there is nothing to warm.
			return null;
	}
}

interface NextMediaPrefetchOptions {
	/** Seconds left on the current item, or null when the length is unknown. */
	getRemainingSeconds: () => number | null;
	getNext: () => QueueItem | null | undefined;
	/** Skip the warm-up while the current player is already short on buffer. */
	canWarm?: () => boolean;
	fetchImpl?: typeof fetch;
}

/**
 * Warms the connection and the OS/browser cache for whatever plays next, so the room's
 * switch does not pay for DNS, TLS and the first range request in front of everyone.
 * Nothing here starts playback or loads a whole file.
 */
/** Maximum bytes read from an HLS playlist to locate its init map and first segment. */
const PREFETCH_PLAYLIST_BYTES = 64 * 1024;
const HLS_LINE_SPLIT_RE = /\r?\n/;
const HLS_MAP_URI_RE = /\bURI="([^"]+)"/i;

function extractHlsFirstTargets(playlistText: string, baseUrl: string): string[] {
	const targets: string[] = [];
	let expectSegment = false;
	for (const rawLine of playlistText.split(HLS_LINE_SPLIT_RE)) {
		const line = rawLine.trim();
		if (!line) {
			continue;
		}
		if (line.startsWith("#")) {
			if (line.startsWith("#EXT-X-MAP:")) {
				const match = HLS_MAP_URI_RE.exec(line);
				if (match) {
					try {
						targets.push(new URL(match[1], baseUrl).href);
					} catch {
						// ignore malformed relative URI
					}
				}
			} else if (line.startsWith("#EXTINF:")) {
				expectSegment = true;
			}
			continue;
		}
		if (expectSegment) {
			try {
				targets.push(new URL(line, baseUrl).href);
			} catch {
				// ignore malformed relative URI
			}
			break;
		}
	}
	return targets;
}

export function createNextMediaPrefetch(options: NextMediaPrefetchOptions) {
	const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;
	let attemptedKey: string | null = null;
	let inFlight: AbortController | null = null;

	async function warm(candidate: MediaCandidate) {
		if (!candidate.url) {
			return;
		}
		// Abort any previously in-flight warm-up so queue reordering never leaks an un-abortable controller.
		inFlight?.abort();
		const started = performance.now();
		let read = 0;
		let ok = false;
		const controller = new AbortController();
		inFlight = controller;
		const signal = controller.signal;
		const policy = referrerPolicyValue(candidate.referrerPolicy);
		const timer = setTimeout(() => controller.abort(), PREFETCH_TIMEOUT_MS);
		timer.unref?.();
		let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
		const cancelOnAbort = () => {
			void reader?.cancel().catch(() => undefined);
		};
		signal.addEventListener("abort", cancelOnAbort, { once: true });
		try {
			const response = await fetchImpl(
				candidate.url,
				policy
					? candidate.service === "direct" || candidate.service === "googledrive"
						? {
								headers: { Range: `bytes=0-${PREFETCH_BYTES - 1}` },
								referrerPolicy: policy,
								signal,
							}
						: { referrerPolicy: policy, signal }
					: candidate.service === "direct" || candidate.service === "googledrive"
						? { headers: { Range: `bytes=0-${PREFETCH_BYTES - 1}` }, signal }
						: { signal },
			);
			if (!response.ok || !response.body) {
				await response.body?.cancel().catch(() => undefined);
				return;
			}
			ok = true;
			if (candidate.service === "hls") {
				// Read the leading playlist bytes and warm the init map + first segment (e.g., triggering
				// transcoder segment 0 generation before the episode switches so playback starts instantly).
				reader = response.body.getReader();
				const chunks: Uint8Array[] = [];
				let playlistBytes = 0;
				while (playlistBytes < PREFETCH_PLAYLIST_BYTES && !signal.aborted) {
					const chunk = await reader.read();
					if (chunk.done) {
						break;
					}
					chunks.push(chunk.value);
					playlistBytes += chunk.value.byteLength;
				}
				await reader.cancel().catch(() => undefined);
				if (playlistBytes > 0 && !signal.aborted) {
					const merged = new Uint8Array(playlistBytes);
					let offset = 0;
					for (const part of chunks) {
						merged.set(part, offset);
						offset += part.byteLength;
					}
					const playlistText = new TextDecoder().decode(merged);
					const targets = extractHlsFirstTargets(playlistText, candidate.url);
					for (const targetUrl of targets) {
						if (signal.aborted) {
							break;
						}
						try {
							const segResp = await fetchImpl(targetUrl, {
								...(policy ? { referrerPolicy: policy } : {}),
								signal,
							});
							await segResp.body?.cancel().catch(() => undefined);
						} catch {
							// best-effort warm-up
						}
					}
				}
				return;
			}
			if (candidate.service !== "direct" && candidate.service !== "googledrive") {
				// A manifest is fetched again by the real player; headers already warmed DNS/TLS.
				await response.body.cancel().catch(() => undefined);
				return;
			}
			reader = response.body.getReader();

			while (read < PREFETCH_BYTES && !signal.aborted) {
				const chunk = await reader.read();
				if (chunk.done) {
					break;
				}
				read += chunk.value.byteLength;
			}
			// Do not spend the room's bandwidth on a host that ignores Range.
			await reader.cancel().catch(() => undefined);
		} catch {
			// A prefetch that fails is simply a prefetch that did not help.
		} finally {
			measureLatest("ott:next-media-prefetch", started, {
				bytesRead: read,
				headersOk: ok,
				aborted: signal.aborted,
			});
			signal.removeEventListener("abort", cancelOnAbort);
			clearTimeout(timer);
			if (inFlight === controller) {
				inFlight = null;
			}
		}
	}

	return {
		tick() {
			const remaining = options.getRemainingSeconds();
			const connection =
				typeof navigator === "undefined"
					? undefined
					: (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
			if (
				remaining === null ||
				remaining < 0 ||
				remaining > PREFETCH_LEAD_SECONDS ||
				connection?.saveData ||
				(options.canWarm && !options.canWarm())
			) {
				// Keep the attempted key: fluctuating throughput must not restart this download.
				inFlight?.abort();
				inFlight = null;
				return;
			}
			const candidate = resolveMediaCandidate(options.getNext());
			if (!candidate || candidate.key === attemptedKey) {
				return;
			}
			attemptedKey = candidate.key;
			void warm(candidate);
		},
		/** The room moved on; abort the old warm-up and allow the next item to warm. */
		reset() {
			inFlight?.abort();
			inFlight = null;
			attemptedKey = null;
		},
	};
}
