/* eslint-disable @typescript-eslint/explicit-function-return-type */
// redis-mock has not been updated for node-redis v4 yet, but the main changes
// in the API are camelCase names and promises instead of callback, so we can work around it.
// https://github.com/yeahoffline/redis-mock/issues/195
import redis from "redis-mock";
// @ts-expect-error Work-around redis-mock types reporting incorrectly as v4 redis.
import type { RedisClient } from "@types/redis";
import { promisify } from "node:util";
const client = redis.createClient() as unknown as RedisClient;
const rawSetEx = promisify(client.setex).bind(client);
const rawExpire = promisify(client.expire).bind(client);
const get = promisify(client.get).bind(client);
const del = promisify(client.del).bind(client);
const getDelLocks = new Map<string, Promise<void>>();
// Node timers overflow signed 32-bit milliseconds (~24.85 days) to 1ms, which causes redis-mock
// keys with 30/62/90-day TTLs to expire immediately and emit TimeoutOverflowWarning noise.
const MAX_SAFE_TTL_SECONDS = 2_000_000;

function clampTtlSeconds(seconds: number): number {
	return Math.min(seconds, MAX_SAFE_TTL_SECONDS);
}

const setEx = (key: string, seconds: number, value: string) =>
	rawSetEx(key, clampTtlSeconds(seconds), value);
const expire = (key: string, seconds: number) => rawExpire(key, clampTtlSeconds(seconds));

/**
 * Serialize read-and-delete per key so concurrent callers observe Redis GETDEL semantics.
 */
async function getDel(key: string): Promise<string | null> {
	const prev = getDelLocks.get(key) ?? Promise.resolve();
	let release!: () => void;
	const current = new Promise<void>(resolve => {
		release = resolve;
	});
	const tail = (async () => {
		await prev;
		await current;
	})();
	getDelLocks.set(key, tail);
	await prev;
	try {
		const value = (await get(key)) as string | null;
		if (value !== null) {
			await del(key);
		}
		return value;
	} finally {
		release();
		if (getDelLocks.get(key) === tail) {
			getDelLocks.delete(key);
		}
	}
}

const v4Client = {
	connect: () => undefined,
	get,
	getDel,
	set: setFixed,
	del,
	incr: promisify(client.incr).bind(client),
	incrby: promisify(client.incrby).bind(client),
	incrBy: promisify(client.incrby).bind(client),
	hSet: promisify(client.hset).bind(client),
	hGet: promisify(client.hget).bind(client),
	hDel: promisify(client.hdel).bind(client),
	flushAll: promisify(client.flushall).bind(client),
	setEx,
	expire,
	mGet: promisify(client.mget).bind(client),
	pSetEx: (key: string, ms: number, value: string) => setEx(key, ms / 1000, value),
	on: () => undefined,
	publish: promisify(client.publish).bind(client),
	ping: promisify(client.ping).bind(client),
	exists: promisify(client.exists).bind(client),
	duplicate: () => v4Client,
	subscribe: () => undefined,
	keys: promisify(client.keys).bind(client),
	// Add additional functions as needed...
};

/**
 * A version of set that supports EX and atomic NX options matching node-redis v4.
 */
async function setFixed(
	key: string,
	value: string,
	opts?: Record<string, any>,
): Promise<"OK" | null> {
	const set: any = promisify(client.set).bind(client);
	const extras: any[] = [];
	if (opts !== undefined && Object.hasOwn(opts, "EX")) {
		extras.push("EX", clampTtlSeconds(opts.EX));
	}
	if (opts !== undefined && opts.NX) {
		// Serialize per key so concurrent SET NX calls observe atomic Redis semantics.
		const prev = getDelLocks.get(key) ?? Promise.resolve();
		let release!: () => void;
		const current = new Promise<void>(resolve => {
			release = resolve;
		});
		const tail = (async () => {
			await prev;
			await current;
		})();
		getDelLocks.set(key, tail);
		await prev;
		try {
			const existing = await get(key);
			if (existing !== null) {
				return null;
			}
			await set(key, value, ...extras);
			return "OK";
		} finally {
			release();
			if (getDelLocks.get(key) === tail) {
				getDelLocks.delete(key);
			}
		}
	}
	await set(key, value, ...extras);
	return "OK";
}

export default { ...redis, createClient: () => v4Client };
