import { getLogger } from "./logger.js";
import { redisClient } from "./redisclient.js";
import {
	type IRateLimiterStoreOptions,
	RateLimiterMemory,
	RateLimiterRedis,
	type RateLimiterAbstract,
	RateLimiterRes,
} from "rate-limiter-flexible";
import { conf } from "./ott-config.js";
import type { RedisClientType } from "redis";

const log = getLogger("api/rate-limit");
const LINE_BREAK_RE = /\r?\n/;

/**
 * Preview requests are billed per batch rather than per link: a 50-link import should not
 * cost as much as 50 separate previews. Single-URL previews stay at 5 points, keyword
 * searches at 75, and multi-line previews at 5 plus one point per ten non-empty lines
 * (capped at 50).
 */
export function previewAddRateLimitPoints(input: string): number {
	const trimmed = input.trim();
	if (!trimmed.includes("\n")) {
		try {
			return new URL(trimmed).host ? 5 : 75;
		} catch {
			return 75;
		}
	}
	const lineCount = trimmed.split(LINE_BREAK_RE).filter(line => line.trim().length > 0).length;
	return Math.min(50, 5 + Math.ceil(Math.max(1, lineCount) / 10));
}

/**
 * Queue adds are also billed per batch. A single item costs 5 points; larger batches cost
 * 5 plus one point per five items, capped at 60. The REST and WebSocket batch limit (50)
 * keeps any single request at 15 points.
 */
export function queueAddRateLimitPoints(itemCount: number): number {
	if (!Number.isFinite(itemCount) || itemCount <= 1) {
		return 5;
	}
	return Math.min(60, 5 + Math.ceil(Math.ceil(itemCount) / 5));
}

export let rateLimiter: RateLimiterAbstract;
export function buildRateLimiter() {
	const rateLimitOpts: IRateLimiterStoreOptions = {
		storeClient: redisClient,
		points: conf.get("env") === "test" ? 9999999999 : 1000,
		duration: 60 * 60, // seconds
		blockDuration: conf.get("env") === "development" ? 1 : 120,
		inmemoryBlockOnConsumed: conf.get("env") === "test" ? 9999999999 : 1000,
		inmemoryBlockDuration: conf.get("env") === "development" ? 1 : 120,
		keyPrefix: conf.get("rate_limit.key_prefix"),
	};

	rateLimiter =
		conf.get("env") === "test"
			? new RateLimiterMemory(rateLimitOpts)
			: new RateLimiterRedisv4(rateLimitOpts);
}

export async function consumeRateLimitPoints(
	res,
	key: string,
	points: number,
	limiter: RateLimiterAbstract = rateLimiter,
): Promise<boolean> {
	if (!conf.get("rate_limit.enabled")) {
		return true;
	}
	try {
		const info = await limiter.consume(key, points);
		setRateLimitHeaders(res, info);
		return true;
	} catch (e) {
		if (e instanceof Error) {
			throw e;
		} else {
			handleRateLimit(res, e);
			return false;
		}
	}
}

export function setRateLimitHeaders(res, info: RateLimiterRes) {
	res.set("X-RateLimit-Limit", rateLimiter.points);
	res.set("X-RateLimit-Remaining", info.remainingPoints);
	// HTTP headers must not contain a localized timezone name.
	res.set("X-RateLimit-Reset", new Date(Date.now() + info.msBeforeNext).toUTCString());
}

export function handleRateLimit(res, info: RateLimiterRes) {
	log.debug(`Rate limit hit: ${JSON.stringify(info)}`);
	const secs = Math.round(info.msBeforeNext / 1000) || 1;
	res.set("Retry-After", String(secs));
	setRateLimitHeaders(res, info);
	res.status(429).json({
		success: false,
		error: {
			name: "TooManyRequests",
			message: "Too many requests.",
		},
	});
}

const incrTtlLuaScript = `redis.call('set', KEYS[1], 0, 'EX', ARGV[2], 'NX') \
local consumed = redis.call('incrby', KEYS[1], ARGV[1]) \
local ttl = redis.call('pttl', KEYS[1]) \
if ttl == -1 then \
  redis.call('expire', KEYS[1], ARGV[2]) \
  ttl = 1000 * ARGV[2] \
end \
return {consumed, ttl} \
`;

/**
 * This rate limiter is a workaround for redis v4 not being supported by rate-limiter-flexible yet.
 * See: https://github.com/animir/node-rate-limiter-flexible/pull/176
 */
export class RateLimiterRedisv4 extends RateLimiterRedis {
	client: RedisClientType;

	constructor(options: IRateLimiterStoreOptions) {
		super(options);

		this.client = options.storeClient;
	}

	_getRateLimiterRes(_key, changedPoints, result) {
		const [consumed, resTtlMs] = result;

		const consumedPoints = parseInt(consumed);
		const isFirstInDuration = consumedPoints === changedPoints;
		const remainingPoints = Math.max(this.points - consumedPoints, 0);
		const msBeforeNext = resTtlMs;

		return new RateLimiterRes(remainingPoints, msBeforeNext, consumedPoints, isFirstInDuration);
	}

	_upsert(key: string, points: number, msDuration, forceExpire = false) {
		const multi = this.client.multi();

		if (forceExpire) {
			if (msDuration > 0) {
				multi.set(key, points, { PX: msDuration });
			} else {
				multi.set(key, points);
			}

			return multi.pTTL(key).exec(true);
		}

		if (msDuration > 0) {
			return this.client.eval(incrTtlLuaScript, {
				keys: [key],
				arguments: [String(points), String(msDuration / 1000)],
			});
		}

		return multi.incrBy(key, points).pTTL(key).exec(true);
	}

	async _get(key: string) {
		const result = await this.client.multi().get(key).pTTL(key).exec(true);
		const [points] = result;
		if (points === null) {
			return null;
		}
		return result;
	}

	async _delete(key: string) {
		return (await this.client.del(key)) > 0;
	}
}

export default {
	consumeRateLimitPoints,
	setRateLimitHeaders,
	handleRateLimit,
};
