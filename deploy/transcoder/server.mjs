import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.PORT || 8095);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const TRANSCODER_TOKEN = (process.env.TRANSCODER_TOKEN || "").trim();
const ALLOW_UNAUTHENTICATED =
	process.env.ALLOW_UNAUTHENTICATED === "1" || process.env.ALLOW_UNAUTHENTICATED === "true";
const CACHE_DIR = path.resolve(process.env.CACHE_DIR || path.join(os.tmpdir(), "ott-transcoder"));
const SEG_SECONDS = Math.max(2, Math.min(10, Number(process.env.SEG_SECONDS || 6)));
const SESSION_TTL_MS = Math.max(
	5 * 60_000,
	Number(process.env.SESSION_TTL_MINUTES || 120) * 60_000,
);
const MAX_WORKERS = Math.max(1, Number(process.env.MAX_WORKERS || 2));
const MAX_PROBES = Math.max(1, Number(process.env.MAX_PROBES || 4));
const MAX_PROBE_QUEUE = 16;
const MAX_PROBE_OUTPUT_BYTES = 1024 * 1024;
const MAX_SESSIONS = Math.max(2, Number(process.env.MAX_SESSIONS || 16));
const MAX_CACHE_BYTES = Math.max(
	256 * 1024 * 1024,
	Number(process.env.MAX_CACHE_BYTES || 4 * 1024 * 1024 * 1024),
);
const MAX_DURATION_SECONDS = Math.max(
	60,
	Math.min(99_999 * SEG_SECONDS, Number(process.env.MAX_DURATION_SECONDS || 24 * 3600)),
);
const MAX_REDIRECTS = 3;
const MAX_SUBTITLE_BYTES = 15 * 1024 * 1024;
const MAX_BODY_BYTES = 64 * 1024;
const SEGMENT_WAIT_TIMEOUT_MS = 35_000;
const PROBE_TIMEOUT_MS = 20_000;
const WORKER_IDLE_KILL_MS = 90_000;
const BROWSER_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SESSION_ID_RE = /^[a-f0-9]{24}$/;
const HLS_PLAYLIST_RE = /^\/hls\/([a-f0-9]{24})\/index\.m3u8$/;
const HLS_INIT_RE = /^\/hls\/([a-f0-9]{24})\/init\.mp4$/;
const HLS_SEGMENT_RE = /^\/hls\/([a-f0-9]{24})\/seg_(\d{5})\.(ts|m4s)$/;
const SUBTITLE_ROUTE_RE = /^\/sub\/([a-f0-9]{24})\.(ass|ssa|vtt)$/;
const SUBTITLE_EXT_RE = /\.(ass|ssa|vtt)$/i;
const TRAILING_SLASHES_RE = /\/+$/;
const SAFE_HOST_HEADER_RE = /^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::\d{1,5})?$/;
const IPV6_GROUP_RE = /^[0-9a-f]{1,4}$/;
const IPV6_BRACKETS_RE = /^\[|\]$/g;
const VALID_MODES = new Set(["auto", "remux", "transcode"]);
const DISALLOWED_DEMUXERS = new Set([
	"hls",
	"applehttp",
	"concat",
	"subfile",
	"dash",
	"rtsp",
	"rtp",
	"sdp",
]);
const ALLOWED_LOCKED_DEMUXERS = new Set([
	"matroska",
	"mov",
	"mpegts",
	"mpeg",
	"avi",
	"flv",
	"ogg",
	"asf",
	"webm",
	"mp3",
	"flac",
	"wav",
	"mxf",
]);

function redactUrl(raw) {
	try {
		const parsed = new URL(raw);
		return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
	} catch {
		return "<invalid-url>";
	}
}

function selectSafeDemuxer(formatName) {
	const parts = String(formatName || "")
		.toLowerCase()
		.split(",")
		.map(s => s.trim())
		.filter(Boolean);
	if (parts.length === 0 || parts.some(name => DISALLOWED_DEMUXERS.has(name))) {
		return null;
	}
	for (const part of parts) {
		if (ALLOWED_LOCKED_DEMUXERS.has(part)) {
			return part;
		}
	}
	return null;
}

/** @type {Map<string, any>} */
const sessions = new Map();

function probeSupportsMaxRedirects(binary) {
	try {
		const out = execFileSync(binary, ["-hide_banner", "-h", "protocol=http"], {
			encoding: "utf8",
			timeout: 5000,
			stdio: ["ignore", "pipe", "pipe"],
		});
		return out.includes("-max_redirects");
	} catch {
		return false;
	}
}

let ffprobeSupportsMaxRedirects = null;
let ffmpegSupportsMaxRedirects = null;

function sha256(value) {
	return crypto.createHash("sha256").update(value, "utf8").digest();
}

function log(level, message, meta) {
	const ts = new Date().toISOString();
	const extra = meta ? ` ${JSON.stringify(meta)}` : "";
	console.log(`[${ts}] [${level}] ${message}${extra}`);
}

function corsHeaders() {
	return {
		"Access-Control-Allow-Origin": "*",
		"Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
		"Access-Control-Allow-Headers": "Content-Type, Authorization, X-Transcoder-Token, Range",
		"Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Type",
		"Access-Control-Max-Age": "86400",
	};
}

function sendJson(res, status, payload) {
	const body = JSON.stringify(payload);
	res.writeHead(status, {
		...corsHeaders(),
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
		"Content-Length": Buffer.byteLength(body),
	});
	res.end(body);
}

function sendError(res, status, message, code = "ERROR") {
	sendJson(res, status, { ok: false, error: message, code });
}

function extractToken(req) {
	const auth = req.headers.authorization;
	if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
		return auth.slice(7).trim();
	}
	const header = req.headers["x-transcoder-token"];
	return typeof header === "string" ? header.trim() : "";
}

export function isAuthorized(
	req,
	expectedToken = TRANSCODER_TOKEN,
	allowUnauthenticated = ALLOW_UNAUTHENTICATED,
) {
	if (!expectedToken) {
		return Boolean(allowUnauthenticated);
	}
	const provided = extractToken(req);
	if (!provided) {
		return false;
	}
	return crypto.timingSafeEqual(sha256(expectedToken), sha256(provided));
}

function isPrivateIpv4(ip) {
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true;
	}
	const [a, b, c] = parts;
	if (a === 0 || a === 10 || a === 127) {
		return true;
	}
	if (a === 100 && b >= 64 && b <= 127) {
		return true;
	}
	if (a === 169 && b === 254) {
		return true;
	}
	if (a === 172 && b >= 16 && b <= 31) {
		return true;
	}
	if (a === 192 && b === 0 && (c === 0 || c === 2)) {
		return true; // 192.0.0.0/24, 192.0.2.0/24 (TEST-NET-1)
	}
	if (a === 192 && b === 88 && c === 99) {
		return true; // 192.88.99.0/24 (deprecated 6to4 relay)
	}
	if (a === 192 && b === 168) {
		return true;
	}
	if (a === 198 && (b === 18 || b === 19)) {
		return true;
	}
	if (a === 198 && b === 51 && c === 100) {
		return true; // 198.51.100.0/24 (TEST-NET-2)
	}
	if (a === 203 && b === 0 && c === 113) {
		return true; // 203.0.113.0/24 (TEST-NET-3)
	}
	if (a >= 224) {
		return true;
	}
	return false;
}

function ipv4ToUint32(ip) {
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
		return null;
	}
	return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function uint32ToIpv4(value) {
	return `${(value >>> 24) & 0xff}.${(value >>> 16) & 0xff}.${(value >>> 8) & 0xff}.${value & 0xff}`;
}

function parseIpv6ToBigInt(address) {
	let normalized = address.toLowerCase().split("%")[0];
	const lastColon = normalized.lastIndexOf(":");
	if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
		const ipv4Part = normalized.slice(lastColon + 1);
		const v4 = ipv4ToUint32(ipv4Part);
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
	const groups = [...left, ...Array(missing).fill("0"), ...right];
	if (groups.length !== 8) {
		return null;
	}
	let result = 0n;
	for (const group of groups) {
		if (!IPV6_GROUP_RE.test(group)) {
			return null;
		}
		result = (result << 16n) | BigInt(Number.parseInt(group, 16));
	}
	return result;
}

function isPrivateIpv6(address) {
	const value = parseIpv6ToBigInt(address);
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
		return isPrivateIpv4(uint32ToIpv4(Number(value & 0xffffffffn)));
	}
	if (top96 === 0x0064ff9b0000000000000000n) {
		return isPrivateIpv4(uint32ToIpv4(Number(value & 0xffffffffn))); // 64:ff9b::/96 NAT64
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
	if (top16 === 0x2002) {
		return true; // 2002::/16 6to4
	}
	if ((top16 & 0xfe00) === 0xfc00) {
		return true; // fc00::/7 unique local
	}
	if ((top16 & 0xffc0) === 0xfe80 || (top16 & 0xffc0) === 0xfec0) {
		return true; // fe80::/10 link-local, fec0::/10 deprecated site-local
	}
	if ((top16 & 0xff00) === 0xff00) {
		return true; // ff00::/8 multicast
	}
	return false;
}

export function isPrivateIp(address) {
	const bare = String(address || "")
		.trim()
		.replace(IPV6_BRACKETS_RE, "")
		.toLowerCase()
		.split("%")[0];
	if (net.isIPv4(bare)) {
		return isPrivateIpv4(bare);
	}
	if (net.isIPv6(bare)) {
		return isPrivateIpv6(bare);
	}
	return true;
}

export class UrlValidationError extends Error {
	constructor(message) {
		super(message);
		this.name = "UrlValidationError";
	}
}

export async function assertPublicUrl(raw, lookupFn = dns.lookup) {
	if (typeof raw !== "string" || raw.trim() === "" || raw.length > 4096) {
		throw new UrlValidationError("Invalid media URL");
	}
	let parsed;
	try {
		parsed = new URL(raw.trim());
	} catch {
		throw new UrlValidationError("Malformed media URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new UrlValidationError("Only http and https URLs are allowed");
	}
	if (parsed.username || parsed.password) {
		throw new UrlValidationError("URLs with embedded credentials are not allowed");
	}
	const bareHost = parsed.hostname.replace(IPV6_BRACKETS_RE, "").toLowerCase();
	if (
		bareHost === "localhost" ||
		bareHost.endsWith(".localhost") ||
		bareHost.endsWith(".local") ||
		bareHost.endsWith(".internal")
	) {
		throw new UrlValidationError("Local or private hostnames are not allowed");
	}
	if (net.isIP(bareHost)) {
		if (isPrivateIp(bareHost)) {
			throw new UrlValidationError("Private IP addresses are not allowed");
		}
		return parsed;
	}
	let records;
	try {
		records = await lookupFn(bareHost, { all: true });
	} catch {
		throw new UrlValidationError("Could not resolve media hostname");
	}
	if (!records.length) {
		throw new UrlValidationError("Could not resolve media hostname");
	}
	for (const rec of records) {
		if (isPrivateIp(rec.address)) {
			throw new UrlValidationError("Media hostname resolved to a private address");
		}
	}
	return parsed;
}

export async function resolvePublicRedirectChain(
	rawUrl,
	timeoutMs = 10_000,
	{ fetchFn = fetch, lookupFn = dns.lookup } = {},
) {
	let current = await assertPublicUrl(rawUrl, lookupFn);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const resp = await fetchFn(current.href, {
				method: "HEAD",
				redirect: "manual",
				signal: controller.signal,
				headers: { "User-Agent": BROWSER_UA },
			});
			const location = resp.headers.get("location");
			if (resp.status >= 300 && resp.status < 400 && location) {
				if (hop === MAX_REDIRECTS) {
					throw new UrlValidationError("Too many media URL redirects");
				}
				let nextUrl;
				try {
					nextUrl = new URL(location, current).href;
				} catch {
					throw new UrlValidationError("Malformed media URL");
				}
				current = await assertPublicUrl(nextUrl, lookupFn);
				continue;
			}
			return current;
		} catch (err) {
			if (err instanceof UrlValidationError) {
				throw err;
			}
			// If HEAD fails due to upstream quirks, fall back to the already-validated URL.
			return current;
		} finally {
			clearTimeout(timer);
		}
	}
	return current;
}

export function validateDurationSeconds(raw) {
	const value = Number(raw);
	if (!Number.isFinite(value) || value <= 0 || value > MAX_DURATION_SECONDS) {
		return null;
	}
	return value;
}

/** Pick the requested absolute audio stream index, or the default/first audio stream. */
export function selectAudioStream(audioStreams, requestedIndex) {
	if (!Array.isArray(audioStreams)) {
		return null;
	}
	if (requestedIndex === null || requestedIndex === undefined) {
		return audioStreams.find(stream => stream.isDefault) ?? audioStreams[0] ?? null;
	}
	return audioStreams.find(stream => stream.index === requestedIndex) ?? null;
}

async function readJsonBody(req) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > MAX_BODY_BYTES) {
			throw new Error("Request body too large");
		}
		chunks.push(chunk);
	}
	const raw = Buffer.concat(chunks).toString("utf8").trim();
	if (!raw) {
		return {};
	}
	return JSON.parse(raw);
}

export function resolvePublicBase(req) {
	if (PUBLIC_BASE_URL) {
		return PUBLIC_BASE_URL;
	}
	const protoHeader = req.headers["x-forwarded-proto"];
	const candidateProto =
		typeof protoHeader === "string" ? protoHeader.split(",")[0].trim().toLowerCase() : "";
	const proto = candidateProto === "https" ? "https" : "http";
	const rawHostHeader =
		req.headers["x-forwarded-host"] || req.headers.host || `127.0.0.1:${PORT}`;
	const candidateHost = (Array.isArray(rawHostHeader) ? rawHostHeader[0] : rawHostHeader)
		.split(",")[0]
		.trim();
	const host = SAFE_HOST_HEADER_RE.test(candidateHost) ? candidateHost : `127.0.0.1:${PORT}`;
	return `${proto}://${host}`.replace(TRAILING_SLASHES_RE, "");
}

let activeProbes = 0;
/** @type {Array<() => void>} */
const probeWaiters = [];

async function withProbeSlot(fn) {
	if (activeProbes >= MAX_PROBES) {
		if (probeWaiters.length >= MAX_PROBE_QUEUE) {
			throw new Error("Transcoder probe queue is busy, please retry");
		}
		await new Promise(resolve => probeWaiters.push(resolve));
	} else {
		activeProbes++;
	}
	try {
		return await fn();
	} finally {
		const next = probeWaiters.shift();
		if (next) {
			next();
		} else {
			activeProbes--;
		}
	}
}

function runFfprobe(sourceUrl) {
	return withProbeSlot(
		() =>
			new Promise((resolve, reject) => {
				if (ffprobeSupportsMaxRedirects === null) {
					ffprobeSupportsMaxRedirects = probeSupportsMaxRedirects("ffprobe");
				}
				if (!ffprobeSupportsMaxRedirects) {
					reject(
						new Error(
							"ffprobe does not support -max_redirects; refusing network probe",
						),
					);
					return;
				}
				const args = [
					"-v",
					"error",
					"-protocol_whitelist",
					"http,https,tcp,tls",
					"-user_agent",
					BROWSER_UA,
					"-rw_timeout",
					String(PROBE_TIMEOUT_MS * 1000),
					"-max_redirects",
					"0",
					"-print_format",
					"json",
					"-show_format",
					"-show_streams",
					"-i",
					sourceUrl,
				];
				const proc = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
				let stdout = "";
				let stderr = "";
				let stdoutBytes = 0;
				let stderrBytes = 0;
				let overflowed = false;
				const timer = setTimeout(() => {
					proc.kill("SIGKILL");
					reject(new Error("ffprobe timed out"));
				}, PROBE_TIMEOUT_MS);

				proc.stdout.on("data", d => {
					stdoutBytes += d.length;
					if (stdoutBytes > MAX_PROBE_OUTPUT_BYTES) {
						overflowed = true;
						proc.kill("SIGKILL");
						return;
					}
					stdout += d.toString("utf8");
				});
				proc.stderr.on("data", d => {
					stderrBytes += d.length;
					if (stderrBytes <= 64 * 1024) {
						stderr += d.toString("utf8");
					}
				});
				proc.on("error", err => {
					clearTimeout(timer);
					reject(err);
				});
				proc.on("close", code => {
					clearTimeout(timer);
					if (overflowed) {
						reject(new Error("ffprobe output exceeded safety limit"));
						return;
					}
					if (code !== 0) {
						log("warn", "ffprobe exited non-zero", {
							code,
							stderr: stderr.trim().slice(0, 300),
						});
						reject(new Error(`ffprobe exited ${code}`));
						return;
					}
					try {
						const parsed = JSON.parse(stdout);
						const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
						const video = streams.find(s => s.codec_type === "video");
						const audioStreams = streams
							.filter(s => s.codec_type === "audio")
							.map(s => ({
								index: Number(s.index),
								codec: String(s.codec_name || "").toLowerCase(),
								channels: Number(s.channels || 0),
								isDefault: s.disposition?.default === 1,
							}))
							.filter(s => Number.isInteger(s.index) && s.index >= 0);
						const audio = audioStreams.find(s => s.isDefault) ?? audioStreams[0];
						const rawDuration = validateDurationSeconds(
							parsed.format?.duration ?? video?.duration ?? 0,
						);
						const demuxer = selectSafeDemuxer(parsed.format?.format_name);
						if (!demuxer) {
							reject(
								new Error(
									`Disallowed or unsupported container format: ${String(parsed.format?.format_name || "unknown")}`,
								),
							);
							return;
						}
						resolve({
							duration: rawDuration ?? 0,
							demuxer,
							videoCodec: String(video?.codec_name || "").toLowerCase(),
							pixFmt: String(video?.pix_fmt || "").toLowerCase(),
							width: Number(video?.width || 0),
							height: Number(video?.height || 0),
							audioStreams,
							audioCodec: String(audio?.codec || "").toLowerCase(),
							audioChannels: Number(audio?.channels || 0),
						});
					} catch (err) {
						reject(err);
					}
				});
			}),
	);
}

function choosePipeline(mode, probe) {
	const v = probe.videoCodec || "";
	const pix = probe.pixFmt || "";
	const is8BitH264 = v === "h264" && (pix === "" || pix === "yuv420p" || pix === "yuvj420p");
	const isHevc = v === "hevc" || v === "h265";

	if (mode === "transcode") {
		return { mode: "transcode", segmentExt: "ts", segmentType: "mpegts", copyVideo: false };
	}
	if (mode === "remux") {
		if (is8BitH264) {
			return {
				mode: "remux",
				segmentExt: "ts",
				segmentType: "mpegts",
				copyVideo: true,
				codec: "h264",
			};
		}
		if (isHevc) {
			return {
				mode: "remux",
				segmentExt: "m4s",
				segmentType: "fmp4",
				copyVideo: true,
				codec: "hevc",
			};
		}
		return { mode: "transcode", segmentExt: "ts", segmentType: "mpegts", copyVideo: false };
	}
	// auto: prefer zero-CPU remux for standard H.264 and HEVC, transcode everything else
	if (is8BitH264) {
		return {
			mode: "remux",
			segmentExt: "ts",
			segmentType: "mpegts",
			copyVideo: true,
			codec: "h264",
		};
	}
	if (isHevc) {
		return {
			mode: "remux",
			segmentExt: "m4s",
			segmentType: "fmp4",
			copyVideo: true,
			codec: "hevc",
		};
	}
	return { mode: "transcode", segmentExt: "ts", segmentType: "mpegts", copyVideo: false };
}

export function buildVodPlaylist(session) {
	const { totalSegments, duration, pipeline } = session;
	if (!Number.isInteger(totalSegments) || totalSegments < 1 || totalSegments > 99_999) {
		throw new Error("Invalid session segment count");
	}
	const lines = ["#EXTM3U"];
	if (pipeline.segmentType === "fmp4") {
		lines.push("#EXT-X-VERSION:7");
		lines.push(`#EXT-X-TARGETDURATION:${SEG_SECONDS + 2}`);
		lines.push("#EXT-X-MEDIA-SEQUENCE:0");
		lines.push("#EXT-X-PLAYLIST-TYPE:VOD");
		lines.push('#EXT-X-MAP:URI="init.mp4"');
	} else {
		lines.push("#EXT-X-VERSION:3");
		lines.push(`#EXT-X-TARGETDURATION:${SEG_SECONDS + 2}`);
		lines.push("#EXT-X-MEDIA-SEQUENCE:0");
		lines.push("#EXT-X-PLAYLIST-TYPE:VOD");
	}
	for (let i = 0; i < totalSegments; i++) {
		const remaining = duration - i * SEG_SECONDS;
		const segDur = i === totalSegments - 1 ? Math.max(0.5, remaining) : SEG_SECONDS;
		const num = String(i).padStart(5, "0");
		lines.push(`#EXTINF:${segDur.toFixed(3)},`);
		lines.push(`seg_${num}.${pipeline.segmentExt}`);
	}
	lines.push("#EXT-X-ENDLIST");
	return `${lines.join("\n")}\n`;
}

function segmentFilename(index, ext) {
	return `seg_${String(index).padStart(5, "0")}.${ext}`;
}

function stopWorker(session) {
	const worker = session.worker;
	if (!worker) {
		return Promise.resolve();
	}
	session.worker = null;
	if (worker.idleTimer) {
		clearTimeout(worker.idleTimer);
	}
	if (!worker.proc || worker.exited) {
		return Promise.resolve();
	}
	return new Promise(resolve => {
		const done = () => {
			clearTimeout(killTimer);
			clearTimeout(waitTimer);
			resolve();
		};
		worker.proc.once("close", done);
		worker.proc.once("error", done);
		const killTimer = setTimeout(() => {
			if (!worker.exited) {
				try {
					worker.proc.kill("SIGKILL");
				} catch {
					// already exited
				}
			}
		}, 3000);
		killTimer.unref();
		const waitTimer = setTimeout(done, 5000);
		waitTimer.unref();
		try {
			worker.proc.kill("SIGTERM");
		} catch {
			done();
		}
	});
}

async function enforceMaxWorkers(excludeId) {
	const active = [];
	for (const s of sessions.values()) {
		if (s.id !== excludeId && s.worker && !s.worker.exited) {
			active.push(s);
		}
	}
	if (active.length < MAX_WORKERS) {
		return;
	}
	active.sort((a, b) => a.lastAccess - b.lastAccess);
	while (active.length >= MAX_WORKERS) {
		const victim = active.shift();
		if (victim) {
			log("info", "Evicting idle FFmpeg worker to honor MAX_WORKERS", {
				sessionId: victim.id,
			});
			await stopWorker(victim);
		}
	}
}

function highestProducedSegment(session) {
	const prefix = "seg_";
	const suffix = `.${session.pipeline.segmentExt}`;
	let max = -1;
	try {
		for (const name of fs.readdirSync(session.dir)) {
			if (name.startsWith(prefix) && name.endsWith(suffix)) {
				const num = Number.parseInt(name.slice(prefix.length, prefix.length + 5), 10);
				if (Number.isInteger(num) && num > max) {
					max = num;
				}
			}
		}
	} catch {
		return -1;
	}
	return max;
}

async function startWorker(session, startSeg) {
	await stopWorker(session);
	await enforceMaxWorkers(session.id);

	const startSec = startSeg * SEG_SECONDS;
	const { pipeline } = session;
	const outPattern = path.join(session.dir, `seg_%05d.${pipeline.segmentExt}`);
	const dummyPlaylist = path.join(session.dir, `worker_${startSeg}.m3u8`);

	if (ffmpegSupportsMaxRedirects === null) {
		ffmpegSupportsMaxRedirects = probeSupportsMaxRedirects("ffmpeg");
	}
	if (!ffmpegSupportsMaxRedirects) {
		throw new Error("ffmpeg does not support -max_redirects; refusing to spawn worker");
	}
	if (!session.probe?.demuxer || !ALLOWED_LOCKED_DEMUXERS.has(session.probe.demuxer)) {
		throw new Error("Session lacks a validated safe input demuxer");
	}
	const args = [
		"-hide_banner",
		"-loglevel",
		"warning",
		"-protocol_whitelist",
		"http,https,tcp,tls",
		"-max_redirects",
		"0",
		"-user_agent",
		BROWSER_UA,
		"-reconnect",
		"1",
		"-reconnect_streamed",
		"1",
		"-reconnect_delay_max",
		"5",
		"-f",
		session.probe.demuxer,
	];
	if (startSec > 0) {
		args.push("-ss", String(startSec));
	}
	const audioStreamIndex = session.probe?.audioStreamIndex;
	const audioMap = Number.isInteger(audioStreamIndex) ? `0:${audioStreamIndex}?` : "0:a:0?";
	args.push("-i", session.sourceUrl, "-map", "0:v:0", "-map", audioMap);

	if (pipeline.copyVideo) {
		args.push("-c:v", "copy");
		if (pipeline.codec === "h264") {
			args.push("-bsf:v", "h264_mp4toannexb");
		} else if (pipeline.codec === "hevc") {
			args.push("-tag:v", "hvc1");
		}
	} else {
		args.push(
			"-c:v",
			"libx264",
			"-preset",
			process.env.X264_PRESET || "veryfast",
			"-crf",
			process.env.X264_CRF || "23",
			"-pix_fmt",
			"yuv420p",
			"-vf",
			"scale='min(1920,iw)':-2",
			"-g",
			"48",
			"-keyint_min",
			"48",
			"-sc_threshold",
			"0",
			"-force_key_frames",
			`expr:gte(t,n_forced*${SEG_SECONDS})`,
		);
	}

	args.push("-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000");

	if (pipeline.segmentType === "fmp4") {
		const initExists = fs.existsSync(path.join(session.dir, "init.mp4"));
		const initName = initExists ? `init_${startSeg}.mp4` : "init.mp4";
		args.push(
			"-f",
			"hls",
			"-hls_time",
			String(SEG_SECONDS),
			"-hls_list_size",
			"0",
			"-hls_segment_type",
			"fmp4",
			"-hls_fmp4_init_filename",
			initName,
			"-start_number",
			String(startSeg),
			"-hls_flags",
			"temp_file+independent_segments",
			"-hls_segment_filename",
			outPattern,
		);
	} else {
		if (startSec > 0) {
			args.push("-output_ts_offset", String(startSec));
		}
		args.push(
			"-f",
			"hls",
			"-hls_time",
			String(SEG_SECONDS),
			"-hls_list_size",
			"0",
			"-start_number",
			String(startSeg),
			"-hls_flags",
			"temp_file+independent_segments",
			"-hls_segment_filename",
			outPattern,
		);
	}
	args.push(dummyPlaylist);

	log("info", "Starting FFmpeg worker", {
		sessionId: session.id,
		startSeg,
		mode: pipeline.mode,
		segmentType: pipeline.segmentType,
	});

	const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
	const worker = {
		proc,
		startSeg,
		startedAt: Date.now(),
		exited: false,
		exitCode: null,
		lastStderr: "",
		idleTimer: null,
	};

	const resetIdleTimer = () => {
		if (worker.idleTimer) {
			clearTimeout(worker.idleTimer);
		}
		worker.idleTimer = setTimeout(() => {
			if (Date.now() - session.lastAccess > WORKER_IDLE_KILL_MS) {
				log("info", "Stopping inactive FFmpeg worker", { sessionId: session.id });
				stopWorker(session);
			} else if (!worker.exited) {
				resetIdleTimer();
			}
		}, WORKER_IDLE_KILL_MS);
	};
	resetIdleTimer();

	proc.stderr.on("data", chunk => {
		worker.lastStderr = (worker.lastStderr + chunk.toString("utf8")).slice(-1000);
	});
	proc.on("close", code => {
		worker.exited = true;
		worker.exitCode = code;
		if (worker.idleTimer) {
			clearTimeout(worker.idleTimer);
		}
		log("info", "FFmpeg worker exited", {
			sessionId: session.id,
			startSeg,
			code,
		});
	});
	proc.on("error", err => {
		worker.exited = true;
		worker.lastStderr = err.message;
		log("error", "FFmpeg spawn error", { sessionId: session.id, error: err.message });
	});

	session.worker = worker;
	return worker;
}

async function waitForFile(filePath, workerRef, timeoutMs = SEGMENT_WAIT_TIMEOUT_MS) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const stat = await fsp.stat(filePath);
			if (stat.isFile() && stat.size > 0) {
				return true;
			}
		} catch {
			// not ready yet
		}
		if (workerRef && workerRef.exited) {
			// Check one last time in case file was renamed right before exit
			try {
				const stat = await fsp.stat(filePath);
				if (stat.isFile() && stat.size > 0) {
					return true;
				}
			} catch {
				return false;
			}
		}
		await new Promise(r => setTimeout(r, 150));
	}
	return false;
}

async function ensureSegmentReady(session, segIndex) {
	const filePath = path.join(session.dir, segmentFilename(segIndex, session.pipeline.segmentExt));
	if (fs.existsSync(filePath)) {
		return filePath;
	}

	// Serialize worker start/seek decisions per session to avoid duplicate spawns on parallel requests.
	const nextLock = session.lock.then(async () => {
		if (fs.existsSync(filePath)) {
			return session.worker;
		}
		const current = session.worker;
		const highest = highestProducedSegment(session);
		const workerHeadingHere =
			current &&
			!current.exited &&
			segIndex >= current.startSeg &&
			segIndex <= Math.max(current.startSeg, highest) + 5;
		if (!workerHeadingHere) {
			return startWorker(session, segIndex);
		}
		return current;
	});
	session.lock = nextLock.catch(() => null);
	const worker = await nextLock;

	const ready = await waitForFile(filePath, worker, SEGMENT_WAIT_TIMEOUT_MS);
	if (!ready) {
		log("warn", "Segment generation timed out or failed", {
			sessionId: session.id,
			segIndex,
			stderr: worker?.lastStderr?.slice(-200) || "no output",
		});
		throw new Error(`Segment ${segIndex} timed out or FFmpeg failed`);
	}
	return filePath;
}

async function ensureInitReady(session) {
	const filePath = path.join(session.dir, "init.mp4");
	if (fs.existsSync(filePath)) {
		return filePath;
	}
	const nextLock = session.lock.then(async () => {
		if (fs.existsSync(filePath)) {
			return session.worker;
		}
		if (!session.worker || session.worker.exited) {
			return startWorker(session, 0);
		}
		return session.worker;
	});
	session.lock = nextLock.catch(() => null);
	const worker = await nextLock;
	const ready = await waitForFile(filePath, worker, SEGMENT_WAIT_TIMEOUT_MS);
	if (!ready) {
		throw new Error("init.mp4 was not generated in time");
	}
	return filePath;
}

async function readBoundedResponse(resp, maxBytes) {
	const contentLength = Number(resp.headers.get("content-length") || 0);
	if (Number.isFinite(contentLength) && contentLength > maxBytes) {
		return null;
	}
	if (!resp.body) {
		return null;
	}
	const reader = resp.body.getReader();
	/** @type {Uint8Array[]} */
	const chunks = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			if (!value) {
				continue;
			}
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel().catch(() => undefined);
				return null;
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	if (total === 0) {
		return null;
	}
	return Buffer.concat(chunks, total);
}

async function downloadSubtitle(session, subtitleUrl) {
	let current = await assertPublicUrl(subtitleUrl);
	const extMatch = SUBTITLE_EXT_RE.exec(current.pathname);
	if (!extMatch) {
		return null;
	}
	const ext = extMatch[1].toLowerCase();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15_000);
	try {
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			const resp = await fetch(current.href, {
				redirect: "manual",
				signal: controller.signal,
				headers: { "User-Agent": BROWSER_UA },
			});
			const location = resp.headers.get("location");
			if (resp.status >= 300 && resp.status < 400 && location) {
				if (hop === MAX_REDIRECTS) {
					return null;
				}
				const nextUrl = new URL(location, current).href;
				current = await assertPublicUrl(nextUrl);
				continue;
			}
			if (!resp.ok) {
				return null;
			}
			const data = await readBoundedResponse(resp, MAX_SUBTITLE_BYTES);
			if (!data) {
				return null;
			}
			const outPath = path.join(session.dir, `subtitle.${ext}`);
			await fsp.writeFile(outPath, data);
			return { ext, path: outPath };
		}
		return null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

async function destroySession(session) {
	sessions.delete(session.id);
	await stopWorker(session);
	try {
		await fsp.rm(session.dir, { recursive: true, force: true });
	} catch {
		// ignore cleanup failures
	}
}

async function getDirectoryBytes(dir) {
	let total = 0;
	try {
		for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
			if (!entry.isFile()) {
				continue;
			}
			const stat = await fsp.stat(path.join(dir, entry.name)).catch(() => null);
			if (stat) {
				total += stat.size;
			}
		}
	} catch {
		return 0;
	}
	return total;
}

async function enforceCacheBudget(excludeId = null) {
	const sizes = await Promise.all(
		[...sessions.values()].map(async session => ({
			session,
			bytes: await getDirectoryBytes(session.dir),
		})),
	);
	let totalBytes = sizes.reduce((sum, entry) => sum + entry.bytes, 0);
	if (totalBytes <= MAX_CACHE_BYTES) {
		return;
	}
	sizes.sort((a, b) => a.session.lastAccess - b.session.lastAccess);
	for (const entry of sizes) {
		if (totalBytes <= MAX_CACHE_BYTES) {
			break;
		}
		if (entry.session.id === excludeId) {
			continue;
		}
		log("info", "Evicting oldest session to honor MAX_CACHE_BYTES", {
			sessionId: entry.session.id,
			bytes: entry.bytes,
		});
		await destroySession(entry.session);
		totalBytes -= entry.bytes;
	}
}

async function cleanupIdleSessions() {
	const now = Date.now();
	for (const session of [...sessions.values()]) {
		if (now - session.lastAccess > SESSION_TTL_MS) {
			log("info", "Cleaning up expired session", { sessionId: session.id });
			await destroySession(session);
		}
	}
	await enforceCacheBudget();
}

async function streamFile(req, res, filePath, contentType, cacheControl) {
	let stat;
	try {
		stat = await fsp.stat(filePath);
	} catch (err) {
		if (err && typeof err === "object" && err.code === "ENOENT") {
			sendError(res, 404, "File not found", "NOT_FOUND");
			return;
		}
		throw err;
	}
	const headers = {
		...corsHeaders(),
		"Content-Type": contentType,
		"Content-Length": stat.size,
		"Cache-Control": cacheControl,
	};
	if (req.method === "HEAD") {
		res.writeHead(200, headers);
		res.end();
		return;
	}
	res.writeHead(200, headers);
	const stream = fs.createReadStream(filePath);
	res.on("close", () => {
		if (!stream.destroyed) {
			stream.destroy();
		}
	});
	stream.on("error", () => {
		if (!res.headersSent) {
			res.writeHead(500, corsHeaders());
		}
		res.end();
	});
	stream.pipe(res);
}

async function handleCreateSession(req, res) {
	if (!isAuthorized(req)) {
		sendError(res, 401, "Invalid or missing transcoder token", "UNAUTHORIZED");
		return;
	}
	let body;
	try {
		body = await readJsonBody(req);
	} catch (err) {
		sendError(
			res,
			400,
			err instanceof Error ? err.message : "Invalid JSON body",
			"BAD_REQUEST",
		);
		return;
	}

	const rawUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
	const requestedMode = VALID_MODES.has(body.mode) ? body.mode : "auto";
	let parsedSource;
	try {
		parsedSource = await resolvePublicRedirectChain(rawUrl);
	} catch (err) {
		sendError(
			res,
			400,
			err instanceof Error ? err.message : "Invalid sourceUrl",
			"INVALID_URL",
		);
		return;
	}

	const callerDuration =
		body.durationSeconds !== undefined && body.durationSeconds !== null
			? validateDurationSeconds(body.durationSeconds)
			: null;
	if (
		body.durationSeconds !== undefined &&
		body.durationSeconds !== null &&
		body.durationSeconds !== 0 &&
		callerDuration === null
	) {
		sendError(res, 400, "Invalid or excessive durationSeconds", "INVALID_DURATION");
		return;
	}

	const requestedAudioStreamIndex =
		body.audioStreamIndex === undefined || body.audioStreamIndex === null
			? null
			: Number(body.audioStreamIndex);
	if (
		requestedAudioStreamIndex !== null &&
		(!Number.isInteger(requestedAudioStreamIndex) ||
			requestedAudioStreamIndex < 0 ||
			requestedAudioStreamIndex > 1024)
	) {
		sendError(res, 400, "Invalid audioStreamIndex", "INVALID_AUDIO_STREAM");
		return;
	}

	let probe;
	let audioStreams = [];
	try {
		const probed = await runFfprobe(parsedSource.href);
		audioStreams = probed.audioStreams ?? [];
		const selectedAudio = selectAudioStream(audioStreams, requestedAudioStreamIndex);
		if (requestedAudioStreamIndex !== null && !selectedAudio) {
			sendError(
				res,
				400,
				"Requested audio stream is not available",
				"AUDIO_STREAM_NOT_FOUND",
			);
			return;
		}
		probe = {
			duration: probed.duration || callerDuration || 0,
			demuxer: probed.demuxer,
			videoCodec: probed.videoCodec || String(body.videoCodec || "").toLowerCase(),
			pixFmt: probed.pixFmt,
			width: probed.width,
			height: probed.height,
			audioStreamIndex: selectedAudio?.index ?? null,
			audioStreams,
			audioCodec: selectedAudio?.codec || String(body.audioCodec || "").toLowerCase(),
			audioChannels: selectedAudio?.channels ?? probed.audioChannels,
		};
	} catch (err) {
		log("warn", "Failed to probe source media", {
			source: redactUrl(parsedSource.href),
			error: err instanceof Error ? err.message : String(err),
		});
		sendError(res, 502, "Failed to probe source media", "PROBE_FAILED");
		return;
	}

	const validatedDuration = validateDurationSeconds(probe.duration);
	if (validatedDuration === null) {
		sendError(res, 400, "Could not determine a valid media duration", "NO_DURATION");
		return;
	}
	probe.duration = validatedDuration;

	// Evict oldest session if we hit MAX_SESSIONS or the cache disk budget
	await enforceCacheBudget();
	if (sessions.size >= MAX_SESSIONS) {
		const oldest = [...sessions.values()].sort((a, b) => a.lastAccess - b.lastAccess)[0];
		if (oldest) {
			await destroySession(oldest);
		}
	}

	const id = crypto.randomBytes(12).toString("hex");
	const dir = path.join(CACHE_DIR, id);
	await fsp.mkdir(dir, { recursive: true });

	const pipeline = choosePipeline(requestedMode, probe);
	const totalSegments = Math.max(1, Math.ceil(probe.duration / SEG_SECONDS));
	const session = {
		id,
		dir,
		sourceUrl: parsedSource.href,
		duration: probe.duration,
		totalSegments,
		pipeline,
		probe,
		createdAt: Date.now(),
		lastAccess: Date.now(),
		worker: null,
		lock: Promise.resolve(),
		subtitle: null,
	};
	sessions.set(id, session);

	// Pre-warm segment 0 immediately so OTT probe + first viewer starts fast.
	await startWorker(session, 0);

	// Optionally cache subtitle so viewers without direct Emby access can still load ASS/VTT.
	let proxiedSubtitleUrl;
	const base = resolvePublicBase(req);
	if (typeof body.subtitleUrl === "string" && body.subtitleUrl.trim() !== "") {
		const sub = await downloadSubtitle(session, body.subtitleUrl.trim());
		if (sub) {
			session.subtitle = sub;
			proxiedSubtitleUrl = `${base}/sub/${id}.${sub.ext}`;
		}
	}

	const hlsUrl = `${base}/hls/${id}/index.m3u8`;
	sendJson(res, 200, {
		ok: true,
		sessionId: id,
		hlsUrl,
		...(proxiedSubtitleUrl ? { subtitleUrl: proxiedSubtitleUrl } : {}),
		duration: Math.round(probe.duration * 1000) / 1000,
		mode: pipeline.mode,
		segmentType: pipeline.segmentType,
		videoCodec: probe.videoCodec || undefined,
		audioCodec: probe.audioCodec || undefined,
		audioStreamIndex: probe.audioStreamIndex ?? undefined,
		audioStreams: audioStreams.map(s => ({
			index: s.index,
			codec: s.codec,
			channels: s.channels,
			isDefault: s.isDefault,
		})),
		width: probe.width || undefined,
		height: probe.height || undefined,
	});
}

async function handleRequest(req, res) {
	if (req.method === "OPTIONS") {
		res.writeHead(204, corsHeaders());
		res.end();
		return;
	}

	const url = new URL(req.url || "/", "http://localhost");
	const pathname = url.pathname;

	if ((req.method === "GET" || req.method === "HEAD") && pathname === "/api/health") {
		const authorized = isAuthorized(req);
		sendJson(res, 200, {
			ok: true,
			service: "ott-transcoder",
			authRequired: Boolean(TRANSCODER_TOKEN),
			authorized,
			activeSessions: sessions.size,
			modes: ["auto", "remux", "transcode"],
		});
		return;
	}

	if (req.method === "POST" && pathname === "/api/sessions") {
		await handleCreateSession(req, res);
		return;
	}

	if (req.method === "GET" || req.method === "HEAD") {
		const playlistMatch = HLS_PLAYLIST_RE.exec(pathname);
		if (playlistMatch) {
			const session = sessions.get(playlistMatch[1]);
			if (!session) {
				sendError(res, 404, "Session not found or expired", "NOT_FOUND");
				return;
			}
			session.lastAccess = Date.now();
			const body = buildVodPlaylist(session);
			res.writeHead(200, {
				...corsHeaders(),
				"Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
				"Cache-Control": "no-cache",
				"Content-Length": Buffer.byteLength(body),
			});
			res.end(req.method === "HEAD" ? undefined : body);
			return;
		}

		const initMatch = HLS_INIT_RE.exec(pathname);
		if (initMatch) {
			const session = sessions.get(initMatch[1]);
			if (!session || session.pipeline.segmentType !== "fmp4") {
				sendError(res, 404, "Init segment not found", "NOT_FOUND");
				return;
			}
			session.lastAccess = Date.now();
			try {
				const filePath = await ensureInitReady(session);
				await streamFile(req, res, filePath, "video/mp4", "private, max-age=3600");
			} catch (err) {
				sendError(res, 502, err instanceof Error ? err.message : "Init generation failed");
			}
			return;
		}

		const segMatch = HLS_SEGMENT_RE.exec(pathname);
		if (segMatch) {
			const [, id, numStr, ext] = segMatch;
			const session = sessions.get(id);
			const segIndex = Number.parseInt(numStr, 10);
			if (
				!session ||
				ext !== session.pipeline.segmentExt ||
				!Number.isInteger(segIndex) ||
				segIndex < 0 ||
				segIndex >= session.totalSegments
			) {
				sendError(res, 404, "Segment not found", "NOT_FOUND");
				return;
			}
			session.lastAccess = Date.now();
			try {
				const filePath = await ensureSegmentReady(session, segIndex);
				const contentType = ext === "m4s" ? "video/iso.segment" : "video/mp2t";
				await streamFile(req, res, filePath, contentType, "private, max-age=3600");
			} catch (err) {
				log("error", "Segment generation failed", {
					sessionId: id,
					segIndex,
					error: err instanceof Error ? err.message : String(err),
				});
				sendError(res, 502, "Segment generation failed");
			}
			return;
		}

		const subMatch = SUBTITLE_ROUTE_RE.exec(pathname);
		if (subMatch) {
			const [, id, ext] = subMatch;
			const session = sessions.get(id);
			if (!session || !session.subtitle || session.subtitle.ext !== ext) {
				sendError(res, 404, "Subtitle not found", "NOT_FOUND");
				return;
			}
			session.lastAccess = Date.now();
			const contentType =
				ext === "vtt" ? "text/vtt; charset=utf-8" : "text/plain; charset=utf-8";
			await streamFile(req, res, session.subtitle.path, contentType, "private, max-age=3600");
			return;
		}
	}

	sendError(res, 404, "Not found", "NOT_FOUND");
}

const isMain =
	Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
	if (!TRANSCODER_TOKEN && !ALLOW_UNAUTHENTICATED) {
		log(
			"error",
			"Refusing to start without TRANSCODER_TOKEN (set TRANSCODER_TOKEN, or set ALLOW_UNAUTHENTICATED=1 to opt in explicitly)",
		);
		process.exit(1);
	}

	await fsp.mkdir(CACHE_DIR, { recursive: true });
	// Clean leftover session dirs from prior runs.
	for (const entry of await fsp.readdir(CACHE_DIR)) {
		if (SESSION_ID_RE.test(entry)) {
			await fsp
				.rm(path.join(CACHE_DIR, entry), { recursive: true, force: true })
				.catch(() => {
					// Ignore leftover cache directories that cannot be removed on boot.
				});
		}
	}

	setInterval(() => {
		void cleanupIdleSessions();
	}, 5 * 60_000).unref();

	const server = http.createServer((req, res) => {
		handleRequest(req, res).catch(err => {
			log("error", "Unhandled request error", {
				error: err instanceof Error ? err.message : String(err),
			});
			if (!res.headersSent) {
				sendError(res, 500, "Internal server error", "INTERNAL");
			}
		});
	});

	server.listen(PORT, HOST, () => {
		log("info", "ott-transcoder listening", {
			host: HOST,
			port: PORT,
			cacheDir: CACHE_DIR,
			authRequired: Boolean(TRANSCODER_TOKEN),
			maxWorkers: MAX_WORKERS,
			maxProbes: MAX_PROBES,
		});
	});

	let shuttingDown = false;
	for (const sig of ["SIGINT", "SIGTERM"]) {
		process.on(sig, () => {
			if (shuttingDown) {
				return;
			}
			shuttingDown = true;
			void Promise.allSettled(
				[...sessions.values()].map(session => stopWorker(session)),
			).then(() => {
				server.close(() => process.exit(0));
				server.closeIdleConnections?.();
			});
		});
	}
}
