import { createRequire } from "node:module";
import { getLogger } from "./logger.js";
import childProcess from "node:child_process";
import axios, { type AxiosResponse } from "axios";
import type { Stream } from "node:stream";
import type { Readable } from "node:stream";
import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import net from "node:net";
import { tmpdir as systemTempDirectory } from "node:os";
import { pipeline } from "node:stream/promises";
import { Counter } from "prom-client";
import { FfprobeError, FfprobeTimeoutError } from "./exceptions.js";
import { getNativeAddon } from "./native-bridge.js";
import { conf } from "./ott-config.js";
const log = getLogger("infoextract/ffprobe");

// Hard ffprobe cap. Duration/mime probing must never wedge a slow source
// onto the room tick for long; a probe that fails fast degrades to no length.
// Hex form of an IPv4-mapped address: ::ffff:7f00:1 is 127.0.0.1 without dots.
const IPV6_HOST_BRACKETS = /^\[|\]$/g;
const IPV6_GROUP_PATTERN = /^[0-9a-f]{1,4}$/;
const MAX_FFPROBE_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_FFPROBE_STDERR_BYTES = 64 * 1024;

const FFPROBE_TIMEOUT_MS = 20000;
/** Only redirect headers are needed here; keep the resolver's share of the probe budget short. */
const MEDIA_RESOLVE_TIMEOUT_MS = 5000;

const ffprobeMaxRedirectsCache = new Map<string, boolean>();

function supportsFfprobeMaxRedirects(ffprobePath: string): boolean {
	const cached = ffprobeMaxRedirectsCache.get(ffprobePath);
	if (cached !== undefined) {
		return cached;
	}
	let supported = false;
	try {
		const help = childProcess.execFileSync(
			ffprobePath,
			["-hide_banner", "-h", "protocol=http"],
			{
				encoding: "utf8",
				timeout: 3000,
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		supported = help.includes("-max_redirects");
	} catch {
		supported = false;
	}
	ffprobeMaxRedirectsCache.set(ffprobePath, supported);
	return supported;
}

function ipv4ToUint32(ip: string): number | null {
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
		return null;
	}
	return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function uint32ToIpv4(value: number): string {
	return `${(value >>> 24) & 0xff}.${(value >>> 16) & 0xff}.${(value >>> 8) & 0xff}.${value & 0xff}`;
}

function parseIpv6ToBigInt(address: string): bigint | null {
	let normalized = address.toLowerCase().split("%")[0];
	const lastColon = normalized.lastIndexOf(":");
	if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
		const v4 = ipv4ToUint32(normalized.slice(lastColon + 1));
		if (v4 === null) {
			return null;
		}
		const hi = ((v4 >>> 16) & 0xffff).toString(16);
		const lo = (v4 & 0xffff).toString(16);
		normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
	}
	const halves = normalized.split("::");
	if (halves.length > 2) {
		return null;
	}
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	if (halves.length === 1 && left.length !== 8) {
		return null;
	}
	if (halves.length === 2 && left.length + right.length >= 8) {
		return null;
	}
	const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
	const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
	if (groups.length !== 8) {
		return null;
	}
	let result = 0n;
	for (const group of groups) {
		if (!IPV6_GROUP_PATTERN.test(group)) {
			return null;
		}
		result = (result << 16n) | BigInt(Number.parseInt(group, 16));
	}
	return result;
}

/** Reject private, loopback, link-local and other non-public targets for user supplied URLs. */
export function isPrivateAddress(address: string): boolean {
	const native = getNativeAddon();
	if (native) {
		return native.isPrivateAddress(address);
	}
	const bare = address.trim().replace(IPV6_HOST_BRACKETS, "").split("%")[0];
	if (net.isIPv4(bare)) {
		const [a, b, c] = bare.split(".").map(Number);
		return (
			a === 0 ||
			a === 10 ||
			a === 127 ||
			(a === 100 && b >= 64 && b <= 127) ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			// RFC 6890 special ranges: IETF protocol assignments, TEST-NET-1/2/3, 6to4 relay, benchmarks
			(a === 192 && b === 0 && (c === 0 || c === 2)) ||
			(a === 192 && b === 88 && c === 99) ||
			(a === 198 && (b === 18 || b === 19)) ||
			(a === 198 && b === 51 && c === 100) ||
			(a === 203 && b === 0 && c === 113) ||
			a >= 224
		);
	}
	if (net.isIPv6(bare)) {
		const value = parseIpv6ToBigInt(bare);
		if (value === null) {
			return true;
		}
		if (value === 0n || value === 1n) {
			return true; // :: and ::1
		}
		const top96 = value >> 32n;
		if (top96 === 0n) {
			return true; // ::/96 deprecated IPv4-compatible
		}
		if (top96 === 0xffffn) {
			return isPrivateAddress(uint32ToIpv4(Number(value & 0xffffffffn)));
		}
		if (top96 === 0x0064ff9b0000000000000000n) {
			return isPrivateAddress(uint32ToIpv4(Number(value & 0xffffffffn))); // 64:ff9b::/96 NAT64
		}
		const top48 = value >> 80n;
		if (top48 === 0x0064ff9b0001n) {
			return true; // 64:ff9b:1::/48 local-use NAT64
		}
		const top64 = value >> 64n;
		if (top64 === 0x0100000000000000n) {
			return true; // 100::/64 discard
		}
		const top32 = value >> 96n;
		if (top32 === 0x20010000n || top32 === 0x20010db8n) {
			return true; // 2001::/32 Teredo, 2001:db8::/32 documentation
		}
		const top16 = Number(value >> 112n);
		return (
			top16 === 0x2002 || // 2002::/16 6to4
			(top16 & 0xfe00) === 0xfc00 || // fc00::/7 ULA
			(top16 & 0xffc0) === 0xfe80 || // fe80::/10 link-local
			(top16 & 0xffc0) === 0xfec0 || // fec0::/10 deprecated site-local
			(top16 & 0xff00) === 0xff00 // ff00::/8 multicast
		);
	}
	return true;
}

/**
 * Guards direct probes against SSRF via user supplied media URLs.
 * Resolution here can race a re-resolve inside ffprobe, but it blocks the practical cases.
 */
export async function assertPublicMediaUrl(uri: string): Promise<void> {
	if (process.env.NODE_ENV === "test") {
		// Unit tests intentionally probe a loopback fixture server.
		return;
	}
	const url = new URL(uri);
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw new Error(`Unsupported media URL protocol: ${url.protocol}`);
	}
	// WHATWG URL keeps brackets on IPv6 hostnames; DNS treats them as a hostname,
	// not an address. Literal addresses need no lookup and must be rejected immediately.
	const hostname = url.hostname.replace(IPV6_HOST_BRACKETS, "");
	if (net.isIP(hostname)) {
		if (isPrivateAddress(hostname)) {
			throw new Error("Media URL resolves to a private or local address");
		}
		return;
	}
	let lookupTimer: NodeJS.Timeout | undefined;
	const lookupTimeout = new Promise<never>((_resolve, reject) => {
		lookupTimer = setTimeout(
			() => reject(new Error("Media DNS lookup timed out")),
			MEDIA_RESOLVE_TIMEOUT_MS,
		);
	});
	let resolved;
	try {
		resolved = await Promise.race([dns.lookup(hostname, { all: true }), lookupTimeout]);
	} finally {
		clearTimeout(lookupTimer);
	}
	if (resolved.length === 0) {
		throw new Error("Media URL host did not resolve");
	}
	for (const { address } of resolved) {
		if (isPrivateAddress(address)) {
			throw new Error("Media URL resolves to a private or local address");
		}
	}
}

export interface PublicMediaAgentOptions {
	enforceInTest?: boolean;
}

/**
 * Build short-lived HTTP(S) agents whose DNS lookup validates every resolved IP before
 * returning it to Node's socket, closing DNS-rebinding TOCTOU between pre-check and connect.
 */
export function createPublicMediaAgents(opts: PublicMediaAgentOptions = {}): {
	httpAgent: http.Agent;
	httpsAgent: https.Agent;
} {
	const shouldEnforce = process.env.NODE_ENV !== "test" || Boolean(opts.enforceInTest);
	const lookup: net.LookupFunction | undefined = shouldEnforce
		? (hostname, options, callback) => {
				const bare = hostname.trim().replace(IPV6_HOST_BRACKETS, "");
				if (net.isIP(bare)) {
					if (isPrivateAddress(bare)) {
						callback(new Error("Media URL resolves to a private or local address"), "");
						return;
					}
					const family = net.isIPv6(bare) ? 6 : 4;
					if (options?.all) {
						callback(null, [{ address: bare, family }]);
					} else {
						callback(null, bare, family);
					}
					return;
				}
				void (async () => {
					try {
						const resolved = await dns.lookup(bare, { all: true, verbatim: true });
						if (resolved.length === 0) {
							callback(new Error("Media URL host did not resolve"), "");
							return;
						}
						for (const entry of resolved) {
							if (isPrivateAddress(entry.address)) {
								callback(
									new Error("Media URL resolves to a private or local address"),
									"",
								);
								return;
							}
						}
						const rawFamily = options?.family;
						const requestedFamily =
							rawFamily === 4 || rawFamily === "IPv4"
								? 4
								: rawFamily === 6 || rawFamily === "IPv6"
									? 6
									: 0;
						const filtered = requestedFamily
							? resolved.filter(entry => entry.family === requestedFamily)
							: resolved;
						if (filtered.length === 0) {
							callback(new Error("Media URL host did not resolve"), "");
							return;
						}
						if (options?.all) {
							callback(null, filtered);
						} else {
							callback(null, filtered[0].address, filtered[0].family);
						}
					} catch (err) {
						callback(err instanceof Error ? err : new Error(String(err)), "");
					}
				})();
			}
		: undefined;

	return {
		httpAgent: new http.Agent({ keepAlive: false, ...(lookup ? { lookup } : {}) }),
		httpsAgent: new https.Agent({ keepAlive: false, ...(lookup ? { lookup } : {}) }),
	};
}

/** How many redirect hops a media download may take before we give up. */
const MAX_MEDIA_REDIRECTS = 5;

interface MediaDownloadOptions {
	signal: InstanceType<typeof AbortController>["signal"];
	httpAgent: http.Agent;
	httpsAgent: https.Agent;
}

/**
 * Resolve a media URL's redirect chain under the same guard, returning the final URL for
 * consumers that fetch it themselves (ffprobe). A HEAD/GET probe is used because some hosts
 * only redirect GET requests; the body is destroyed as soon as the headers arrive.
 */
export async function resolvePublicMediaUrl(uri: string): Promise<string> {
	let current = uri;
	const signal = AbortSignal.timeout(MEDIA_RESOLVE_TIMEOUT_MS);
	const { httpAgent, httpsAgent } = createPublicMediaAgents();
	try {
		for (let hop = 0; ; hop++) {
			await assertPublicMediaUrl(current);
			const response = await axios.get<Stream>(current, {
				responseType: "stream",
				maxRedirects: 0,
				validateStatus: () => true,
				headers: { Range: "bytes=0-0" },
				httpAgent,
				httpsAgent,
				timeout: MEDIA_RESOLVE_TIMEOUT_MS,
				signal,
			});
			(response.data as Readable | undefined)?.destroy?.();
			if (response.status >= 300 && response.status < 400) {
				const location = response.headers?.location;
				if (typeof location !== "string" || !location) {
					throw new Error(
						`Media URL redirected without a location (HTTP ${response.status})`,
					);
				}
				if (hop >= MAX_MEDIA_REDIRECTS) {
					throw new Error("Too many redirects while resolving media");
				}
				current = new URL(location, current).href;
				continue;
			}
			return current;
		}
	} finally {
		httpAgent.destroy();
		httpsAgent.destroy();
	}
}

/**
 * Downloads a user supplied media URL, following redirects by hand so that every hop is
 * checked against the SSRF guard. Letting axios follow them would let one public URL turn
 * into a request to whatever address the redirect names (a metadata service, for example).
 */
async function safeMediaDownload(
	uri: string,
	options: MediaDownloadOptions,
): Promise<AxiosResponse<Stream>> {
	let current = uri;
	for (let hop = 0; ; hop++) {
		await assertPublicMediaUrl(current);
		const response = await axios.get<Stream>(current, {
			responseType: "stream",
			maxRedirects: 0,
			validateStatus: () => true,
			httpAgent: options.httpAgent,
			httpsAgent: options.httpsAgent,
			timeout: MEDIA_RESOLVE_TIMEOUT_MS,
			signal: options.signal,
		});
		const releaseBody = () => (response.data as Readable | undefined)?.destroy?.();
		if (response.status >= 300 && response.status < 400) {
			// The body of a redirect is not the media; release it before the next request.
			releaseBody();
			const location = response.headers?.location;
			if (typeof location !== "string" || !location) {
				throw new Error(
					`Media URL redirected without a location (HTTP ${response.status})`,
				);
			}
			if (hop >= MAX_MEDIA_REDIRECTS) {
				throw new Error("Too many redirects while downloading media");
			}
			current = new URL(location, current).href;
			continue;
		}
		if (response.status >= 400) {
			releaseBody();
			throw new Error(`Media URL responded with HTTP ${response.status}`);
		}
		return response;
	}
}

// Track all spawned ffprobe children so we can always clean them up.
const FFPROBE_CHILDREN = new Set<childProcess.ChildProcess>();

function registerFfprobeChild(child: childProcess.ChildProcess): void {
	try {
		FFPROBE_CHILDREN.add(child);
		log.debug(`registered ffprobe child pid=${child.pid}, total now=${FFPROBE_CHILDREN.size}`);
		// auto-unregister when the child exits
		child.once("close", () => {
			FFPROBE_CHILDREN.delete(child);
			log.debug(
				`unregistered ffprobe child pid=${child.pid}, total now=${FFPROBE_CHILDREN.size}`,
			);
		});
		child.once("error", () => FFPROBE_CHILDREN.delete(child));
	} catch (e) {
		log.debug(`registerFfprobeChild error: ${String(e)}`);
	}
}

// Fixes multi spawn ffprobe
function killAllFfprobeChildren(reason: string): void {
	if (FFPROBE_CHILDREN.size === 0) {
		log.debug(`killAllFfprobeChildren: no lingering children (reason=${reason})`);
		return;
	}
	log.warn(
		`killAllFfprobeChildren: cleaning up ${FFPROBE_CHILDREN.size} children (reason=${reason})`,
	);
	for (const c of FFPROBE_CHILDREN) {
		try {
			log.warn(`killing lingering ffprobe pid=${c.pid}`);
			c.kill("SIGKILL");
		} catch (e) {
			log.debug(`killAllFfprobeChildren error: ${String(e)}`);
		}
	}
	FFPROBE_CHILDREN.clear();
}

// Ensure no ffprobe child processes are left running when Node.js is terminated.
// On normal exit or termination signals (SIGINT, SIGTERM) we clean up
// all registered ffprobe children to prevent zombie processes.

// Node.js terminates via exit
process.once("exit", () => killAllFfprobeChildren("process_exit"));
// Node.js terminates via Ctrl + C command
process.once("SIGINT", () => killAllFfprobeChildren("sigint"));
// Node.js terminates via OS Kill execution. Linux/Mac: Kill or service manager, Windows: taskkill or EndTask
process.once("SIGTERM", () => killAllFfprobeChildren("sigterm"));

const DISALLOWED_FFPROBE_FORMATS = new Set(["concat", "subfile", "hls", "applehttp", "dash"]);

function assertSafeFfprobeFormat(result: { format?: { format_name?: unknown } }): void {
	const rawFormat =
		typeof result?.format?.format_name === "string" ? result.format.format_name : "";
	const names = rawFormat
		.toLowerCase()
		.split(",")
		.map(name => name.trim())
		.filter(Boolean);
	if (names.some(name => DISALLOWED_FFPROBE_FORMATS.has(name))) {
		throw new FfprobeError(`Disallowed media container format: ${rawFormat}`);
	}
}

function streamDataIntoFfprobe(
	ffprobePath: string,
	stream: Stream,
	controller: AbortController,
): Promise<string> {
	return new Promise((resolve, reject) => {
		const args = [
			"-v",
			"quiet",
			"-protocol_whitelist",
			"file,pipe",
			"-print_format",
			"json",
			"-show_streams",
			"-show_format",
			"-",
		];
		const child = childProcess.spawn(ffprobePath, args, {
			stdio: "pipe",
			windowsHide: true,
		});
		registerFfprobeChild(child);
		log.debug(`ffprobe child spawned: ${child.pid}`);
		let resultJson = "";
		let stderr = "";
		let settled = false;
		const source = stream as Readable;
		const countBytes = (data: Buffer) => counterBytesDownloaded.inc(data.length);
		const finish = (error?: unknown) => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(hardKiller);
			source.unpipe(child.stdin);
			source.removeListener("data", countBytes);
			source.removeListener("error", onStreamError);
			source.destroy();
			try {
				controller.abort();
			} catch (e) {
				if (!axios.isCancel(e)) {
					log.error(`Failed to abort request: ${e}`);
				}
			}
			if (error !== undefined) {
				reject(error);
			} else {
				resolve(resultJson);
			}
		};
		const onStreamError = (error: Error) => {
			try {
				child.kill("SIGKILL");
			} catch (e) {
				log.error("Error while trying to destroy ffprobe:", e);
			}
			finish(error);
		};
		const hardKiller = setTimeout(() => {
			try {
				child.kill("SIGKILL");
			} catch (error) {
				log.debug(`ffprobe hard-kill error: ${String(error)}`);
			} finally {
				finish(new FfprobeTimeoutError());
			}
		}, FFPROBE_TIMEOUT_MS);
		child.once("error", finish);
		child.stdin.on("error", error => {
			// ffprobe can finish before the response body ends. Keep EPIPE handled while
			// waiting for its exit status, and stop reading ahead into a closed input.
			source.unpipe(child.stdin);
			source.pause();
			log.debug(`ffprobe stdin error: ${String(error)}`);
		});
		let stdoutBytes = 0;
		let stderrBytes = 0;
		child.stdout.on("data", data => {
			stdoutBytes += Buffer.byteLength(data);
			if (stdoutBytes > MAX_FFPROBE_OUTPUT_BYTES) {
				try {
					child.kill("SIGKILL");
				} catch {
					// best effort
				}
				finish(new FfprobeError("ffprobe stdout exceeded size limit"));
				return;
			}
			log.debug(`ffprobe output: ${data}`);
			resultJson += data;
		});
		child.stderr.on("data", data => {
			stderrBytes += Buffer.byteLength(data);
			if (stderrBytes <= MAX_FFPROBE_STDERR_BYTES) {
				stderr += data;
			}
		});
		child.on("close", (code, signal) => {
			finish(
				code === 0
					? undefined
					: new FfprobeError(
							`ffprobe exit code ${code} signal ${signal ?? "none"} stderr=${stderr}`,
						),
			);
		});
		source.on("error", onStreamError);
		source.on("data", countBytes);
		// pipe propagates input backpressure; manually writing each data event did not.
		source.pipe(child.stdin);
	});
}

const PROBE_CACHE_MAX = 64;
const PROBE_SUCCESS_TTL_MS = 10 * 60_000;
const PROBE_FAILURE_TTL_MS = 60_000;
/** ffprobe spawns a process (and often a network fetch) per call; cap the burst. */
const PROBE_CONCURRENCY = 4;
const PROBE_QUEUE_MAX = 32;
const PROBE_QUEUE_TIMEOUT_MS = 5000;

interface ProbeCacheEntry {
	value: Promise<any>;
	expiresAt: number;
}

const probeCache = new Map<string, ProbeCacheEntry>();
let activeProbes = 0;
const probeQueue: (() => boolean)[] = [];

async function withProbeSlot<T>(run: () => Promise<T>): Promise<T> {
	if (activeProbes >= PROBE_CONCURRENCY) {
		if (probeQueue.length >= PROBE_QUEUE_MAX) {
			throw new FfprobeError("Probe wait queue is full; retry when a slot is available.");
		}
		const expiresAt = Date.now() + PROBE_QUEUE_TIMEOUT_MS;
		await new Promise<void>((resolve, reject) => {
			const grant = () => {
				clearTimeout(timeout);
				if (Date.now() >= expiresAt) {
					reject(new FfprobeTimeoutError());
					return false;
				}
				resolve();
				return true;
			};
			const timeout = setTimeout(() => {
				const index = probeQueue.indexOf(grant);
				if (index !== -1) {
					probeQueue.splice(index, 1);
					reject(new FfprobeTimeoutError());
				}
			}, PROBE_QUEUE_TIMEOUT_MS);
			probeQueue.push(grant);
		});
	} else {
		activeProbes += 1;
	}
	try {
		return await run();
	} finally {
		// Transfer the occupied slot before the waiter resumes; newcomers cannot steal it.
		// Check deadlines here too, in case the event loop delayed the wait timers.
		let next = probeQueue.shift();
		while (next && !next()) {
			next = probeQueue.shift();
		}
		if (!next) {
			activeProbes -= 1;
		}
	}
}

/**
 * Probe through a bounded pool and a short-lived result cache. A broken link should not
 * spawn a 20-second probe on every retry, and a burst of adds must not spawn an unbounded
 * number of ffprobe processes.
 */
async function rememberProbeOutcome(
	key: string,
	entry: ProbeCacheEntry,
	wasStarted: () => boolean,
): Promise<void> {
	try {
		await entry.value;
	} catch {
		if (wasStarted()) {
			entry.expiresAt = Date.now() + PROBE_FAILURE_TTL_MS;
		} else if (probeCache.get(key) === entry) {
			// Admission failures say nothing about the media and must allow immediate retry.
			probeCache.delete(key);
		}
	}
}

export function probeMediaInfo(strategy: FfprobeStrategy, uri: string): Promise<any> {
	const key = `${strategy.constructor.name}:${uri}`;
	const now = Date.now();
	const cached = probeCache.get(key);
	if (cached && cached.expiresAt > now) {
		return cached.value;
	}
	probeCache.delete(key);
	let started = false;
	const entry: ProbeCacheEntry = {
		value: withProbeSlot(() => {
			started = true;
			return strategy.getFileInfo(uri);
		}),
		expiresAt: now + PROBE_SUCCESS_TTL_MS,
	};
	// Upstream failures are remembered briefly; admission failures can retry immediately.
	// Attach the handler here so the cached copy never becomes an unhandled rejection.
	void rememberProbeOutcome(key, entry, () => started);
	probeCache.set(key, entry);
	while (probeCache.size > PROBE_CACHE_MAX) {
		const oldest = probeCache.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		probeCache.delete(oldest);
	}
	return entry.value;
}

const require = createRequire(import.meta.url);
let cachedBundledFfprobePath: string | null | undefined;

function resolveFfprobePath(): string {
	const configured = conf.get("info_extractor.direct.ffprobe_path");
	if (configured) {
		return configured;
	}
	if (cachedBundledFfprobePath === undefined) {
		try {
			const installed = require("@ffprobe-installer/ffprobe") as { path?: string };
			cachedBundledFfprobePath = typeof installed.path === "string" ? installed.path : null;
		} catch {
			cachedBundledFfprobePath = null;
		}
	}
	return cachedBundledFfprobePath || "ffprobe";
}

export abstract class FfprobeStrategy {
	ffprobePath: string;

	constructor() {
		this.ffprobePath = resolveFfprobePath();
		log.debug(`ffprobe installed at ${this.ffprobePath}`);
	}

	abstract getFileInfo(uri: string): Promise<any>;
}

export class RunFfprobe extends FfprobeStrategy {
	async getFileInfo(uri: string): Promise<any> {
		// ffprobe follows redirects on its own, so resolve them here first: the guard must
		// see every hop, not only the URL the client supplied.
		const resolvedUri = await resolvePublicMediaUrl(uri);
		log.debug(`Grabbing file info from ${resolvedUri}`);
		if (resolvedUri.includes('"')) {
			// if, by some weird off chance, the uri SOMEHOW contains a quote, don't execute the command
			// because it'll break, and probably lead to an exploit.
			log.error(
				"Failed to grab file info: uri contains unescaped double quote, which is a banned character",
			);
			throw new Error("Unescaped double quote found in uri");
		}
		const supportsMaxRedirects = supportsFfprobeMaxRedirects(this.ffprobePath);
		if (!supportsMaxRedirects && conf.get("env") !== "test") {
			// Older ffprobe binaries (e.g. FFmpeg 4.x) cannot disable HTTP redirects natively.
			// Fail closed by delegating to OnDiskPreviewFfprobe, which validates every redirect
			// hop in Node via safeMediaDownload and runs ffprobe with -protocol_whitelist file,pipe.
			log.warn(
				"ffprobe lacks -max_redirects support; falling back to local preview probe to prevent redirect SSRF",
			);
			return new OnDiskPreviewFfprobe().getFileInfo(resolvedUri);
		}
		// minimal change: use spawn with args
		const args = [
			"-v",
			"error",
			// Keep direct probes on HTTP(S), including redirects and nested resources.
			// Passing the URL lets ffprobe seek with Range instead of draining stdin.
			"-protocol_whitelist",
			"http,https,tcp,tls",
			"-rw_timeout",
			"12000000",
			...(supportsMaxRedirects ? ["-max_redirects", "0"] : []),
			// Cap the analysis work: extracting duration/mime needs the container index,
			// not a full decode pass. This turns multi-second probes on slow sources into
			// a couple of Range reads when the index is reachable early.
			"-analyzeduration",
			"10000000",
			"-probesize",
			"32000000",
			"-i",
			resolvedUri,
			"-print_format",
			"json",
			"-show_streams",
			"-show_format",
		];
		const child = childProcess.spawn(this.ffprobePath, args, {
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});
		registerFfprobeChild(child);
		let out = "";
		let err = "";
		let outBytes = 0;
		let errBytes = 0;
		let overflowed = false;

		let timedOut = false;

		let hardKiller: NodeJS.Timeout | null = setTimeout(() => {
			log.warn(`ffprobe (run) pid=${child.pid} exceeded ${FFPROBE_TIMEOUT_MS}ms — killing`);
			try {
				timedOut = true;
				child.kill("SIGKILL");
			} catch (e) {
				log.debug(`ffprobe hard-kill error: ${String(e)}`);
			}
		}, FFPROBE_TIMEOUT_MS);
		child.stdout.on("data", d => {
			outBytes += Buffer.byteLength(d);
			if (outBytes > MAX_FFPROBE_OUTPUT_BYTES) {
				overflowed = true;
				try {
					child.kill("SIGKILL");
				} catch {
					// best effort
				}
				return;
			}
			out += d;
		});
		child.stderr.on("data", d => {
			errBytes += Buffer.byteLength(d);
			if (errBytes <= MAX_FFPROBE_STDERR_BYTES) {
				err += d;
			}
		});
		await new Promise<void>((resolve, reject) => {
			child.on("error", err => {
				if (hardKiller) {
					clearTimeout(hardKiller);
					hardKiller = null;
				}
				log.error(`ffprobe spawn error (pid=${child.pid ?? "n/a"}): ${String(err)}`);
				reject(err);
			});
			child.on("close", (code, signal) => {
				if (hardKiller) {
					clearTimeout(hardKiller);
					hardKiller = null;
				}
				if (timedOut) {
					return reject(new FfprobeTimeoutError());
				}
				if (overflowed) {
					return reject(new FfprobeError("ffprobe stdout exceeded size limit"));
				}
				if (code === 0) {
					return resolve();
				}
				reject(
					new FfprobeError(
						`ffprobe exit code ${code} signal ${signal ?? "none"} stderr=${err}`,
					),
				);
			});
		});
		const parsed = JSON.parse(out);
		assertSafeFfprobeFormat(parsed);
		return parsed;
	}
}

export class OnDiskPreviewFfprobe extends FfprobeStrategy {
	async getFileInfo(uri: string): Promise<any> {
		await assertPublicMediaUrl(uri);
		log.debug(`Grabbing file info from ${uri}`);

		const tmpdir = await fs.mkdtemp(path.join(systemTempDirectory(), "ott-"));
		const tmpfile = path.join(tmpdir, "./preview");
		log.debug(`saving preview to ${tmpfile}`);
		try {
			const { httpAgent, httpsAgent } = createPublicMediaAgents();
			const controller = new AbortController();
			const downloadDeadline = setTimeout(() => controller.abort(), FFPROBE_TIMEOUT_MS);
			downloadDeadline.unref();
			let handle: fs.FileHandle | undefined;
			try {
				handle = await fs.open(tmpfile, "w");
				const resp = await safeMediaDownload(uri, {
					signal: controller.signal,
					httpAgent,
					httpsAgent,
				});
				const byteLimit = conf.get("info_extractor.direct.preview_max_bytes") ?? Infinity;
				let counter = 0;
				// pipeline really waits for the copy to finish before resolving, unlike
				// `await resp.data.pipe(w)` which resolves immediately and used to abort
				// the download while ffprobe was handed a truncated file.
				await pipeline(
					resp.data as Readable,
					async function* (source: AsyncIterable<Buffer>) {
						for await (const data of source) {
							counter += data.length;
							counterBytesDownloaded.inc(data.length);
							if (counter > byteLimit) {
								log.debug(`read ${counter} bytes, stopping`);
								// End the copy early on purpose; probing only needs the
								// container index near the head of the file.
								return;
							}
							yield data;
						}
					},
					handle.createWriteStream(),
				);
			} finally {
				clearTimeout(downloadDeadline);
				controller.abort();
				httpAgent.destroy();
				httpsAgent.destroy();
				await handle?.close().catch(() => undefined);
			}

			const args = [
				"-v",
				"quiet",
				"-protocol_whitelist",
				"file,pipe",
				"-i",
				tmpfile,
				"-print_format",
				"json",
				"-show_streams",
				"-show_format",
			];
			const child = childProcess.spawn(this.ffprobePath, args, {
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
			registerFfprobeChild(child);
			let out = "";
			let err = "";
			let outBytes = 0;
			let errBytes = 0;
			let overflowed = false;

			let timedOut = false;

			let hardKiller: NodeJS.Timeout | null = setTimeout(() => {
				log.warn(
					`ffprobe (ondisk) pid=${child.pid} exceeded ${FFPROBE_TIMEOUT_MS}ms — killing`,
				);
				try {
					timedOut = true;
					child.kill("SIGKILL");
				} catch (e) {
					log.debug(`ffprobe hard-kill error: ${String(e)}`);
				}
			}, FFPROBE_TIMEOUT_MS);
			child.stdout.on("data", d => {
				outBytes += Buffer.byteLength(d);
				if (outBytes > MAX_FFPROBE_OUTPUT_BYTES) {
					overflowed = true;
					try {
						child.kill("SIGKILL");
					} catch {
						// best effort
					}
					return;
				}
				out += d;
			});
			child.stderr.on("data", d => {
				errBytes += Buffer.byteLength(d);
				if (errBytes <= MAX_FFPROBE_STDERR_BYTES) {
					err += d;
				}
			});
			await new Promise<void>((resolve, reject) => {
				child.on("error", err => {
					if (hardKiller) {
						clearTimeout(hardKiller);
						hardKiller = null;
					}
					log.error(`ffprobe spawn error (pid=${child.pid ?? "n/a"}): ${String(err)}`);
					reject(err);
				});
				child.on("close", (code, signal) => {
					if (hardKiller) {
						clearTimeout(hardKiller);
						hardKiller = null;
					}
					if (timedOut) {
						return reject(new FfprobeTimeoutError());
					}
					if (overflowed) {
						return reject(new FfprobeError("ffprobe stdout exceeded size limit"));
					}
					if (code === 0) {
						return resolve();
					}
					reject(
						new FfprobeError(
							`ffprobe exit code ${code} signal ${signal ?? "none"} stderr=${err}`,
						),
					);
				});
			});
			const parsed = JSON.parse(out);
			assertSafeFfprobeFormat(parsed);
			return parsed;
		} finally {
			// Include open/download failures in cleanup, not only ffprobe failures.
			await fs.rm(tmpdir, { recursive: true, force: true });
		}
	}
}

export class StreamFfprobe extends FfprobeStrategy {
	async getFileInfo(uri: string): Promise<any> {
		await assertPublicMediaUrl(uri);
		log.debug(`Grabbing file info from ${uri}`);

		const { httpAgent, httpsAgent } = createPublicMediaAgents();
		const controller = new AbortController();
		try {
			const resp = await safeMediaDownload(uri, {
				signal: controller.signal,
				httpAgent,
				httpsAgent,
			});
			const stdout = await streamDataIntoFfprobe(this.ffprobePath, resp.data, controller);
			const parsed = JSON.parse(stdout);
			assertSafeFfprobeFormat(parsed);
			return parsed;
		} finally {
			controller.abort();
			httpAgent.destroy();
			httpsAgent.destroy();
		}
	}
}

const counterBytesDownloaded = new Counter({
	name: "ott_infoextractor_direct_bytes_downloaded",
	help: "The number of bytes that have been downloaded for the purpose of getting direct video metadata",
});
