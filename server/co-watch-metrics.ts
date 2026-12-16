import crypto from "node:crypto";
import { conf } from "./ott-config.js";
import { getLogger } from "./logger.js";
import storage from "./storage.js";
import type { Room } from "./room.js";

const log = getLogger("co-watch-metrics");

const FLUSH_INTERVAL_MS = 60_000;
const RETENTION_DAYS = 90;

interface AccumulatedEntry {
	day: string;
	roomHash: string;
	userHash: string;
	seconds: number;
}

const accumulator = new Map<string, AccumulatedEntry>();
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;

function digest(value: string): string {
	// session_secret is required by config validation in production; the fallback keeps
	// isolated unit tests working when they do not run the full config validator.
	const secret = conf.get("session_secret") || "ott-co-watch-metrics";
	return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

function dayString(timestamp: number): string {
	return new Date(timestamp).toISOString().slice(0, 10);
}

/**
 * Called once per room update tick. Only counts rooms with at least two signed-in
 * viewers while playing, so "co-watch" means people watching together, not a single
 * viewer leaving a tab open.
 */
export function recordCoWatchTick(room: Room): void {
	if (room.isTemporary || !room.isPlaying) {
		return;
	}
	const viewers = room.realusers.filter(user => user.isLoggedIn && !!user.user_id);
	if (viewers.length < 2) {
		return;
	}
	const day = dayString(Date.now());
	const roomHash = digest(`room:${room.name.toLowerCase()}`);
	for (const viewer of viewers) {
		const userHash = digest(`user:${viewer.user_id}`);
		const key = `${day}|${roomHash}|${userHash}`;
		const entry = accumulator.get(key) ?? { day, roomHash, userHash, seconds: 0 };
		entry.seconds += 1;
		accumulator.set(key, entry);
	}
}

export async function flushCoWatchMetrics(): Promise<void> {
	if (flushing || accumulator.size === 0) {
		return;
	}
	flushing = true;
	const entries = [...accumulator.values()];
	accumulator.clear();
	try {
		await storage.recordCoWatchSecondsBatch(entries);
	} catch (error) {
		log.error(`Failed to flush co-watch metrics: ${error}`);
	}
	flushing = false;
}

export async function cleanupOldCoWatchMetrics(now = Date.now()): Promise<void> {
	const cutoff = dayString(now - RETENTION_DAYS * 24 * 60 * 60_000);
	try {
		await storage.cleanupCoWatchDaily(cutoff);
	} catch (error) {
		log.error(`Failed to clean up co-watch metrics: ${error}`);
	}
}

export function startCoWatchMetricsFlusher(): void {
	if (flushTimer) {
		return;
	}
	flushTimer = setInterval(() => {
		void flushCoWatchMetrics();
	}, FLUSH_INTERVAL_MS);
	flushTimer.unref?.();
}

export function stopCoWatchMetricsFlusher(): void {
	if (flushTimer) {
		clearInterval(flushTimer);
		flushTimer = null;
	}
}

/** Test helper: drops anything accumulated but not yet flushed. */
export function resetCoWatchAccumulatorForTests(): void {
	accumulator.clear();
}
