import { getLogger } from "../logger.js";
import express from "express";
import { register } from "prom-client";
import InfoExtractor from "../infoextractor.js";
import { setNoStoreHeaders } from "../client-assets.js";
import { getVoiceUsageSnapshot } from "../voice-budget.js";
import { safeCompareApiKey } from "../admin.js";
import { conf, getRoomQueueLimits } from "../ott-config.js";
import { asyncHandler } from "../util/async-handler.js";
import { redisClient } from "../redisclient.js";
import { sequelize } from "../models/index.js";

const router = express.Router();
const log = getLogger("api/status");

const HEALTH_PROBE_TIMEOUT_MS = 1000;
const HEALTH_CACHE_TTL_MS = 3000;

type DependencyHealth = "ok" | "down" | "skipped";

interface HealthStatus {
	status: "ok" | "degraded";
	searchEnabled: boolean;
	discordEnabled: boolean;
	maxQueueItems: number;
	maxQueueImportLines: number;
	dependencies: {
		database: DependencyHealth;
		redis: DependencyHealth;
	};
}

let cachedHealth: { expiresAt: number; value: HealthStatus } | null = null;

export function resetHealthCacheForTests(): void {
	cachedHealth = null;
}

async function withProbeTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => {
					reject(new Error("Health probe timed out"));
				}, timeoutMs);
				timer.unref?.();
			}),
		]);
	} finally {
		if (timer) {
			clearTimeout(timer);
		}
	}
}

async function probeRedis(): Promise<DependencyHealth> {
	if (!redisClient) {
		return "skipped";
	}
	try {
		await withProbeTimeout(redisClient.ping(), HEALTH_PROBE_TIMEOUT_MS);
		return "ok";
	} catch (error) {
		log.warn(
			`Health probe: redis unavailable (${error instanceof Error ? error.name : "unknown"})`,
		);
		return "down";
	}
}

async function probeDatabase(): Promise<DependencyHealth> {
	// SQLite is a local file opened with the process; it has no remote dependency to probe.
	if (conf.get("db.mode") === "sqlite" || !sequelize) {
		return "skipped";
	}
	try {
		await withProbeTimeout(sequelize.authenticate(), HEALTH_PROBE_TIMEOUT_MS);
		return "ok";
	} catch (error) {
		log.warn(
			`Health probe: database unavailable (${error instanceof Error ? error.name : "unknown"})`,
		);
		return "down";
	}
}

async function readHealthStatus(): Promise<HealthStatus> {
	const now = Date.now();
	if (cachedHealth && cachedHealth.expiresAt > now) {
		return cachedHealth.value;
	}
	const [database, redis] = await Promise.all([probeDatabase(), probeRedis()]);
	const healthy = database !== "down" && redis !== "down";
	const { maxQueueItems, maxQueueImportLines } = getRoomQueueLimits();
	const value: HealthStatus = {
		status: healthy ? "ok" : "degraded",
		searchEnabled: InfoExtractor.isSearchAvailable(),
		discordEnabled: Boolean(conf.get("discord.client_id") && conf.get("discord.client_secret")),
		maxQueueItems,
		maxQueueImportLines,
		dependencies: { database, redis },
	};
	cachedHealth = { expiresAt: now + HEALTH_CACHE_TTL_MS, value };
	return value;
}

router.get(
	"/",
	asyncHandler(async (_req, res) => {
		const health = await readHealthStatus();
		if (health.status !== "ok") {
			res.status(503);
		}
		res.json(health);
	}),
);

router.get("/version", (_req, res) => {
	setNoStoreHeaders(res);
	res.json({ revision: process.env.OTT_CLIENT_REVISION ?? null });
});

function isLocalOrAdmin(req: express.Request): boolean {
	if (safeCompareApiKey(req.get("apikey"))) {
		return true;
	}
	// If trust_proxy is 0 but forwarding headers are present, the request arrived via an
	// unconfigured local reverse proxy; fail closed instead of treating it as local loopback.
	const hasForwardingHeaders = Boolean(req.get("x-forwarded-for") || req.get("x-real-ip"));
	if (conf.get("trust_proxy") === 0 && hasForwardingHeaders) {
		return false;
	}
	const local = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
	return local;
}

router.get(
	"/metrics",
	asyncHandler(async (req, res) => {
		if (!isLocalOrAdmin(req)) {
			res.sendStatus(403);
			return;
		}
		res.type("text/plain; version=0.0.4").send(await register.metrics());
	}),
);

/**
 * Local estimate of voice relay usage, in the unit Cloudflare bills on. This is not the invoice;
 * reconcile it against the Cloudflare dashboard so the budget brake tracks real spend.
 */
router.get(
	"/voice",
	asyncHandler(async (req, res) => {
		if (!isLocalOrAdmin(req)) {
			res.sendStatus(403);
			return;
		}
		setNoStoreHeaders(res);
		res.json(await getVoiceUsageSnapshot());
	}),
);

export default router;
