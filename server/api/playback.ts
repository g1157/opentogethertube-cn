import { createHash } from "node:crypto";
import express, { type Request } from "express";
import { z } from "zod";
import { Counter, Histogram } from "prom-client";
import { getLogger } from "../logger.js";
import { conf } from "../ott-config.js";
import { ALL_VIDEO_SERVICES, PLAYBACK_DRIFT_BUCKET_SECONDS } from "ott-common/constants.js";

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const log = getLogger("api/playback");

/** Anything longer than a day is a broken client or a forgery, not a viewing session. */
const MAX_SECONDS = 24 * 60 * 60;
const MAX_EVENTS = 100_000;
/** Reports are counters, not events; one every few seconds per client is plenty. */
const REPORT_INTERVAL_MS = 5000;

/**
 * The fixed bucket labels of ott_playback_drift_seconds. Derived from the shared bounds so a
 * client can never widen the label set: the index is the only thing it supplies.
 */
const DRIFT_BUCKET_LABELS = PLAYBACK_DRIFT_BUCKET_SECONDS.map(bound =>
	Number.isFinite(bound) ? String(bound) : "inf",
);

const reportSchema = z.object({
	service: z.string().min(1).max(32),
	startup: z.number().finite().min(0).max(MAX_SECONDS).nullable(),
	rebuffers: z.number().int().min(0).max(MAX_EVENTS),
	rebufferSeconds: z.number().finite().min(0).max(MAX_SECONDS),
	playSeconds: z.number().finite().min(0).max(MAX_SECONDS),
	seeks: z.number().int().min(0).max(MAX_EVENTS),
	errors: z.number().int().min(0).max(MAX_EVENTS),
	// Sync diagnosis and dropped-frame counters. Optional so a cached older client (the
	// frontend reloads within minutes of a deploy) still validates.
	rateWrites: z.number().int().min(0).max(MAX_EVENTS).optional(),
	deadlineSeeks: z.number().int().min(0).max(MAX_EVENTS).optional(),
	maxDriftSeconds: z.number().finite().min(0).max(MAX_SECONDS).optional(),
	bendSeconds: z.number().finite().min(0).max(MAX_SECONDS).optional(),
	// Exactly one entry per bucket: the labels are fixed server-side, so a wrong length is a
	// broken client, not something to interpolate into a time series.
	driftBucketSeconds: z
		.array(z.number().finite().min(0).max(MAX_SECONDS))
		.length(DRIFT_BUCKET_LABELS.length)
		.optional(),
	totalFrames: z.number().int().min(0).max(MAX_EVENTS).optional(),
	droppedFrames: z.number().int().min(0).max(MAX_EVENTS).optional(),
});

/**
 * The service string is a Prometheus label: arbitrary values would create a new time
 * series per unique attacker string and blow up both the registry and Prometheus.
 * Everything outside the known services collapses into "other".
 */
function metricServiceLabel(service: string): string {
	if (service === "other" || (ALL_VIDEO_SERVICES as readonly string[]).includes(service)) {
		return service;
	}
	return "other";
}

const counterStartupSamples = new Counter({
	name: "ott_playback_startup_samples",
	help: "Playback sessions that reached a first frame, by service",
	labelNames: ["service"],
});

const histogramStartupSeconds = new Histogram({
	name: "ott_playback_startup_seconds",
	help: "Seconds from source load to the first playing frame",
	labelNames: ["service"],
	buckets: [0.5, 1, 2, 4, 8, 15, 30, 60],
});

const counterRebuffers = new Counter({
	name: "ott_playback_rebuffers",
	help: "Playback stalls after playback had started, by service",
	labelNames: ["service"],
});

const counterRebufferSeconds = new Counter({
	name: "ott_playback_rebuffer_seconds",
	help: "Time spent stalled after playback had started, by service",
	labelNames: ["service"],
});

const counterPlaySeconds = new Counter({
	name: "ott_playback_play_seconds",
	help: "Time actually played, by service",
	labelNames: ["service"],
});

const counterSeeks = new Counter({
	name: "ott_playback_seeks",
	help: "Seeks performed by the client, including room sync corrections",
	labelNames: ["service"],
});

const counterErrors = new Counter({
	name: "ott_playback_errors",
	help: "Player errors reported by clients, by service",
	labelNames: ["service"],
});

const counterRateWrites = new Counter({
	name: "ott_playback_rate_writes",
	help: "playbackRate writes the sync engine sent to the player, by service",
	labelNames: ["service"],
});

const counterDeadlineSeeks = new Counter({
	name: "ott_playback_deadline_seeks",
	help: "Rate-bend deadlines that ended in a visible seek, by service",
	labelNames: ["service"],
});

const histogramMaxDrift = new Histogram({
	name: "ott_playback_max_drift_seconds",
	help: "Largest room-clock drift seen per source, by service",
	labelNames: ["service"],
	buckets: [0.15, 0.3, 0.5, 1, 3, 10],
});

const counterBendSeconds = new Counter({
	name: "ott_playback_bend_seconds",
	help: "Time the sync engine held a rate bend, by service",
	labelNames: ["service"],
});

const counterDriftSeconds = new Counter({
	name: "ott_playback_drift_seconds",
	help: "Time spent at a room-clock drift inside each fixed bucket, by service",
	labelNames: ["service", "bucket"],
});

const counterTotalFrames = new Counter({
	name: "ott_playback_total_frames",
	help: "Video frames produced by the media pipeline, by service",
	labelNames: ["service"],
});

const counterDroppedFrames = new Counter({
	name: "ott_playback_dropped_frames",
	help: "Video frames dropped rather than displayed, by service",
	labelNames: ["service"],
});

const lastReportAt = new Map<string, number>();
const ipReportWindows = new Map<string, { windowStart: number; count: number }>();
const MAX_TRACKED_REPORTERS = 1024;
const MAX_REPORTS_PER_IP_WINDOW = 8;

function getAuthCookieName(): string {
	try {
		return conf.get("auth_cookie_name") || "token";
	} catch {
		return "token";
	}
}

function extractClientToken(req: Request): string | null {
	const authHeader = req.headers.authorization;
	if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
		const token = authHeader.slice(7).trim();
		if (token) {
			return token;
		}
	}
	const cookieName = getAuthCookieName();
	const parsedCookie = (req.cookies as Record<string, unknown> | undefined)?.[cookieName];
	if (typeof parsedCookie === "string" && parsedCookie.length > 0) {
		return parsedCookie;
	}
	const cookieHeader = req.headers.cookie;
	if (typeof cookieHeader === "string" && cookieHeader.length > 0) {
		for (const part of cookieHeader.split(";")) {
			const eqIdx = part.indexOf("=");
			if (eqIdx === -1) {
				continue;
			}
			const name = part.slice(0, eqIdx).trim();
			if (name !== cookieName) {
				continue;
			}
			const rawValue = part.slice(eqIdx + 1).trim();
			if (!rawValue) {
				continue;
			}
			try {
				return decodeURIComponent(rawValue);
			} catch {
				return rawValue;
			}
		}
	}
	return null;
}

function isIpBurstLimited(ip: string, now: number): boolean {
	const entry = ipReportWindows.get(ip);
	if (!entry || now - entry.windowStart >= REPORT_INTERVAL_MS) {
		// Refresh insertion order so the oldest windows stay at the front for O(1) eviction.
		ipReportWindows.delete(ip);
		ipReportWindows.set(ip, { windowStart: now, count: 1 });
		if (ipReportWindows.size > MAX_TRACKED_REPORTERS) {
			for (const [address, window] of ipReportWindows) {
				if (
					now - window.windowStart > 60_000 ||
					ipReportWindows.size > MAX_TRACKED_REPORTERS
				) {
					ipReportWindows.delete(address);
				} else {
					break;
				}
			}
		}
		return false;
	}
	if (entry.count >= MAX_REPORTS_PER_IP_WINDOW) {
		return true;
	}
	entry.count += 1;
	return false;
}

function isRequestRateLimited(req: Request, ip: string, now: number): boolean {
	const rawToken = extractClientToken(req);
	if (!rawToken) {
		return isRateLimited(ip, now);
	}
	const tokenHash = createHash("sha256").update(rawToken).digest("base64url").slice(0, 16);
	if (isRateLimited(`${ip}:${tokenHash}`, now)) {
		return true;
	}
	return isIpBurstLimited(ip, now);
}

/**
 * One report per client per interval. Reports are cumulative counters, so a burst adds
 * nothing; the map is pruned and bounded so rotated IPs cannot trigger O(N^2) scans.
 */
export function isRateLimited(key: string, now: number) {
	const last = lastReportAt.get(key) ?? 0;
	if (now - last < REPORT_INTERVAL_MS) {
		return true;
	}
	// Refresh insertion order so the oldest entries stay at the front for O(1) eviction.
	lastReportAt.delete(key);
	lastReportAt.set(key, now);
	if (lastReportAt.size > MAX_TRACKED_REPORTERS) {
		for (const [address, at] of lastReportAt) {
			if (now - at > 60_000 || lastReportAt.size > MAX_TRACKED_REPORTERS) {
				lastReportAt.delete(address);
			} else {
				break;
			}
		}
	}
	return false;
}

const router = express.Router();

/**
 * Anonymous, fire-and-forget quality counters from clients. Nothing here is stored per
 * viewer; the values feed the same Prometheus registry the rest of the server uses, so
 * "did playback get worse after this deploy?" is answerable without session records.
 */
router.post("/quality", (req, res) => {
	const now = Date.now();
	const source = req.ip ?? req.socket.remoteAddress ?? "unknown";
	if (isRequestRateLimited(req, source, now)) {
		res.sendStatus(429);
		return;
	}
	const result = reportSchema.safeParse(req.body);
	if (!result.success) {
		res.sendStatus(400);
		return;
	}
	const report = result.data;
	const labels = { service: metricServiceLabel(report.service) };
	counterPlaySeconds.inc(labels, report.playSeconds);
	counterSeeks.inc(labels, report.seeks);
	counterErrors.inc(labels, report.errors);
	if (report.startup !== null) {
		counterStartupSamples.inc(labels, 1);
		histogramStartupSeconds.observe(labels, report.startup);
	}
	if (report.rebuffers > 0) {
		counterRebuffers.inc(labels, report.rebuffers);
	}
	counterRebufferSeconds.inc(labels, report.rebufferSeconds);
	if (report.rateWrites !== undefined) {
		counterRateWrites.inc(labels, report.rateWrites);
	}
	if (report.deadlineSeeks !== undefined) {
		counterDeadlineSeeks.inc(labels, report.deadlineSeeks);
	}
	if (report.maxDriftSeconds !== undefined) {
		histogramMaxDrift.observe(labels, report.maxDriftSeconds);
	}
	if (report.bendSeconds !== undefined) {
		counterBendSeconds.inc(labels, report.bendSeconds);
	}
	if (report.driftBucketSeconds !== undefined) {
		report.driftBucketSeconds.forEach((seconds, index) => {
			// The array length is validated above, so every index has a fixed label; a zero
			// bucket is skipped so a quiet service does not create series per bucket forever.
			if (seconds > 0) {
				counterDriftSeconds.inc({ ...labels, bucket: DRIFT_BUCKET_LABELS[index] }, seconds);
			}
		});
	}
	if (report.totalFrames !== undefined) {
		counterTotalFrames.inc(labels, report.totalFrames);
	}
	if (report.droppedFrames !== undefined) {
		counterDroppedFrames.inc(labels, report.droppedFrames);
	}
	res.sendStatus(204);
});

export default router;
