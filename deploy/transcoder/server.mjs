import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const PORT = Number(process.env.PORT || 8095);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
const TRANSCODER_TOKEN = (process.env.TRANSCODER_TOKEN || "").trim();
const CACHE_DIR = path.resolve(process.env.CACHE_DIR || path.join(os.tmpdir(), "ott-transcoder"));
const SEG_SECONDS = Math.max(2, Math.min(10, Number(process.env.SEG_SECONDS || 6)));
const SESSION_TTL_MS = Math.max(
	5 * 60_000,
	Number(process.env.SESSION_TTL_MINUTES || 120) * 60_000,
);
const MAX_WORKERS = Math.max(1, Number(process.env.MAX_WORKERS || 2));
const MAX_SESSIONS = Math.max(2, Number(process.env.MAX_SESSIONS || 16));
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
const VALID_MODES = new Set(["auto", "remux", "transcode"]);

/** @type {Map<string, any>} */
const sessions = new Map();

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

function isAuthorized(req) {
	if (!TRANSCODER_TOKEN) {
		return true;
	}
	const provided = extractToken(req);
	if (!provided) {
		return false;
	}
	const expectedBuf = Buffer.from(TRANSCODER_TOKEN);
	const providedBuf = Buffer.from(provided);
	if (expectedBuf.length !== providedBuf.length) {
		return false;
	}
	return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

function isPrivateIpv4(ip) {
	const parts = ip.split(".").map(Number);
	if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true;
	}
	const [a, b] = parts;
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
	if (a === 192 && b === 168) {
		return true;
	}
	if (a === 198 && (b === 18 || b === 19)) {
		return true;
	}
	if (a >= 224) {
		return true;
	}
	return false;
}

function isPrivateIp(address) {
	const lower = address.toLowerCase().split("%")[0];
	if (net.isIPv4(lower)) {
		return isPrivateIpv4(lower);
	}
	if (net.isIPv6(lower)) {
		if (lower === "::" || lower === "::1") {
			return true;
		}
		if (lower.startsWith("::ffff:")) {
			return isPrivateIpv4(lower.slice(7));
		}
		const firstHex = lower.split(":")[0] || "0";
		const first = Number.parseInt(firstHex, 16);
		if (!Number.isFinite(first)) {
			return true;
		}
		if ((first & 0xfe00) === 0xfc00) {
			return true; // fc00::/7 unique local
		}
		if ((first & 0xffc0) === 0xfe80) {
			return true; // fe80::/10 link local
		}
		if ((first & 0xff00) === 0xff00) {
			return true; // multicast
		}
		return false;
	}
	return true;
}

async function assertPublicUrl(raw) {
	if (typeof raw !== "string" || raw.trim() === "" || raw.length > 4096) {
		throw new Error("Invalid media URL");
	}
	let parsed;
	try {
		parsed = new URL(raw.trim());
	} catch {
		throw new Error("Malformed media URL");
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("Only http and https URLs are allowed");
	}
	if (parsed.username || parsed.password) {
		throw new Error("URLs with embedded credentials are not allowed");
	}
	const host = parsed.hostname.toLowerCase();
	if (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal")
	) {
		throw new Error("Local or private hostnames are not allowed");
	}
	if (net.isIP(host)) {
		if (isPrivateIp(host)) {
			throw new Error("Private IP addresses are not allowed");
		}
		return parsed;
	}
	const records = await dns.lookup(host, { all: true });
	if (!records.length) {
		throw new Error("Could not resolve media hostname");
	}
	for (const rec of records) {
		if (isPrivateIp(rec.address)) {
			throw new Error("Media hostname resolved to a private address");
		}
	}
	return parsed;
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

function resolvePublicBase(req) {
	if (PUBLIC_BASE_URL) {
		return PUBLIC_BASE_URL;
	}
	const protoHeader = req.headers["x-forwarded-proto"];
	const proto =
		typeof protoHeader === "string" && protoHeader.split(",")[0].trim()
			? protoHeader.split(",")[0].trim()
			: "http";
	const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || `127.0.0.1:${PORT}`;
	const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
	return `${proto}://${host}`.replace(TRAILING_SLASHES_RE, "");
}

function runFfprobe(sourceUrl) {
	return new Promise((resolve, reject) => {
		const args = [
			"-v",
			"error",
			"-user_agent",
			BROWSER_UA,
			"-rw_timeout",
			String(PROBE_TIMEOUT_MS * 1000),
			"-print_format",
			"json",
			"-show_format",
			"-show_streams",
			sourceUrl,
		];
		const proc = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => {
			proc.kill("SIGKILL");
			reject(new Error("ffprobe timed out"));
		}, PROBE_TIMEOUT_MS);

		proc.stdout.on("data", d => {
			stdout += d.toString("utf8");
		});
		proc.stderr.on("data", d => {
			stderr += d.toString("utf8");
		});
		proc.on("error", err => {
			clearTimeout(timer);
			reject(err);
		});
		proc.on("close", code => {
			clearTimeout(timer);
			if (code !== 0) {
				reject(new Error(`ffprobe exited ${code}: ${stderr.trim().slice(0, 300)}`));
				return;
			}
			try {
				const parsed = JSON.parse(stdout);
				const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
				const video = streams.find(s => s.codec_type === "video");
				const audio = streams.find(s => s.codec_type === "audio");
				const rawDuration = Number(parsed.format?.duration ?? video?.duration ?? 0);
				resolve({
					duration: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0,
					videoCodec: String(video?.codec_name || "").toLowerCase(),
					pixFmt: String(video?.pix_fmt || "").toLowerCase(),
					width: Number(video?.width || 0),
					height: Number(video?.height || 0),
					audioCodec: String(audio?.codec_name || "").toLowerCase(),
					audioChannels: Number(audio?.channels || 0),
				});
			} catch (err) {
				reject(err);
			}
		});
	});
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

function buildVodPlaylist(session) {
	const { totalSegments, duration, pipeline } = session;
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
		return;
	}
	session.worker = null;
	if (worker.idleTimer) {
		clearTimeout(worker.idleTimer);
	}
	if (worker.proc && !worker.exited) {
		try {
			worker.proc.kill("SIGTERM");
			setTimeout(() => {
				if (!worker.exited) {
					try {
						worker.proc.kill("SIGKILL");
					} catch {
						// already exited
					}
				}
			}, 3000);
		} catch {
			// already exited
		}
	}
}

function enforceMaxWorkers(excludeId) {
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
			stopWorker(victim);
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

function startWorker(session, startSeg) {
	stopWorker(session);
	enforceMaxWorkers(session.id);

	const startSec = startSeg * SEG_SECONDS;
	const { pipeline } = session;
	const outPattern = path.join(session.dir, `seg_%05d.${pipeline.segmentExt}`);
	const dummyPlaylist = path.join(session.dir, `worker_${startSeg}.m3u8`);

	const args = [
		"-hide_banner",
		"-loglevel",
		"warning",
		"-user_agent",
		BROWSER_UA,
		"-reconnect",
		"1",
		"-reconnect_streamed",
		"1",
		"-reconnect_delay_max",
		"5",
	];
	if (startSec > 0) {
		args.push("-ss", String(startSec));
	}
	args.push("-i", session.sourceUrl, "-map", "0:v:0", "-map", "0:a:0?");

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
	session.lock = nextLock;
	const worker = await nextLock;

	const ready = await waitForFile(filePath, worker, SEGMENT_WAIT_TIMEOUT_MS);
	if (!ready) {
		throw new Error(
			`Segment ${segIndex} timed out or FFmpeg failed: ${
				worker?.lastStderr?.slice(-200) || "no output"
			}`,
		);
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
	session.lock = nextLock;
	const worker = await nextLock;
	const ready = await waitForFile(filePath, worker, SEGMENT_WAIT_TIMEOUT_MS);
	if (!ready) {
		throw new Error("init.mp4 was not generated in time");
	}
	return filePath;
}

async function downloadSubtitle(session, subtitleUrl) {
	const parsed = await assertPublicUrl(subtitleUrl);
	const extMatch = SUBTITLE_EXT_RE.exec(parsed.pathname);
	if (!extMatch) {
		return null;
	}
	const ext = extMatch[1].toLowerCase();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15_000);
	try {
		const resp = await fetch(parsed.href, {
			signal: controller.signal,
			headers: { "User-Agent": BROWSER_UA },
		});
		if (!resp.ok) {
			return null;
		}
		const ab = await resp.arrayBuffer();
		if (ab.byteLength === 0 || ab.byteLength > MAX_SUBTITLE_BYTES) {
			return null;
		}
		const outPath = path.join(session.dir, `subtitle.${ext}`);
		await fsp.writeFile(outPath, Buffer.from(ab));
		return { ext, path: outPath };
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

async function destroySession(session) {
	stopWorker(session);
	sessions.delete(session.id);
	try {
		await fsp.rm(session.dir, { recursive: true, force: true });
	} catch {
		// ignore cleanup failures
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
}

function streamFile(req, res, filePath, contentType, cacheControl) {
	const stat = fs.statSync(filePath);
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
		parsedSource = await assertPublicUrl(rawUrl);
	} catch (err) {
		sendError(
			res,
			400,
			err instanceof Error ? err.message : "Invalid sourceUrl",
			"INVALID_URL",
		);
		return;
	}

	let probe = {
		duration: Number(body.durationSeconds || 0),
		videoCodec: String(body.videoCodec || "").toLowerCase(),
		pixFmt: "",
		width: 0,
		height: 0,
		audioCodec: String(body.audioCodec || "").toLowerCase(),
		audioChannels: 0,
	};

	const hasCallerMetadata = probe.duration > 0 && probe.videoCodec !== "";
	if (!hasCallerMetadata) {
		try {
			const probed = await runFfprobe(parsedSource.href);
			probe = {
				duration: probed.duration || probe.duration,
				videoCodec: probed.videoCodec || probe.videoCodec,
				pixFmt: probed.pixFmt,
				width: probed.width,
				height: probed.height,
				audioCodec: probed.audioCodec || probe.audioCodec,
				audioChannels: probed.audioChannels,
			};
		} catch (err) {
			if (!(probe.duration > 0)) {
				sendError(
					res,
					502,
					`Failed to probe source media: ${
						err instanceof Error ? err.message : String(err)
					}`,
					"PROBE_FAILED",
				);
				return;
			}
			log("warn", "ffprobe failed; falling back to caller metadata", {
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	if (!(probe.duration > 0)) {
		sendError(res, 400, "Could not determine media duration", "NO_DURATION");
		return;
	}

	// Evict oldest session if we hit MAX_SESSIONS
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
	startWorker(session, 0);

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
				streamFile(req, res, filePath, "video/mp4", "public, max-age=3600");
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
				streamFile(req, res, filePath, contentType, "public, max-age=3600");
			} catch (err) {
				log("error", "Segment generation failed", {
					sessionId: id,
					segIndex,
					error: err instanceof Error ? err.message : String(err),
				});
				sendError(
					res,
					502,
					err instanceof Error ? err.message : "Segment generation failed",
				);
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
			streamFile(req, res, session.subtitle.path, contentType, "public, max-age=3600");
			return;
		}
	}

	sendError(res, 404, "Not found", "NOT_FOUND");
}

await fsp.mkdir(CACHE_DIR, { recursive: true });
// Clean leftover session dirs from prior runs.
for (const entry of await fsp.readdir(CACHE_DIR)) {
	if (SESSION_ID_RE.test(entry)) {
		await fsp.rm(path.join(CACHE_DIR, entry), { recursive: true, force: true }).catch(() => {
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
	});
});

for (const sig of ["SIGINT", "SIGTERM"]) {
	process.on(sig, () => {
		for (const session of sessions.values()) {
			stopWorker(session);
		}
		server.close(() => process.exit(0));
	});
}
