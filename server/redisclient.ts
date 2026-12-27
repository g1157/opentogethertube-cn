import redis, { type RedisClientOptions, type RedisClientType } from "redis";
import { Counter, Gauge } from "prom-client";
import { conf } from "./ott-config.js";
import { getLogger } from "./logger.js";
const log = getLogger("redisclient");

/**
 * How long a connection attempt may take before it fails. Without this a Redis host that
 * drops packets holds the connect (and every request waiting behind it) until the OS
 * gives up, minutes later.
 */
const REDIS_CONNECT_TIMEOUT_MS = 5000;

/**
 * Upper bound for a single command. node-redis v4 has no global command timeout, so a
 * server that accepts connections but never answers would pin everything that awaits it.
 */
const REDIS_COMMAND_TIMEOUT_MS = 5000;

function buildOptions(): RedisClientOptions<redis.RedisDefaultModules> {
	const heroku = conf.get("heroku");
	const redisUrl = conf.get("redis.url");
	const tls = redisUrl?.startsWith("rediss");
	const db = conf.get("redis.db") ?? undefined;
	const redisOptions: RedisClientOptions<redis.RedisDefaultModules> = redisUrl
		? {
				url: redisUrl,
				socket: tls
					? {
							tls: true,
							rejectUnauthorized: !heroku,
							connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
						}
					: { connectTimeout: REDIS_CONNECT_TIMEOUT_MS },
				database: db,
			}
		: {
				socket: {
					port: conf.get("redis.port") ?? undefined,
					host: conf.get("redis.host") ?? undefined,
					connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
				},
				username: conf.get("redis.username") ?? undefined,
				password: conf.get("redis.password") ?? undefined,
				database: conf.get("redis.db") ?? undefined,
			};
	// While the client is reconnecting, queueing commands only piles up work that is
	// stale by the time Redis comes back; reject them and let callers retry or fail fast.
	redisOptions.disableOfflineQueue = true;
	redisOptions.commandsQueueMaxLength = 1000;
	return redisOptions;
}

/** Commands the application actually awaits; generated methods bypass `sendCommand`. */
const TIMED_COMMANDS = [
	"get",
	"getDel",
	"set",
	"setEx",
	"exists",
	"del",
	"incr",
	"incrBy",
	"expire",
	"pExpire",
	"ttl",
	"pTTL",
	"keys",
	"info",
	"dbSize",
	"publish",
	"eval",
	"ping",
] as const;

type RedisCommand = (...args: unknown[]) => unknown;

export function applyCommandTimeout(client: RedisClientType<redis.RedisDefaultModules>): void {
	// Unit tests replace the driver with a mock that exposes commands directly.
	if (typeof client.commandOptions !== "function") {
		return;
	}

	const record = client as unknown as Record<string, RedisCommand | undefined>;
	for (const name of TIMED_COMMANDS) {
		const original = record[name];
		if (typeof original !== "function") {
			continue;
		}
		record[name] = async (...args: unknown[]) => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), REDIS_COMMAND_TIMEOUT_MS);
			timer.unref?.();
			try {
				// Passing the command options as the first argument makes node-redis attach the
				// signal to this queued command; aborting therefore removes it from the queue
				// instead of only letting the caller give up.
				const options = client.commandOptions({ signal: controller.signal });
				return await original.call(client, options, ...args);
			} catch (error) {
				if (controller.signal.aborted) {
					throw new Error(
						`Redis ${name} command timed out after ${REDIS_COMMAND_TIMEOUT_MS}ms`,
					);
				}
				throw error;
			} finally {
				clearTimeout(timer);
			}
		};
	}

	// Multi/exec is used by the rate limiter. node-redis does not accept a per-command
	// signal for the queued batch, so at least fail the caller at the deadline; the socket
	// remains the owner of a command that was already sent.
	const multi = record.multi;
	if (typeof multi === "function") {
		record.multi = (...args: unknown[]) => {
			const instance = multi.call(client, ...args) as {
				exec?: (...execArgs: unknown[]) => unknown;
			};
			if (typeof instance?.exec !== "function") {
				return instance;
			}
			const exec = instance.exec.bind(instance);
			instance.exec = async (...execArgs: unknown[]) => {
				let timer: ReturnType<typeof setTimeout> | undefined;
				try {
					return await Promise.race([
						Promise.resolve(exec(...execArgs)),
						new Promise((_resolve, reject) => {
							timer = setTimeout(() => {
								reject(
									new Error(
										`Redis multi command timed out after ${REDIS_COMMAND_TIMEOUT_MS}ms`,
									),
								);
							}, REDIS_COMMAND_TIMEOUT_MS);
							timer.unref?.();
						}),
					]);
				} finally {
					if (timer) {
						clearTimeout(timer);
					}
				}
			};
			return instance;
		};
	}

	// Direct `sendCommand` callers are rare but still need the same deadline. The generated
	// commands above do not pass through this method, so both layers are required.
	const sendCommand = client.sendCommand?.bind(client);
	if (typeof sendCommand === "function") {
		client.sendCommand = (async (args: never, options?: never) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			try {
				return await Promise.race([
					sendCommand(args, options),
					new Promise((_resolve, reject) => {
						timer = setTimeout(() => {
							reject(
								new Error(
									`Redis command timed out after ${REDIS_COMMAND_TIMEOUT_MS}ms`,
								),
							);
						}, REDIS_COMMAND_TIMEOUT_MS);
						timer.unref?.();
					}),
				]);
			} finally {
				if (timer) {
					clearTimeout(timer);
				}
			}
		}) as unknown as typeof client.sendCommand;
	}
}

export let redisClient: RedisClientType<redis.RedisDefaultModules>;
/** @deprecated use redisClient, it uses promises now. */
export let redisClientAsync: RedisClientType<redis.RedisDefaultModules>;
export async function buildClients(): Promise<void> {
	log.info("Building redis clients");
	redisClient = redis.createClient(buildOptions()) as RedisClientType<redis.RedisDefaultModules>;
	applyCommandTimeout(redisClient);
	redisClient.on("error", errorLogger("main"));
	redisClientAsync = redisClient;
	await redisClient.connect();
}
export async function createSubscriber(): Promise<RedisClientType> {
	const client = redisClient.duplicate();
	client.on("error", errorLogger("subscriber"));
	await client.connect();
	return client;
}

function errorLogger(note: string) {
	return (err: unknown) => {
		log.error(`Redis client error (${note}): ${err}`);
		if (err instanceof Error) {
			counterRedisClientErrors.inc({ error: err.name });
		} else {
			counterRedisClientErrors.inc({ error: "Unknown" });
		}
	};
}

/**
 * Deletes keys that match the specified pattern. Probably very slow. Not for use in production.
 * @param patterns Patterns of keys to delete
 */
export async function delPattern(client: RedisClientType, ...patterns: string[]): Promise<void> {
	for (const pattern of patterns) {
		for (const key of await client.keys(pattern)) {
			await client.del(key);
		}
	}
}

function parseRedisInfo(lines: string[]): Record<string, string> {
	const info: Record<string, string> = {};
	for (const _line of lines) {
		const line = _line.trim();
		if (line.startsWith("#")) {
			continue;
		}
		if (!line.includes(":")) {
			continue;
		}
		const [key, value] = line.split(":");
		info[key] = value;
	}
	return info;
}

/** Map of the redis metric name to our prometheus counter. */
const redisMetrics: Record<string, Counter | Gauge> = {};

export async function registerRedisMetrics(): Promise<void> {
	if (Object.keys(redisMetrics).length > 0) {
		return;
	}

	redisMetrics["used_memory"] = new Gauge({
		name: "redis_used_memory",
		help: "The amount of memory used by Redis",
	});

	redisMetrics["used_memory_rss"] = new Gauge({
		name: "redis_used_memory_rss",
		help: "The amount of memory used by Redis, including the shared memory",
	});

	redisMetrics["used_memory_peak"] = new Gauge({
		name: "redis_used_memory_peak",
		help: "The peak amount of memory used by Redis",
	});

	redisMetrics["used_memory_lua"] = new Gauge({
		name: "redis_used_memory_lua",
		help: "The amount of memory used by Lua",
	});

	redisMetrics["used_memory_scripts"] = new Gauge({
		name: "redis_used_memory_scripts",
		help: "The amount of memory used by Redis scripts",
	});

	redisMetrics["maxmemory"] = new Gauge({
		name: "redis_maxmemory",
		help: "The maximum amount of memory Redis can use",
	});

	redisMetrics["mem_fragmentation_ratio"] = new Gauge({
		name: "redis_mem_fragmentation_ratio",
		help: "The ratio of used_memory_rss to used_memory",
	});

	redisMetrics["mem_fragmentation_bytes"] = new Gauge({
		name: "redis_mem_fragmentation_bytes",
		help: "The difference between used_memory_rss and used_memory",
	});

	redisMetrics["mem_clients_normal"] = new Gauge({
		name: "redis_mem_clients_normal",
		help: "The amount of memory used by normal clients",
	});

	redisMetrics["total_connections_received"] = new Counter({
		name: "redis_total_connections_received",
		help: "The total number of connections received by Redis",
	});

	redisMetrics["total_commands_processed"] = new Counter({
		name: "redis_total_commands_processed",
		help: "The total number of commands processed by Redis",
	});

	redisMetrics["instantaneous_ops_per_sec"] = new Gauge({
		name: "redis_instantaneous_ops_per_sec",
		help: "The number of commands processed per second",
	});

	redisMetrics["total_net_input_bytes"] = new Counter({
		name: "redis_total_net_input_bytes",
		help: "The total number of bytes read from the network by Redis",
	});

	redisMetrics["total_net_output_bytes"] = new Counter({
		name: "redis_total_net_output_bytes",
		help: "The total number of bytes sent to the network by Redis",
	});

	redisMetrics["expired_keys"] = new Gauge({
		name: "redis_expired_keys",
		help: "The number of keys that have expired",
	});

	redisMetrics["evicted_keys"] = new Gauge({
		name: "redis_evicted_keys",
		help: "The number of keys that have been evicted",
	});

	redisMetrics["keyspace_hits"] = new Counter({
		name: "redis_keyspace_hits",
		help: "The number of successful lookup of keys in the main dictionary",
	});

	redisMetrics["keyspace_misses"] = new Counter({
		name: "redis_keyspace_misses",
		help: "The number of failed lookup of keys in the main dictionary",
	});

	redisMetrics["pubsub_channels"] = new Gauge({
		name: "redis_pubsub_channels",
		help: "The number of active channels",
	});

	redisMetrics["total_reads_processed"] = new Counter({
		name: "redis_total_reads_processed",
		help: "The total number of reads processed by Redis",
	});

	redisMetrics["total_writes_processed"] = new Counter({
		name: "redis_total_writes_processed",
		help: "The total number of writes processed by Redis",
	});

	await collectRedisMetrics();
	const timer = setInterval(async () => {
		try {
			await collectRedisMetrics();
		} catch (err) {
			log.warn(`Failed to collect redis metrics: ${String(err)}`);
		}
	}, 1000 * 60);
	timer.unref();
}

async function collectRedisMetrics() {
	log.silly("Collecting redis metrics");
	const redisInfoStats = await redisClient.info("stats");
	const redisInfoMemory = await redisClient.info("memory");
	const redisInfoStatsParsed = parseRedisInfo(redisInfoStats.trim().split("\n"));
	const redisInfoMemoryParsed = parseRedisInfo(redisInfoMemory.trim().split("\n"));
	const mergedInfo = { ...redisInfoStatsParsed, ...redisInfoMemoryParsed };

	let countMetricsCollected = 0;
	let countMetricsSkipped = 0;
	for (const [key, value] of Object.entries(mergedInfo)) {
		if (key in redisMetrics) {
			const metric = redisMetrics[key];
			const parsed = Number(value);
			if (metric instanceof Counter) {
				metric.reset();
				metric.inc(parsed);
				countMetricsCollected++;
			} else if (metric instanceof Gauge) {
				metric.set(parsed);
				countMetricsCollected++;
			} else {
				log.warn(`Unknown metric type ${metric}`);
				countMetricsSkipped++;
			}
		}
	}
	log.silly(`Collected ${countMetricsCollected} redis metrics, skipped ${countMetricsSkipped}`);
}

// biome-ignore lint/correctness/noUnusedVariables: biome migration
const gaugeRedisDbsize = new Gauge({
	name: "redis_keys_count",
	help: "The number of keys in the database",
	async collect() {
		const dbsize = await redisClient.dbSize();
		this.set(dbsize);
	},
});

const counterRedisClientErrors = new Counter({
	name: "ott_redis_client_errors",
	help: "The number of errors encountered by the redis client",
	labelNames: ["error"],
});
