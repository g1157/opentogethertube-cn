import { decodeDanmakuSoaBinary } from "ott-common/danmaku-soa";
import type { DanmakuItem } from "./parse";
import { parseDanmakuXml } from "./parse";

interface PendingJob {
	resolve: (items: DanmakuItem[] | null) => void;
	reject: (error: Error) => void;
}

let worker: Worker | null | undefined;
let workerCrashes = 0;
let workerRetryAfterMs = 0;
const MAX_WORKER_RETRIES = 3;
const WORKER_RETRY_COOLDOWN_MS = 10_000;
let nextJobId = 1;
const pending = new Map<number, PendingJob>();

function resetFailedWorker(created: Worker, reason: string) {
	for (const job of pending.values()) {
		job.reject(new Error(reason));
	}
	pending.clear();
	created.terminate();
	workerCrashes += 1;
	if (workerCrashes >= MAX_WORKER_RETRIES) {
		worker = null;
	} else {
		worker = undefined;
		workerRetryAfterMs = Date.now() + WORKER_RETRY_COOLDOWN_MS;
	}
}

function getParseWorker(): Worker | null {
	if (worker !== undefined) {
		return worker;
	}
	if (Date.now() < workerRetryAfterMs) {
		return null;
	}
	if (typeof Worker === "undefined") {
		worker = null;
		return null;
	}
	try {
		const created = new Worker(new URL("./parse-worker.ts", import.meta.url), {
			type: "module",
		});
		created.onmessage = (
			event: MessageEvent<{
				id: number;
				ok: boolean;
				items?: DanmakuItem[] | null;
				error?: string;
			}>,
		) => {
			const job = pending.get(event.data.id);
			if (!job) {
				return;
			}
			pending.delete(event.data.id);
			if (event.data.ok) {
				job.resolve(event.data.items ?? null);
			} else {
				job.reject(new Error(event.data.error ?? "Worker danmaku parse failed"));
			}
		};
		created.onerror = () => {
			resetFailedWorker(created, "Danmaku worker crashed");
		};
		created.onmessageerror = () => {
			resetFailedWorker(created, "Danmaku worker message deserialization failed");
		};
		worker = created;
		return worker;
	} catch {
		worker = null;
		return null;
	}
}

function runWorkerJob(
	w: Worker,
	send: (id: number) => void,
	signal?: AbortSignal,
): Promise<DanmakuItem[] | null> {
	if (signal?.aborted) {
		return Promise.reject(new Error("Danmaku parse aborted"));
	}
	const id = nextJobId++;
	return new Promise<DanmakuItem[] | null>((resolve, reject) => {
		const onAbort = () => {
			if (pending.delete(id)) {
				reject(new Error("Danmaku parse aborted"));
			}
		};
		const cleanup = () => {
			signal?.removeEventListener("abort", onAbort);
		};
		pending.set(id, {
			resolve: items => {
				cleanup();
				resolve(items);
			},
			reject: err => {
				cleanup();
				reject(err);
			},
		});
		signal?.addEventListener("abort", onAbort, { once: true });
		try {
			send(id);
		} catch (err) {
			pending.delete(id);
			cleanup();
			reject(err instanceof Error ? err : new Error(String(err)));
		}
	});
}

/**
 * Offloads large danmaku XML/JSON parsing to a dedicated Web Worker so video playback and
 * WebGPU/WebGL2 upscaling never drop frames during 100k-comment track loads.
 * Falls back cleanly to synchronous parsing in non-Worker environments or mixed-CDATA XML.
 */
export async function parseDanmakuOffThread(
	kind: "xml" | "json",
	body: string,
	fallbackJson: (text: string) => DanmakuItem[] | null,
	signal?: AbortSignal,
): Promise<DanmakuItem[] | null> {
	// Mixed CDATA/comment XML keeps DOMParser semantics when `<!` appears in browser context.
	if (kind === "xml" && body.includes("<!")) {
		return parseDanmakuXml(body);
	}
	// Small payloads (< 64 KiB) parse in < 1ms without postMessage cloning overhead.
	if (body.length < 64 * 1024) {
		return kind === "json" ? fallbackJson(body) : parseDanmakuXml(body);
	}
	const w = getParseWorker();
	if (!w) {
		return kind === "json" ? fallbackJson(body) : parseDanmakuXml(body);
	}
	return runWorkerJob(w, id => w.postMessage({ id, kind, body }), signal);
}

/**
 * Decodes a compact binary SoA danmaku payload (`application/x-ott-danmaku-soa`) emitted by
 * Rust `ott-native`, transferring the `ArrayBuffer` zero-copy to the Web Worker for large tracks.
 */
export async function parseDanmakuSoaOffThread(
	bytes: Uint8Array,
	signal?: AbortSignal,
): Promise<DanmakuItem[] | null> {
	if (bytes.byteLength < 64 * 1024) {
		return decodeDanmakuSoaBinary(bytes);
	}
	const w = getParseWorker();
	if (!w) {
		return decodeDanmakuSoaBinary(bytes);
	}
	const buffer =
		bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
			? bytes.buffer
			: bytes.slice().buffer;
	return runWorkerJob(w, id => w.postMessage({ id, kind: "soa", buffer }, [buffer]), signal);
}
