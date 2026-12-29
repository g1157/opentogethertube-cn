/* eslint-disable camelcase */
import fs from "node:fs";
import path from "node:path";
import validator from "validator";
import convict from "convict";
import { parse as parseToml } from "smol-toml";
import type winston from "winston";
import {
	ALL_VIDEO_SERVICES,
	DEFAULT_MAX_QUEUE_IMPORT_LINES,
	DEFAULT_MAX_QUEUE_ITEMS,
	HARD_MAX_QUEUE_IMPORT_LINES,
	HARD_MAX_QUEUE_ITEMS,
	MAX_CHAT_HISTORY,
} from "ott-common/constants.js";
import { type Result, err, ok, intoResult } from "ott-common/result.js";

convict.addParser({ extension: "toml", parse: parseToml });

// Note that all schema objects MUST include `default`, even if its set to null
// A default value of null and nullable == false will make the option required

convict.addFormat({
	name: "balancer-config",
	validate: (sources, schema) => {
		if (!Array.isArray(sources)) {
			throw new Error("Balancer config must be an array");
		}

		for (const source of sources) {
			convict(schema.children).load(source).validate();
		}
	},
});

convict.addFormat({
	name: "chat-history-size",
	validate: value => {
		if (!Number.isInteger(value) || value < 0 || value > MAX_CHAT_HISTORY) {
			throw new Error(`must be an integer between 0 and ${MAX_CHAT_HISTORY}`);
		}
	},
	coerce: value => Number(value),
});

convict.addFormat({
	name: "room-queue-limit",
	validate: value => {
		if (!Number.isInteger(value) || value < 1 || value > HARD_MAX_QUEUE_ITEMS) {
			throw new Error(`must be an integer between 1 and ${HARD_MAX_QUEUE_ITEMS}`);
		}
	},
	coerce: value => Number(value),
});

export const conf = convict({
	env: {
		doc: "The application environment.",
		format: ["production", "development", "test"],
		default: "development",
		env: "NODE_ENV",
	},
	docker: {
		doc: "Whether the server is running in a docker container.",
		format: Boolean,
		default: false,
		env: "DOCKER",
	},
	heroku: {
		doc: "Whether the server is running on heroku.",
		format: Boolean,
		default: false,
		env: "HEROKU",
	},
	port: {
		doc: "The port to bind.",
		format: "port",
		default: 3000,
		env: "PORT",
	},
	bind_host: {
		doc: "Optional address to listen on, independent of the public hostname.",
		format: String,
		default: "",
		env: "OTT_BIND_HOST",
	},
	hostname: {
		doc: "The domain name that the server is running on.",
		format: String,
		default: "localhost",
		env: "OTT_HOSTNAME",
	},
	base_url: {
		doc: "The base URL of the server.",
		format: String,
		default: "",
		env: "OTT_BASE_URL",
	},
	log: {
		level: {
			doc: "The log level to use.",
			format: ["silly", "debug", "info", "warn", "error"],
			default: "info",
			env: "LOG_LEVEL",
		},
		file: {
			doc: "The file to output logs to. If not provided, logs will only be printed to stdout.",
			format: String,
			default: null,
			env: "LOG_FILE",
			nullable: true,
		},
	},
	db: {
		mode: {
			doc: "The database mode to use.",
			format: ["sqlite", "postgres"],
			default: "sqlite",
			env: "DB_MODE",
		},
		url: {
			doc: "The database connection URL.",
			format: String,
			default: null,
			env: "DATABASE_URL",
			nullable: true,
			sensitive: true,
		},
		host: {
			doc: "The database host.",
			format: String,
			default: "localhost",
			env: "POSTGRES_HOST",
		},
		port: {
			doc: "The database port.",
			format: "port",
			default: 5432,
			env: "POSTGRES_PORT",
		},
		name: {
			doc: "The database name.",
			format: String,
			default: "opentogethertube",
			env: "POSTGRES_DB",
		},
		user: {
			doc: "The database user.",
			format: String,
			default: "ott",
			env: "POSTGRES_USER",
		},
		password: {
			doc: "The database user's password.",
			format: String,
			default: null as string | null,
			env: "POSTGRES_PASSWORD",
			nullable: true,
			sensitive: true,
		},
		metrics: {
			doc: "Whether to allow OTT to collect database metrics and expose them alongside the rest of the metrics.",
			format: Boolean,
			default: true,
		},
	},
	redis: {
		url: {
			doc: "The redis connection URL.",
			format: String,
			default: "",
			env: "REDIS_URL",
			nullable: true,
			sensitive: true,
		},
		host: {
			doc: "The redis host. The redis URL will take precedence over this option.",
			format: String,
			default: null,
			env: "REDIS_HOST",
			nullable: true,
		},
		port: {
			doc: "The redis port. The redis URL will take precedence over this option.",
			format: "port",
			default: null,
			env: "REDIS_PORT",
			nullable: true,
		},
		username: {
			doc: "The redis username. The redis URL will take precedence over this option.",
			format: String,
			default: null as string | null,
			env: "REDIS_USERNAME",
			nullable: true,
		},
		password: {
			doc: "The redis password. The redis URL will take precedence over this option.",
			format: String,
			default: null as string | null,
			env: "REDIS_PASSWORD",
			nullable: true,
			sensitive: true,
		},
		db: {
			doc: "The redis database. The redis URL will take precedence over this option.",
			format: "nat",
			default: 0,
			env: "REDIS_DB",
		},
		metrics: {
			doc: "Whether to allow OTT to collect redis metrics and expose them alongside the rest of the metrics.",
			format: Boolean,
			default: true,
		},
	},
	add_preview: {
		search: {
			enabled: {
				doc: "Enable search functionality.",
				format: Boolean,
				default: true,
				env: "ENABLE_SEARCH",
			},
			provider: {
				doc: "Search provider to use.",
				format: ["youtube"],
				default: "youtube",
				env: "SEARCH_PROVIDER",
			},
			min_query_length: {
				doc: "Minimum length of a search query.",
				format: "nat",
				default: 3,
				env: "ADD_PREVIEW_SEARCH_MIN_LENGTH",
			},
			results_count: {
				doc: "Number of search results to return.",
				format: "nat",
				default: 8,
				env: "ADD_PREVIEW_SEARCH_RESULTS_COUNT",
			},
		},
		playlist_results_count: {
			doc: "Max number of videos in a playlist to return.",
			format: "nat",
			default: 40,
			env: "ADD_PREVIEW_PLAYLIST_RESULTS_COUNT",
		},
	},
	info_extractor: {
		services: {
			doc: "An allowlist of enabled video services. By default, all services are enabled.",
			format: Array,
			default: ALL_VIDEO_SERVICES,
		},
		youtube: {
			api_key: {
				default: "",
				doc: "Youtube API key.",
				format: String,
				env: "YOUTUBE_API_KEY",
				sensitive: true,
			},
			truncate_description: {
				doc: "The number of characters to truncate the description to, or null to not truncate.",
				format: "nat",
				default: null as number | null,
				nullable: true,
			},
		},
		direct: {
			ffprobe_path: {
				doc: "Path to ffprobe.",
				format: String,
				env: "FFPROBE_PATH",
				default: null,
				nullable: true,
			},
			preview_max_bytes: {
				doc: "Max number of bytes to download to generate a preview of a video.",
				format: "nat",
				default: null,
				env: "DIRECT_PREVIEW_MAX_BYTES",
				nullable: true,
			},
			ffprobe_strategy: {
				doc: "The strategy to use for running ffprobe. Run supports HTTP seeking to MP4 tail indexes; stream reads sequentially.",
				format: ["stream", "disk", "run"],
				default: "run",
				env: "FFPROBE_STRATEGY",
			},
		},
		google_drive: {
			api_key: {
				default: null,
				doc: "Google Drive API key.",
				format: String,
				env: "GOOGLE_DRIVE_API_KEY",
				sensitive: true,
				nullable: true,
			},
		},
		peertube: {
			instances: {
				default: [
					"video.sadmin.io",
					"tube.shanti.cafe",
					"video.antopie.org",
					"peertube.tmp.rcp.tf",
					"dalek.zone",
					"video.4d2.org",
					"peertube.foxfam.club",
					"peertube.1312.media",
					"video.sadmin.io",
					"videos.brookslawson.com",
					"video.chadwaltercummings.me",
				],
				doc: "List of Peertube instances to allow.",
				format: Array,
				env: "PEERTUBE_INSTANCES",
				children: {
					format: String,
				},
			},
			emit_as_direct: {
				default: true,
				doc: "Whether to emit Peertube videos as direct or hls videos instead of Peertube videos. This is useful if the Peertube embeds are broken.",
				format: Boolean,
				env: "PEERTUBE_EMIT_AS_DIRECT",
			},
		},
		invidious: {
			instances: {
				default: ["yt.safh.de", "inv.nadeko.net", "yewtu.be"],
				doc: "List of Invidious instances as array",
				format: Array,
				env: "INVIDIOUS_INSTANCES",
				children: {
					format: String,
				},
			},
		},
	},
	rate_limit: {
		enabled: {
			doc: "Enable rate limiting.",
			format: Boolean,
			default: true,
			env: "ENABLE_RATE_LIMIT",
		},
		key_prefix: {
			doc: "The prefix to use for rate limit keys, which are stored in redis.",
			format: String,
			default: "rateLimit",
			env: "RATE_LIMIT_KEY_PREFIX",
		},
	},
	security: {
		csp_enforce: {
			doc: "Send the minimal CSP as an enforcing header instead of Report-Only. Enable after reviewing CSP reports.",
			format: Boolean,
			default: false,
			env: "CSP_ENFORCE",
		},
	},
	push: {
		enabled: {
			doc: "Enable Web Push notifications. Requires VAPID keys and HTTPS.",
			format: Boolean,
			default: false,
			env: "ENABLE_PUSH_NOTIFICATIONS",
		},
		vapid_public_key: {
			doc: "VAPID public key (base64url).",
			format: String,
			default: "",
			env: "PUSH_VAPID_PUBLIC_KEY",
		},
		vapid_private_key: {
			doc: "VAPID private key (base64url).",
			format: String,
			default: "",
			env: "PUSH_VAPID_PRIVATE_KEY",
			sensitive: true,
		},
		subject: {
			doc: "VAPID subject, a mailto: address or an https: URL.",
			format: String,
			default: "mailto:admin@localhost",
			env: "PUSH_VAPID_SUBJECT",
		},
		lead_minutes: {
			doc: "How many minutes before a scheduled screening to send a reminder.",
			format: "nat",
			default: 10,
			env: "PUSH_SCREENING_LEAD_MINUTES",
		},
	},
	voice: {
		enabled: {
			doc: "Enable room voice chat. Audio is peer-to-peer; the server only relays signaling.",
			format: Boolean,
			default: false,
			env: "ENABLE_VOICE_CHAT",
		},
		ice_servers: {
			doc: 'JSON array of STUN (and optional TURN) servers handed to clients, e.g. [{"urls":"stun:host:3478"},{"urls":"turn:host:3478","username":"u","credential":"p"}]. These cost nothing but never relay. Empty uses a built-in STUN default.',
			format: String,
			default: "",
			env: "VOICE_ICE_SERVERS",
		},
		turn_ice_servers: {
			doc: "JSON array of relay (TURN) servers. Used by static relay channels. Withheld when no channel is available, so direct connections stay free.",
			format: String,
			default: "",
			env: "VOICE_TURN_ICE_SERVERS",
		},
		turn_channels: {
			doc: 'JSON array of relay channel groups with per-account monthly caps, e.g. [{"id":"cloudflare","kind":"cloudflare","keys":[{"id":"cf-a","keyId":"...","apiToken":"...","monthlyLimitMb":700000},{"id":"cf-b","keyId":"...","apiToken":"...","monthlyLimitMb":700000}]}]. Each key has its own cap; within a group the first working key is used until it reaches its cap or fails, then the next. Direct traffic consumes no quota.',
			format: String,
			default: "",
			env: "VOICE_TURN_CHANNELS",
			sensitive: true,
		},
		cloudflare_turn: {
			key_id: {
				doc: "Cloudflare Realtime TURN key ID. When this and the API token are set, the server mints short-lived TURN credentials instead of using the static relay list.",
				format: String,
				default: "",
				env: "VOICE_CLOUDFLARE_TURN_KEY_ID",
			},
			api_token: {
				doc: "Cloudflare Realtime TURN key API token. Keep it server-side; it can mint unlimited TURN credentials.",
				format: String,
				default: "",
				env: "VOICE_CLOUDFLARE_TURN_API_TOKEN",
				sensitive: true,
			},
			ttl_seconds: {
				doc: "Lifetime of a generated TURN credential in seconds. Clamped to 300-172800; kept short (default 900s) and refreshed for active voice participants.",
				format: "nat",
				default: 900,
				env: "VOICE_CLOUDFLARE_TURN_TTL_SECONDS",
			},
		},
		max_participants_per_room: {
			doc: "Maximum simultaneous voice participants per room. 0 disables the limit.",
			format: "nat",
			default: 6,
			env: "VOICE_MAX_PARTICIPANTS_PER_ROOM",
		},
		max_concurrent_rooms: {
			doc: "Maximum number of rooms with voice at the same time. 0 disables the limit.",
			format: "nat",
			default: 0,
			env: "VOICE_MAX_CONCURRENT_ROOMS",
		},
		monthly_relay_mb: {
			doc: "Deprecated global relay cap in megabytes. 0 disables it; per-account caps are configured in turn_channels instead.",
			format: "nat",
			default: 0,
			env: "VOICE_MONTHLY_RELAY_MB",
		},
		monthly_relay_mb_max: {
			doc: "Deprecated hard global relay cap in megabytes. 0 disables it; per-account caps are configured in turn_channels instead.",
			format: "nat",
			default: 0,
			env: "VOICE_MONTHLY_RELAY_MB_MAX",
		},
		audio_bitrate_kbps: {
			doc: "Per-stream bitrate used only to estimate relayed volume for the budget, in kilobits per second.",
			format: "nat",
			default: 40,
			env: "VOICE_AUDIO_BITRATE_KBPS",
		},
		usage_tick_seconds: {
			doc: "How often relayed volume is accrued while voice is active, in seconds.",
			format: "nat",
			default: 15,
			env: "VOICE_USAGE_TICK_SECONDS",
		},
	},
	api_key: {
		doc: "API key for the performing admin tasks. If not provided, no admin tasks will be available.",
		format: String,
		env: "OPENTOGETHERTUBE_API_KEY",
		default: "",
		sensitive: true,
	},
	session_secret: {
		default: null as unknown as string,
		format: String,
		env: "SESSION_SECRET",
		sensitive: true,
	},
	auth_cookie_name: {
		doc: "Authentication cookie name, unique for instances sharing a hostname.",
		format: String,
		default: "token",
		env: "AUTH_COOKIE_NAME",
	},
	session_cookie_name: {
		doc: "Express session cookie name, unique for instances sharing a hostname.",
		format: String,
		default: "connect.sid",
		env: "SESSION_COOKIE_NAME",
	},
	discord: {
		client_id: {
			doc: "Discord client ID. Required for discord login.",
			format: String,
			env: "DISCORD_CLIENT_ID",
			default: null,
			nullable: true,
		},
		client_secret: {
			doc: "Discord client secret. Required for discord login.",
			format: String,
			env: "DISCORD_CLIENT_SECRET",
			default: null,
			sensitive: true,
			nullable: true,
		},
	},
	trust_proxy: {
		doc: "How many layers of reverse proxies to trust for source IP addresses. 0 trusts nothing, so a client cannot set its own X-Forwarded-For and choose its rate-limit bucket. Deployments behind a proxy set this to the real hop count (deploy/next-compose.yml defaults to 0 as well).",
		format: "nat",
		default: 0,
		env: "TRUST_PROXY",
	},
	short_url: {
		doc: 'The domain to use in the copyable "Share Invite" URL. This environment var must be present during building the client, otherwise it will not work.',
		format: String,
		env: "OTT_SHORT_URL_HOSTNAME",
		default: "",
		nullable: true,
	},
	force_insecure_cookies: {
		doc: "Force insecure cookies. This is useful if you are running behind a reverse proxy that handles SSL.",
		format: Boolean,
		default: false,
		env: "FORCE_INSECURE_COOKIES",
	},
	balancing: {
		enabled: {
			doc: "Whether to listen for connections from load balancers.",
			format: Boolean,
			default: false,
			env: "BALANCING_ENABLED",
		},
		port: {
			doc: "The port to listen for load balancer connections on.",
			format: "port",
			default: 3002,
			env: "BALANCING_PORT",
		},
		region: {
			doc: "The region that this server is in.",
			format: String,
			default: "unknown",
			env: "BALANCING_REGION",
		},
	},
	mail: {
		enabled: {
			doc: "Whether to enable sending emails.",
			format: Boolean,
			default: false,
		},
		mailjet_api_key: {
			doc: "Mailjet API key.",
			format: String,
			env: "MAILJET_API_KEY",
			default: null as string | null,
			nullable: true,
			sensitive: true,
		},
		mailjet_api_secret: {
			doc: "Mailjet API secret.",
			format: String,
			env: "MAILJET_API_SECRET",
			default: null as string | null,
			nullable: true,
			sensitive: true,
		},
		sender_email: {
			doc: "Email address to send emails from.",
			format: String,
			default: null as string | null,
			nullable: true,
		},
		sender_name: {
			doc: "Display name to send emails as.",
			format: String,
			default: "OpenTogetherTube",
		},
		mailjet_sandbox: {
			doc: "Whether to use Mailjet's sandbox mode. This will prevent emails from being sent, but will still validate the request.",
			format: Boolean,
			default: false,
		},
	},
	cors_proxy: {
		doc: "The domain name of the cors proxy to use for cors-protected video services. If not provided, cors-protected video services will not work.",
		format: String,
		default: null as string | null,
		nullable: true,
	},
	vod: {
		sources_json: {
			doc: "Optional JSON string of server-managed VOD CMS sources (TVBox/MoonTV/LibreTV/array format). Never ships default third-party sites.",
			format: String,
			default: "",
			env: "VOD_SOURCES_JSON",
		},
		m3u8_proxy_enabled: {
			doc: "Whether to allow signed M3U8 manifest rewriting and ad-segment filtering for VOD CMS streams (never proxies video segment bytes).",
			format: Boolean,
			default: true,
			env: "VOD_M3U8_PROXY_ENABLED",
		},
	},
	room: {
		enable_create_temporary: {
			doc: "Whether to allow creating temporary rooms.",
			format: Boolean,
			default: true,
		},
		enable_create_permanent: {
			doc: "Whether to allow creating permanent rooms.",
			format: Boolean,
			default: true,
		},
		allow_anonymous_permanent_rooms: {
			doc: "Whether anonymous users may create permanent rooms. Production deployments should set this to false and require login.",
			format: Boolean,
			default: true,
			env: "ROOM_ALLOW_ANONYMOUS_PERMANENT_ROOMS",
		},
		chat_history_size: {
			doc: `Number of recent chat messages replayed to viewers who join a room. 0 disables history. Maximum ${MAX_CHAT_HISTORY}.`,
			format: "chat-history-size",
			default: 50,
			env: "ROOM_CHAT_HISTORY_SIZE",
		},
		max_queue_items: {
			doc: `Maximum number of videos a room queue can hold (1-${HARD_MAX_QUEUE_ITEMS}).`,
			format: "room-queue-limit",
			default: DEFAULT_MAX_QUEUE_ITEMS,
			env: "ROOM_MAX_QUEUE_ITEMS",
		},
		max_queue_import_lines: {
			doc: `Maximum number of non-empty lines accepted by one multi-line import (1-${HARD_MAX_QUEUE_IMPORT_LINES}). Values above room.max_queue_items are capped to that limit.`,
			format: "room-queue-limit",
			default: DEFAULT_MAX_QUEUE_IMPORT_LINES,
			env: "ROOM_MAX_QUEUE_IMPORT_LINES",
		},
		unload_after: {
			doc: "The interval in seconds to after a room is considered inactive that the server will keep the room alive.",
			format: Number,
			default: 300, // 5 minutes
		},
		expire_after: {
			doc: "The interval in seconds that redis will keep a room's state when it is not stale.",
			format: Number,
			default: 2 * 3600, // 2 hours
		},
	},
	users: {
		enable_registration: {
			doc: "Whether to allow user account registration.",
			format: Boolean,
			default: true,
		},
	},
	video: {
		sponsorblock: {
			enabled: {
				doc: "Whether to enable fetching skipable segments from sponsorblock.",
				format: Boolean,
				default: true,
			},
			cache_ttl: {
				doc: "The duration in seconds to cache sponsorblock segments for.",
				format: "nat",
				default: 60 * 60 * 24 * 7, // 1 week
			},
		},
	},
});

export interface RoomQueueLimits {
	maxQueueItems: number;
	maxQueueImportLines: number;
}

/**
 * Effective queue and import limits. Configuration validation rejects out-of-range values
 * at startup; the clamping here keeps direct `conf.set` calls in tests and unusual runtime
 * states safe, and keeps the import limit within the queue capacity.
 */
export function getRoomQueueLimits(): RoomQueueLimits {
	const clamp = (value: unknown, fallback: number, max: number): number => {
		const numeric = Number(value);
		if (!Number.isFinite(numeric)) {
			return fallback;
		}
		return Math.min(max, Math.max(1, Math.trunc(numeric)));
	};
	const maxQueueItems = clamp(
		conf.get("room.max_queue_items"),
		DEFAULT_MAX_QUEUE_ITEMS,
		HARD_MAX_QUEUE_ITEMS,
	);
	const configuredImportLines = clamp(
		conf.get("room.max_queue_import_lines"),
		DEFAULT_MAX_QUEUE_IMPORT_LINES,
		HARD_MAX_QUEUE_IMPORT_LINES,
	);
	return {
		maxQueueItems,
		maxQueueImportLines: Math.min(configuredImportLines, maxQueueItems),
	};
}

function getExtraBaseConfig(): string | undefined {
	if (conf.get("heroku")) {
		return "heroku.base.toml";
	} else if (conf.get("docker")) {
		return "docker.base.toml";
	} else {
		return undefined;
	}
}

export function loadConfigFile() {
	const extraBaseConfig = getExtraBaseConfig();
	if (extraBaseConfig) {
		const extraBaseConfigPath = path.resolve(process.cwd(), `../env/${extraBaseConfig}`);
		if (fs.existsSync(extraBaseConfigPath)) {
			log.info(`Loading extra base config from ${extraBaseConfigPath}`);
			conf.loadFile(extraBaseConfigPath);
		} else {
			log.warn(`No extra base config found at ${extraBaseConfigPath}`);
		}
	}

	const configPath = path.resolve(process.cwd(), "../env/base.toml");
	if (fs.existsSync(configPath)) {
		log.info(`Loading config from ${configPath}`);
		conf.loadFile(configPath);
	} else {
		log.warn(`No config found at ${configPath}`);
	}

	const environment = conf.get("env");
	const envConfigPath = path.resolve(process.cwd(), `../env/${environment}.toml`);
	if (fs.existsSync(envConfigPath)) {
		log.info(`Loading environment config from ${envConfigPath}`);
		conf.loadFile(envConfigPath);
	} else {
		log.warn(`No environment config found at ${envConfigPath}`);
	}

	postProcessConfig();

	conf.validate({ allowed: "warn" });
}

export function validateConfig(): Result<void, Error> {
	const mailEnabled = conf.get("mail.enabled");
	const mailResult = validateMail();
	const confResult = intoResult(() => conf.validate({ allowed: "strict" }));

	if ((!mailResult.ok && mailEnabled) || !confResult.ok) {
		if (!mailResult.ok) {
			log.error(mailResult.value.message);
		}

		if (!confResult.ok) {
			log.error(confResult.value.message);
		}

		return err(new Error("Invalid configuration."));
	}

	if (conf.get("session_secret").length < 80) {
		log.error(
			"session_secret must be at least 80 characters long. Use a password generator to generate a secure alphanumeric secret.",
		);
		log.error("This can also be set with the SESSION_SECRET environment variable.");
		return err(new Error("Invalid configuration."));
	}

	return ok(undefined);
}

function postProcessConfig(): void {
	if (process.env.REDIS_TLS_URL) {
		log.info("Found REDIS_TLS_URL. Using it for redis.url.");
		conf.set("redis.url", process.env.REDIS_TLS_URL);
	}

	if (process.env.POSTGRES_DB_USERNAME) {
		log.warn("POSTGRES_DB_USERNAME is deprecated. Please use POSTGRES_USER instead.");
		conf.set("db.user", process.env.POSTGRES_DB_USERNAME);
	}

	if (process.env.POSTGRES_DB_PASSWORD) {
		log.warn("POSTGRES_DB_PASSWORD is deprecated. Please use POSTGRES_PASSWORD instead.");
		conf.set("db.password", process.env.POSTGRES_DB_PASSWORD);
	}

	if (process.env.POSTGRES_DB_HOST) {
		log.warn("POSTGRES_DB_HOST is deprecated. Please use POSTGRES_HOST instead.");
		conf.set("db.host", process.env.POSTGRES_DB_HOST);
	}

	if (process.env.POSTGRES_DB_NAME) {
		log.warn("POSTGRES_DB_NAME is deprecated. Please use POSTGRES_DB instead.");
		conf.set("db.database", process.env.POSTGRES_DB_NAME);
	}

	if (conf.get("env") === "test") {
		conf.set("session_secret", "test");
	}

	for (const service of conf.get("info_extractor.services")) {
		if (!ALL_VIDEO_SERVICES.includes(service)) {
			log.warn(`Unknown video service ${service} found in config. Ignoring.`);
		}
	}

	if (conf.get("mail.enabled")) {
		if (conf.get("env") === "test") {
			log.warn("Mail is enabled in test mode. Forcing sandbox mode.");
			conf.set("mail.mailjet_sandbox", true);
		}

		const result = validateMail();
		if (!result.ok) {
			log.error(result.value.message);
			log.error("Disabling mail");
			conf.set("mail.enabled", false);
		}
	}

	if (process.env.FLY_REGION) {
		log.info("Found FLY_REGION. Using it for balancing.region.");
		conf.set("balancing.region", process.env.FLY_REGION);
	}
}

function validateMail(): Result<void, Error> {
	const sender = conf.get("mail.sender_email");

	if (sender && !validator.isEmail(sender)) {
		return err(new Error(`Invalid email address ${sender} found in config.`));
	}

	if (!conf.get("mail.mailjet_api_key") || !conf.get("mail.mailjet_api_secret")) {
		return err(new Error("Mailjet API key and secret are required to send mail."));
	}

	if (conf.get("env") === "test") {
		return err(new Error("Mail is enabled in test mode. Forcing sandbox mode."));
	}

	return ok(undefined);
}

let log: winston.Logger | Console = console;
export function setLogger(l: winston.Logger): void {
	log = l;
}
