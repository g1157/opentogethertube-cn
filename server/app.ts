import express from "express";
import http from "node:http";
import fs from "node:fs";
import { getLogger, setLogLevel } from "./logger.js";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { Strategy as DiscordStrategy } from "passport-discord";
import { Strategy as BearerStrategy } from "passport-http-bearer";
import { metricsMiddleware } from "./metrics.js";
import { loadModels, sequelize } from "./models/index.js";
import { buildApiRouter } from "./api.js";
import { buildClients, redisClient, registerRedisMetrics } from "./redisclient.js";
import usermanager from "./usermanager.js";
import tokens from "./auth/tokens.js";
import websockets from "./websockets.js";
import clientmanager from "./clientmanager.js";
import roommanager from "./roommanager.js";
import bodyParser from "body-parser";
import { loadConfigFile, conf, setLogger, validateConfig } from "./ott-config.js";
import { buildRateLimiter } from "./rate-limit.js";
import { initExtractor } from "./infoextractor.js";
import session, { type SessionOptions } from "express-session";
import RedisStore from "connect-redis";
import { setupPostgresMetricsCollection } from "./storage.metrics.js";
import cookieparser from "cookie-parser";
import { clientStaticFiles, setNoStoreHeaders } from "./client-assets.js";
import { renderSpaHtml } from "./share-card.js";
import { installSecurityHeaders } from "./security-headers.js";
import { apiErrorHandler } from "./api/error-handler.js";
import { createTrustProxyWarningMiddleware } from "./trust-proxy-warning.js";
import {
	startNotificationScheduler,
	stopNotificationScheduler,
} from "./notifications-scheduler.js";
import {
	startCoWatchMetricsFlusher,
	stopCoWatchMetricsFlusher,
	flushCoWatchMetrics,
} from "./co-watch-metrics.js";

const app = express();

export async function main() {
	const log = getLogger("app");

	setLogger(getLogger("config"));
	loadConfigFile();
	setLogLevel(conf.get("log.level"));
	if (process.argv.includes("--validate")) {
		const result = validateConfig();
		if (!result.ok) {
			log.error("Config validation failed:");
			log.error(result.value.message);
			process.exit(1);
		} else {
			log.info("Config validation passed");
			process.exit(0);
		}
	}

	const env = conf.get("env");
	const heroku = conf.get("heroku");
	const docker = conf.get("docker");
	const dbmode = conf.get("db.mode");
	log.info(`Environment: ${env}`);
	log.info(`Is Heroku? ${heroku}`);
	log.info(`Is Docker? ${docker}`);
	log.info(`Database mode: ${dbmode}`);

	if (conf.get("env") !== "test" && conf.get("room.allow_anonymous_permanent_rooms")) {
		log.warn(
			"room.allow_anonymous_permanent_rooms is enabled: anonymous users can create permanent rooms. Set it to false in production.",
		);
	}

	const searchEnabled = conf.get("add_preview.search.enabled");
	log.info(`Search enabled: ${searchEnabled}`);

	const searchProvider = conf.get("add_preview.search.provider");
	log.info(`Search provider: ${searchProvider}`);

	const rateLimitEnabled = conf.get("rate_limit.enabled");
	log.info(`Rate limiting enabled: ${rateLimitEnabled}`);

	loadModels();
	await buildClients();
	buildRateLimiter();

	if (
		conf.get("env") === "production" &&
		conf.get("db.mode") !== "sqlite" &&
		conf.get("db.metrics")
	) {
		setupPostgresMetricsCollection(sequelize);
	}

	const handleShutdown = async () => {
		try {
			await shutdown();
		} catch (error) {
			getLogger("app").error(`Shutdown failed: ${String(error)}`);
			process.exit(1);
		}
	};
	process.on("SIGINT", () => {
		void handleShutdown();
	});
	process.on("SIGTERM", () => {
		void handleShutdown();
	});
	installUnhandledRejectionLogger();

	app.use(metricsMiddleware);
	app.use(createTrustProxyWarningMiddleware(conf.get("trust_proxy")));
	installSecurityHeaders(app, conf.get("base_url"));
	app.use(cookieparser(conf.get("session_secret")));

	const server = http.createServer(app);
	async function checkRedis() {
		if (performance) {
			const start = performance.now();
			await redisClient.ping();
			const duration = performance.now() - start;
			log.info(`Latency to redis: ${duration}ms`);
		}
	}
	await checkRedis();
	if (conf.get("env") !== "test" && conf.get("redis.metrics")) {
		registerRedisMetrics();
	}

	const sessionOpts: SessionOptions = {
		name: conf.get("session_cookie_name"),
		store: new RedisStore({ client: redisClient }),
		secret: conf.get("session_secret"),
		resave: false,
		saveUninitialized: false,
		unset: "keep",
		proxy: conf.get("env") === "production",
		cookie: {
			maxAge: 30 * 24 * 60 * 60 * 1000, // 1 month, in milliseconds
			sameSite: "lax",
		},
	};
	if (conf.get("trust_proxy") > 0) {
		log.warn(
			`Trusting ${conf.get(
				"trust_proxy",
			)} layers of reverse proxy, X-Forwarded-* headers will be trusted.`,
		);
		app.set("trust proxy", conf.get("trust_proxy"));
	}
	if (
		conf.get("env") === "production" &&
		// biome-ignore lint/complexity/noExtraBooleanCast: biome migration
		!!conf.get("hostname") &&
		!conf.get("hostname").includes("localhost") &&
		conf.get("trust_proxy") > 0
	) {
		// @ts-expect-error
		sessionOpts.cookie.secure = true;
	}
	if (conf.get("force_insecure_cookies")) {
		log.warn("FORCE_INSECURE_COOKIES found, cookies will only be set on http, not https");
		// @ts-expect-error
		sessionOpts.cookie.secure = false;
	}
	const sessions = session(sessionOpts);

	if (fs.existsSync("../client/dist")) {
		// serve static files without creating a bunch of sessions
		app.use(conf.get("base_url"), clientStaticFiles("../client/dist"));
	} else {
		log.warn("no dist folder found");
	}

	app.use(sessions);

	passport.use(new LocalStrategy({ usernameField: "user" }, usermanager.authCallback));
	passport.use(
		new DiscordStrategy(
			{
				clientID: conf.get("discord.client_id") ?? "NONE",
				clientSecret: conf.get("discord.client_secret") ?? "NONE",
				callbackURL:
					(!conf.get("hostname") || conf.get("hostname").includes("localhost")
						? "http"
						: "https") +
					`://${conf.get("hostname")}${conf.get("base_url")}/api/auth/discord/callback`,
				scope: ["identify"],
				state: true,
				passReqToCallback: true,
			},
			usermanager.authCallbackDiscord,
		),
	);
	passport.use(
		new BearerStrategy(async (token, done) => {
			if (!(await tokens.validate(token))) {
				return done(null, false);
			}
			const ottsession = await tokens.getSessionInfo(token);
			if (ottsession.isLoggedIn) {
				return done(null, ottsession);
			}
			return done(null, false);
		}),
	);
	passport.serializeUser(usermanager.serializeUser);
	passport.deserializeUser(usermanager.deserializeUser);
	app.use(passport.initialize());
	app.use(usermanager.passportErrorHandler);
	usermanager.setup();
	websockets.setup(server);
	await clientmanager.setup();
	await roommanager.start();

	app.use(bodyParser.json()); // to support JSON-encoded bodies
	app.use(
		bodyParser.urlencoded({
			// to support URL-encoded bodies
			extended: true,
		}),
	);

	app.use((req, res, next) => {
		if (!req.path.startsWith("/api") || req.path.startsWith("/api/status")) {
			next();
			return;
		}
		log.info(`> ${req.method} ${req.path}`);
		log.silly(`request ip: ${req.ip} X-Forwarded-For: ${req.headers["x-forwarded-for"]}`);
		next();
	});

	async function serveBuiltFiles(req, res) {
		setNoStoreHeaders(res);
		res.setHeader("Content-type", "text/html");
		try {
			const contents = await fs.promises.readFile("../client/dist/index.html");
			let html = contents.toString();
			try {
				const acceptLanguage =
					typeof req.headers["accept-language"] === "string"
						? req.headers["accept-language"]
						: undefined;
				html = await renderSpaHtml(html, req.path, { acceptLanguage });
			} catch (error) {
				log.error(
					`Failed to render share page for ${req.path}: ${
						error instanceof Error ? (error.stack ?? error.message) : String(error)
					}`,
				);
			}
			res.send(html);
		} catch {
			res.status(500).send("Failed to serve page, try again later.");
		}
	}

	const api = buildApiRouter();
	app.use(`${conf.get("base_url")}/api`, api);
	if (fs.existsSync("../client/dist")) {
		app.get("*", serveBuiltFiles);
	} else {
		log.warn("no dist folder found, run `yarn build` to build the client");
		app.get("*", (req, res) => {
			res.status(404).send(
				"File not found - Client files not found. Run `yarn build` to build the client.",
			);
		});
	}

	// Errors raised before a route (notably body-parser) bypass the API router, so give
	// `/api` requests the same JSON error shape here as well.
	app.use((error, req, res, next) => {
		const apiPath = `${conf.get("base_url")}/api`;
		if (req.path === apiPath || req.path.startsWith(`${apiPath}/`)) {
			apiErrorHandler(error, req, res, next);
			return;
		}
		next(error);
	});

	await initExtractor();

	//start our server
	if (conf.get("env") !== "test") {
		startNotificationScheduler();
		startCoWatchMetricsFlusher();
		const host = conf.get("bind_host") || undefined;
		server.listen({ port: conf.get("port"), host }, () => {
			const addr = server.address();
			if (!addr) {
				log.error("Failed to start server!");
				process.exit(1);
			}
			if (typeof addr === "string") {
				log.info(`Server started on ${addr}`);
			} else {
				log.info(`Server started on ${addr.address} port ${addr.port}`);
			}
		});
	}

	return {
		app,
	};
}

let unhandledRejectionLoggerInstalled = false;

/**
 * A rejection nobody handled would otherwise take the process down with only Node's default
 * report. Log it through the app logger instead, so a background failure (a Redis blip, a
 * stray timer) shows up in the same stream as everything else instead of a crash loop.
 */
function installUnhandledRejectionLogger() {
	if (unhandledRejectionLoggerInstalled) {
		return;
	}
	unhandledRejectionLoggerInstalled = true;
	process.on("unhandledRejection", reason => {
		const detail = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
		getLogger("app").error(`Unhandled promise rejection: ${detail}`);
	});
}

async function shutdown() {
	stopNotificationScheduler();
	stopCoWatchMetricsFlusher();
	await flushCoWatchMetrics();
	// The order here is important. We want to get all the clients disconnected first, so they don't get the room unloaded message when all the rooms get unloaded.
	clientmanager.shutdown();
	// let the clients disconnect
	await new Promise(resolve => setTimeout(resolve, 1000));
	await roommanager.shutdown();
	process.exit(0);
}

// Test suites explicitly await main(); importing this module must not start a second server.
if (conf.get("env") !== "test" || process.argv.includes("--validate")) {
	try {
		await main();
	} catch (error) {
		getLogger("app").error(
			`Failed to start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
		);
		// A partially initialized process still holds Redis/DB handles; staying alive would
		// serve nothing but keep the failure hidden from the supervisor until the next probe.
		process.exit(1);
	}
}
