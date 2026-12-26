import { getLogger } from "./logger.js";
import _ from "lodash";
import { passwordHasher } from "./util/argon2.js";
import { getArgon2HashOptions } from "./util/argon2-options.js";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import passport from "passport";
import crypto from "node:crypto";
import { User as UserModel, Room as RoomModel } from "./models/index.js";
import type { User } from "./models/user.js";
import { delPattern, redisClient } from "./redisclient.js";
import { type RateLimiterAbstract, RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import { RateLimiterRedisv4, consumeRateLimitPoints, rateLimiter } from "./rate-limit.js";
import tokens from "./auth/tokens.js";
import nocache from "nocache";
import { generateGuestNickname } from "./nicknames.js";
import { USERNAME_LENGTH_MAX } from "ott-common/constants.js";
import {
	FeatureDisabledException,
	InvalidVerifyKey,
	LengthOutOfRangeException,
	NoEmail,
	UserNotFound,
} from "./exceptions.js";
import { conf } from "./ott-config.js";
import type { AuthToken } from "ott-common/models/types.js";
import { EventEmitter } from "node:events";
import { Sequelize, UniqueConstraintError } from "sequelize";
import { type Email, type Mailer, type MailerError, MailjetMailer, MockMailer } from "./mailer.js";
import { type Result, err } from "ott-common/result.js";
import type {
	OttApiRequestAccountRecoveryStart,
	OttApiRequestAccountRecoveryVerify,
	OttResponseBody,
} from "ott-common/models/rest-api.js";
import { counterHttpErrors } from "./metrics.js";
import { OttException } from "ott-common/exceptions.js";
import {
	OttApiRequestAccountRecoveryStartSchema,
	OttApiRequestAccountRecoveryVerifySchema,
} from "ott-common/models/zod-schemas.js";
import { ZodError } from "zod";
import { fromZodError } from "zod-validation-error";
import { asyncHandler } from "./util/async-handler.js";
import { withPasswordHashSlot } from "./room-password.js";

const log = getLogger("usermanager");
export const router = express.Router();
const PASSWORD_HAS_LOWERCASE_REGEX = /^(?=.*[a-z])/;
const PASSWORD_HAS_UPPERCASE_REGEX = /^(?=.*[A-Z])/;
const PASSWORD_HAS_NUMBER_REGEX = /^(?=.*[0-9])/;
const PASSWORD_HAS_SYMBOL_REGEX = /^(?=.*[!@#$%^&*])/;
const PASSWORD_MIN_LENGTH_REGEX = /^(?=.{8,})/;
const ARGON2_HASH_PREFIX_REGEX = /^\$argon2(id|i|d)?\$/;
const TRAILING_NULL_BYTES_REGEX = /\0+$/;

export type UserManagerEvents = "userModified" | "login" | "logout";
export type UserManagerEventHandlers<E> = E extends "userModified"
	? (token: AuthToken) => void
	: E extends "login"
		? (user: User, token: AuthToken) => void
		: E extends "logout"
			? (user: User, token: AuthToken) => void
			: never;
const bus = new EventEmitter();

let maxWrongAttemptsByIPperDay;
let maxConsecutiveFailsByUsernameAndIP;
let limiterSlowBruteByIP: RateLimiterAbstract;
let limiterConsecutiveFailsByUsernameAndIP: RateLimiterAbstract;
export let mailer: Mailer = new MockMailer();

export function setup() {
	log.debug("Setting up user manager");
	maxWrongAttemptsByIPperDay = conf.get("env") === "test" ? 9999999999 : 100;
	maxConsecutiveFailsByUsernameAndIP = conf.get("env") === "test" ? 9999999999 : 10;

	const opts1 = {
		storeClient: redisClient,
		keyPrefix: "login_fail_ip_per_day",
		points: maxWrongAttemptsByIPperDay,
		duration: 60 * 60 * 24,
		blockDuration: 60 * 60 * 24, // Block for 1 day, if 100 wrong attempts per day
	};
	limiterSlowBruteByIP =
		conf.get("env") === "test" ? new RateLimiterMemory(opts1) : new RateLimiterRedisv4(opts1);

	const opts2 = {
		storeClient: redisClient,
		keyPrefix: "login_fail_consecutive_username_and_ip",
		points: maxConsecutiveFailsByUsernameAndIP,
		duration: 60 * 60 * 24 * 90, // Store number for 90 days since first fail
		blockDuration: 60 * 60, // Block for 1 hour
	};
	limiterConsecutiveFailsByUsernameAndIP =
		conf.get("env") === "test" ? new RateLimiterMemory(opts2) : new RateLimiterRedisv4(opts2);

	if (conf.get("mail.enabled")) {
		log.debug("Setting up mailer");
		mailer =
			conf.get("env") === "test"
				? new MockMailer()
				: new MailjetMailer(
						conf.get("mail.mailjet_api_key"),
						conf.get("mail.mailjet_api_secret"),
					);
	}
}

function on<E extends UserManagerEvents>(event: E, listener: UserManagerEventHandlers<E>) {
	bus.on(event, listener);
}

function off<E extends UserManagerEvents>(event: E, listener: UserManagerEventHandlers<E>) {
	bus.off(event, listener);
}

router.get("/", nocache(), (req, res) => {
	if (req.user) {
		const user = {
			username: req.user.username,
			loggedIn: true,
			discordLinked: !!req.user.discordId,
		};
		res.json(user);
	} else {
		// Always answer, even if the session claims logged-in while the user lookup is
		// missing; otherwise the request hangs forever.
		const user = {
			loggedIn: false,
			username: req.ottsession?.username,
		};
		res.json(user);
	}
});

router.post(
	"/",
	nocache(),
	asyncHandler(async (req, res) => {
		if (!(await consumeRateLimitPoints(res, req.ip, 5))) {
			return;
		}
		if (typeof req.body?.username !== "string" || req.body.username.length === 0) {
			res.status(400).json({
				success: false,
				error: {
					message: "Missing argument (username)",
				},
			});
			return;
		}
		if (req.body.username.length > USERNAME_LENGTH_MAX) {
			// throw new LengthOutOfRangeException("Username length", { max: USERNAME_LENGTH_MAX });
			res.status(400).json({
				success: false,
				error: {
					name: "LengthOutOfRangeException",
					message: `Username length must be less than or equal to ${USERNAME_LENGTH_MAX}`,
				},
			});
			return;
		}
		let oldUsername: string = "";
		if (req.user) {
			oldUsername = req.user.username;
			req.user.username = req.body.username;
			try {
				// HACK: the unique constraint on the model is fucking broken
				if (await isUsernameTaken(req.body.username)) {
					throw new UsernameTakenError();
				}
				await req.user.save();
			} catch (err) {
				if (
					err.name === "SequelizeUniqueConstraintError" ||
					err.name === "UsernameTakenError"
				) {
					await req.user.reload();
					res.status(400).json({
						success: false,
						error: {
							name: "UsernameTaken",
							message: "Somebody else is already using that username.",
						},
					});
					return;
				} else {
					log.error(`Unknown error occurred when saving user to database ${err.message}`);
					res.status(500).json({
						success: false,
						error: {
							message: "An unknown error occurred.",
						},
					});
					return;
				}
			}
			res.json({
				success: true,
			});
		} else {
			if (!req.ottsession) {
				log.error("ottsession missing from request");
				res.json({
					success: false,
				});
				return;
			}
			if (req.ottsession.isLoggedIn) {
				// should be impossible
				log.warn("no user, but logged in. forcing session into logged out state");
				req.ottsession = {
					isLoggedIn: false,
					username: generateGuestNickname(req.get("accept-language")),
				};
			}
			oldUsername = req.ottsession.username;
			req.ottsession.username = req.body.username;
			await tokens.setSessionInfo(req.token!, req.ottsession);
			res.json({
				success: true,
			});
		}
		log.info(`${oldUsername} changed username to ${req.body.username}`);
		onUserModified(req.token!, req.user ? req.user.id : null);
	}),
);

/**
 * Reset consecutive username failures on success, but refund only this request's IP
 * reservation: failures against other accounts must retain their daily IP cost.
 */
async function clearSuccessfulLoginPoints(usernameIPkey: string, ipAddr: string): Promise<void> {
	try {
		await Promise.all([
			limiterConsecutiveFailsByUsernameAndIP.delete(usernameIPkey),
			limiterSlowBruteByIP.reward(ipAddr),
		]);
	} catch (e) {
		log.warn(`Failed to settle successful login points: ${String(e)}`);
	}
}

function loginAsync(req: Pick<express.Request, "login">, user: User): Promise<void> {
	return new Promise((resolve, reject) => {
		req.login(user, err => (err ? reject(err) : resolve()));
	});
}

function logoutAsync(req: express.Request): Promise<void> {
	return new Promise((resolve, reject) => {
		req.logout(err => (err ? reject(err) : resolve()));
	});
}

function authenticateLocal(
	req: express.Request,
	res: express.Response,
	next: express.NextFunction,
): Promise<{ error?: Error; user?: User }> {
	return new Promise(resolve => {
		passport.authenticate("local", (error: Error | null, user?: User | false) => {
			resolve({ error: error ?? undefined, user: user || undefined });
		})(req, res, next);
	});
}

router.post(
	"/login",
	asyncHandler(async (req, res, next) => {
		const ipAddr = req.ip;
		const identifier = req.body.user ?? req.body.email ?? req.body.username;
		// Fold only the quota key; Passport still receives the original credential text.
		const usernameIPkey = `${String(identifier ?? "").toLowerCase()}_${ipAddr}`;
		const rateLimited = conf.get("rate_limit.enabled");

		if (rateLimited) {
			// Reserve the username budget first: a rejected username must not spend IP points.
			// Both reservations precede authentication, so a burst cannot pass a read-only check.
			const budgets = [
				{ limiter: limiterConsecutiveFailsByUsernameAndIP, key: usernameIPkey },
				{ limiter: limiterSlowBruteByIP, key: ipAddr },
			];
			const reservations: typeof budgets = [];
			try {
				for (const budget of budgets) {
					await budget.limiter.consume(budget.key);
					reservations.push(budget);
				}
			} catch (e) {
				// A rejected consume may not have charged a point (e.g. an in-memory block).
				// Refund only successful reservations, never the rejecting bucket itself.
				await Promise.all(
					reservations.map(async ({ limiter, key }) => {
						try {
							await limiter.reward(key);
						} catch (refundError) {
							log.warn(
								`Failed to refund unused login reservation: ${String(refundError)}`,
							);
						}
					}),
				);
				if (!(e instanceof RateLimiterRes)) {
					next(
						e instanceof Error
							? e
							: new Error("Could not reserve login rate-limit points"),
					);
					return;
				}
				const retrySecs = Math.max(1, Math.ceil(e.msBeforeNext / 1000));
				res.set("Retry-After", String(retrySecs));
				res.status(429).json({
					error: {
						name: "TooManyRequests",
						message: "Too many attempts.",
					},
				});
				return;
			}
		}

		// For backwards compatibility
		req.body.user = identifier;

		const { error, user } = await authenticateLocal(req, res, next);
		if (error) {
			res.status(401).json({
				success: false,
				error: {
					message: error.message,
				},
			});
			return;
		}
		if (!user) {
			res.status(401).json({
				success: false,
				error: {
					message: "Either the user or password was not provided.",
				},
			});
			return;
		}
		if (rateLimited) {
			void clearSuccessfulLoginPoints(usernameIPkey, ipAddr);
		}
		await loginAsync(req, user);
		// Rotate the token on privilege change: reusing the pre-login guest token
		// would let anyone who planted it (shared computer, subdomain cookie)
		// take over the account after login (session fixation).
		const newToken: AuthToken = await tokens.mint();
		req.ottsession = { isLoggedIn: true, user_id: user.id };
		await tokens.setSessionInfo(newToken, req.ottsession);
		try {
			onUserLogIn(user, newToken);
		} catch (err) {
			log.error(`An unknown error occurred when running onUserLogIn: ${err} ${err.message}`);
		}
		if (req.token) {
			await tokens.revoke(req.token);
		}
		req.token = newToken;
		res.cookie(conf.get("auth_cookie_name"), newToken, {
			httpOnly: true,
			sameSite: "lax",
			secure: !conf.get("force_insecure_cookies"),
		});
		res.json({
			success: true,
			user: _.pick(user, ["email", "username"]),
			token: newToken,
		});
	}),
);

router.post(
	"/logout",
	asyncHandler(async (req, res) => {
		if (!req.user) {
			res.status(400).json({
				success: false,
				error: {
					message: "Not logged in.",
				},
			});
			return;
		}
		const user = req.user;
		await logoutAsync(req);
		req.ottsession = {
			isLoggedIn: false,
			username: generateGuestNickname(req.get("accept-language")),
		};
		await tokens.setSessionInfo(req.token!, req.ottsession);
		onUserLogOut(user, req.token!);
		res.json({
			success: true,
		});
	}),
);

router.post(
	"/register",
	asyncHandler(async (req, res) => {
		if (!(await consumeRateLimitPoints(res, req.ip, 100))) {
			return;
		}
		try {
			const result = await registerUser(req.body);
			log.info(`User registered: ${result.id}`);
			await loginAsync(req, result);
			// Rotate the token here as well: registration is a privilege change too.
			const newToken: AuthToken = await tokens.mint();
			req.ottsession = { isLoggedIn: true, user_id: result.id };
			await tokens.setSessionInfo(newToken, req.ottsession);
			try {
				onUserLogIn(result, newToken);
			} catch (err) {
				log.error(
					`An unknown error occurred when running onUserLogIn: ${err} ${err.message}`,
				);
			}
			if (req.token) {
				await tokens.revoke(req.token);
			}
			req.token = newToken;
			res.cookie(conf.get("auth_cookie_name"), newToken, {
				httpOnly: true,
				sameSite: "lax",
				secure: !conf.get("force_insecure_cookies"),
			});
			res.status(201).json({
				success: true,
				user: _.pick(result, ["email", "username"]),
				token: newToken,
			});
		} catch (err) {
			if (err instanceof Error) {
				log.error(`Unable to register user ${err} ${err.message}`);
				if (err instanceof UniqueConstraintError) {
					const fields = Object.keys(err.fields);
					res.status(400).json({
						success: false,
						error: {
							name: "AlreadyInUse",
							fields: fields,
							message: `${fields.join(",")} ${
								fields.length > 1 ? "are" : "is"
							} already in use.`,
						},
					});
					return;
				} else if (err.name === "FeatureDisabledException") {
					res.status(403).json({
						success: false,
						error: err,
					});
					return;
				} else if (err.name === "UsernameTakenError") {
					res.status(400).json({
						success: false,
						error: {
							name: "AlreadyInUse",
							fields: ["username"],
							message: "Username is already in use.",
						},
					});
					return;
				} else if (err.name === "EmailAlreadyInUseError") {
					res.status(400).json({
						success: false,
						error: {
							name: "AlreadyInUse",
							fields: ["email"],
							message: "Email is already associated with an account.",
						},
					});
					return;
				} else if (
					err.name === "SequelizeValidationError" ||
					err.name === "BadPasswordError" ||
					err.name === "LengthOutOfRangeException"
				) {
					res.status(400).json({
						success: false,
						error: {
							name: "ValidationError",
							message: err.message,
						},
					});
					return;
				}
			} else {
				log.error(`Unable to register user`);
			}
			res.status(500).json({
				success: false,
				error: {
					name: "Unknown",
					message: "An unknown error occurred. Try again later.",
				},
			});
		}
	}),
);

class BadPasswordError extends OttException {
	constructor() {
		super(
			"Password does not meet minimum requirements. Must be at least 8 characters long, and contain 2 of the following categories of characters: lowercase letters, uppercase letters, numbers, special characters.",
		);
		this.name = "BadPasswordError";
	}
}

class UsernameTakenError extends OttException {
	constructor() {
		super("Username taken.");
		this.name = "UsernameTakenError";
	}
}

class EmailAlreadyInUseError extends OttException {
	constructor() {
		super("Email taken.");
		this.name = "EmailAlreadyInUseError";
	}
}

export function isPasswordValid(password: string): boolean {
	if (conf.get("env") === "development" && password === "1") {
		return true;
	}
	const conditions = [
		Number(!!PASSWORD_HAS_LOWERCASE_REGEX.exec(password)),
		Number(!!PASSWORD_HAS_UPPERCASE_REGEX.exec(password)),
		Number(!!PASSWORD_HAS_NUMBER_REGEX.exec(password)),
		Number(!!PASSWORD_HAS_SYMBOL_REGEX.exec(password)),
	];
	return (
		conditions.reduce((acc, curr) => acc + curr) >= 2 &&
		!!PASSWORD_MIN_LENGTH_REGEX.exec(password)
	);
}

/**
 * Callback used by passport LocalStrategy to authenticate Users.
 */
async function authCallback(emailOrUser: string, password: string, done) {
	let user: User;
	try {
		user = await getUser({ user: emailOrUser });
	} catch (err) {
		if (err.message === "User not found") {
			done(new Error("Email or password is incorrect."));
		} else {
			log.error(`Auth callback failed: ${err}`);
			done(new Error("An unknown error occurred. Please try again later."));
		}
		return;
	}
	if (!user.hash || !user.salt) {
		log.error(`User ${user.username} (${user.id}) has no hash or salt, so no password is set.`);
		done(new Error("An unknown error occurred. Please try again later."));
		return;
	}
	try {
		const result = await verifyUserPassword(user, password);

		if (result) {
			done(null, user);
		} else {
			if (
				ARGON2_HASH_PREFIX_REGEX.test(
					user.hash.toString().replace(TRAILING_NULL_BYTES_REGEX, ""),
				)
			) {
				log.debug(`User ${user.username} (${user.id}): Hash is invalid`);
				done(new Error("Email or password is incorrect."), false);
			} else {
				log.error(
					`User ${user.username} (${user.id}): Unrecognized hash. I don't think this should ever happen.`,
				);
				done(null, false);
			}
		}
	} catch (error) {
		log.error(`User ${user.username} (${user.id}): Error verifying hash: ${error.message}`);
		done(new Error("An unknown error occurred. Please try again later."));
	}
}

async function verifyUserPassword(user: User, password: string): Promise<boolean> {
	if (!user.hash || !user.salt) {
		return false;
	}

	// argon2 format: $argon2id$v=<version>$<params>$<salt_base64>$<hash_base64>
	// Example: $argon2id$v=19$m=65536,t=2,p=1$OTBJYW01Z3B6c255emxSaQ$cBHXbCblzazbQETAc0SWMw
	// argon2.verify expects a completely valid base64-encoded hash string.
	// Since our stored hashes are binary data that may contain trailing null bytes added
	// by "Buffer", we must trim them before verification.
	const salt = user.salt;
	const hash = user.hash.toString().replace(TRAILING_NULL_BYTES_REGEX, "");
	const result = await withPasswordHashSlot(() =>
		passwordHasher.verify(hash, Buffer.concat([salt, Buffer.from(password)])),
	);

	if (result && passwordHasher.needsRehash(hash, getArgon2HashOptions())) {
		log.debug(`User ${user.username} (${user.id}): Hash is valid, needs rehash`);
		user.hash = Buffer.from(
			await withPasswordHashSlot(() =>
				passwordHasher.hash(
					Buffer.concat([salt, Buffer.from(password)]),
					getArgon2HashOptions(),
				),
			),
		);
		await user.save();
	} else if (result) {
		log.debug(`User ${user.username} (${user.id}): Hash is valid`);
	}

	return result;
}

async function authCallbackDiscord(req, accessToken, refreshToken, profile, done) {
	if (req.user) {
		log.info(`${req.user.username} already logged in, linking discord account...`);
		try {
			await connectSocial(req.user, { discordId: profile.id });
			return done(null, req.user);
		} catch (err) {
			return done(err, req.user);
		}
	}
	try {
		const user = await getUser({ discordId: profile.id });
		if (user) {
			return done(null, user);
		}
		// biome-ignore lint/correctness/noUnusedVariables: biome migration
	} catch (e) {
		log.warn("Couldn't find existing user for discord profile, making a new one...");
		try {
			let username = buildUsernameFromDiscordProfile(profile);
			if (await isUsernameTaken(username)) {
				log.warn("username from discord profile is taken, generating a new one...");
				username = generateGuestNickname();
			}
			const user = await registerUserSocial({
				username,
				discordId: profile.id,
			});
			if (user) {
				return done(null, user);
			}
		} catch (error) {
			log.error(`Unable to create new social user: ${error}`);
			return done(error);
		}
	}
}

function buildUsernameFromDiscordProfile(profile): string {
	// See: https://discord.com/developers/docs/change-log#unique-usernames-on-discord
	if (profile.discriminator && profile.discriminator === "0") {
		if (profile.global_name) {
			return profile.global_name;
		}
		return profile.username;
	} else {
		return `${profile.username}#${profile.discriminator}`;
	}
}

/**
 * Converts a User into their user id.
 * Used for persistent session storage.
 */
async function serializeUser(user, done) {
	// Log only the id: the whole object carries the e-mail address and password hash.
	log.silly(`serializeUser: ${user.user_id ?? user.id}`);
	if (user.user_id) {
		done(null, user.user_id);
	} else {
		done(null, user.id);
	}
}

/**
 * Converts a user id into a User.
 * Used for persistent session storage.
 */
async function deserializeUser(id: number, done) {
	try {
		const user = await getUser({ id });
		done(null, user);
	} catch (err) {
		log.error(`Unable to deserialize user id=${id} ${err}`);
		done(err, false);
	}
}

/**
 * Middleware to handle errors in serialize and deserialize callbacks
 */
function passportErrorHandler(err, req: express.Request, res: express.Response, next) {
	if (err) {
		log.error(`Error in middleware ${err}, logging user out.`);
		req.logout(err => {
			if (err) {
				log.error(`Error logging out user ${err}`);
				next(err);
				return;
			}
			next();
		});
	} else {
		next();
	}
}

async function registerUser({ email, username, password }): Promise<User> {
	if (!conf.get("users.enable_registration")) {
		throw new FeatureDisabledException("Disabled by administrator.");
	}
	if (typeof password !== "string" || !isPasswordValid(password)) {
		throw new BadPasswordError();
	}
	if (typeof username !== "string") {
		throw new LengthOutOfRangeException("Username length", { max: USERNAME_LENGTH_MAX });
	}
	if (username.length > USERNAME_LENGTH_MAX) {
		throw new LengthOutOfRangeException("Username length", { max: USERNAME_LENGTH_MAX });
	}
	if (email === "") {
		email = null;
	}

	const salt = crypto.randomBytes(128);
	const hash = Buffer.from(
		await withPasswordHashSlot(() =>
			passwordHasher.hash(
				Buffer.concat([salt, Buffer.from(password)]),
				getArgon2HashOptions(),
			),
		),
	);

	// HACK: the unique constraint on the model is fucking broken
	if (await isUsernameTaken(username)) {
		throw new UsernameTakenError();
	}
	if (email && (await isEmailTaken(email))) {
		throw new EmailAlreadyInUseError();
	}

	try {
		return await UserModel.create({
			email,
			username,
			salt,
			hash,
		});
	} catch (err) {
		if (err instanceof Error) {
			log.error(`Failed to create new user in the database: ${err} ${err.message}`);
		} else {
			log.error(`Failed to create new user in the database`);
		}
		throw err;
	}
}

async function registerUserSocial({ username, discordId }): Promise<User> {
	if (!conf.get("users.enable_registration")) {
		throw new FeatureDisabledException("Disabled by administrator.");
	}
	return await UserModel.create({
		discordId,
		username,
	});
}

async function connectSocial(user: User, options: { discordId: string }) {
	options = _.pick(options, "discordId");
	if (options) {
		user.discordId = options.discordId;
	} else {
		log.warn("Can't connect social logins, none were provided");
		return;
	}
	let socialUser: User | null = null;
	try {
		socialUser = await getUser(options);
		log.warn("Detected duplicate accounts for social login!");
		// biome-ignore lint/correctness/noUnusedVariables: biome migration
	} catch (error) {
		log.info("No account merging required.");
	}
	if (socialUser) {
		if (socialUser.email || socialUser.salt || socialUser.hash) {
			log.error("Unable to merge accounts, local login credentials found in other account.");
			return Promise.reject(
				"Unable to link accounts. Another account is linked to this discord account. Login credentials were found in the other account, so a merge could not be performed.",
			);
		}
		log.warn(
			`Merging local account ${user.username} with social account ${socialUser.username}...`,
		);
		// transfer all owned rooms to local account
		await RoomModel.update({ ownerId: user.id }, { where: { ownerId: socialUser.id } });
		// delete old account
		await socialUser.destroy();
	}
	await user.save();
}

/**
 * Gets a User based on either their email or id.
 *
 * `user` can be either an email or a username.
 */
async function getUser(options: { user?: string; id?: number; discordId?: string }): Promise<User> {
	if (!options.user && !options.id && !options.discordId) {
		log.error("Invalid parameters to find user");
		throw new Error("Invalid parameters to find user");
	}
	let where = {};
	if (options.user) {
		where = Sequelize.or(
			Sequelize.where(Sequelize.col("email"), options.user),
			Sequelize.where(
				Sequelize.fn("lower", Sequelize.col("username")),
				Sequelize.fn("lower", options.user),
			),
		);
	} else if (options.id) {
		where = { id: options.id };
	} else if (options.discordId) {
		where = { discordId: options.discordId };
	} else {
		log.error("Invalid parameters to find user");
		throw new Error("Invalid parameters to find user");
	}
	const user = await UserModel.findOne({ where });
	if (!user) {
		log.error("User not found");
		throw new UserNotFound();
	}
	return user;
}

// Every status heartbeat carries user_id, and the old path hit the database for each
// one — N viewers reporting status is O(N²) queries. A short TTL cache flattens that;
// profile edits clear it via onUserModified so staleness stays bounded to seconds.
const userByIdCache = new Map<number, { user: User; at: number }>();
const USER_CACHE_TTL_MS = 60_000;
/** Long-running processes see many identities over time; keep the cache from growing forever. */
const USER_CACHE_MAX = 2048;

/** Drop expired entries, then the oldest, so the cache stays bounded. */
function pruneUserByIdCache(now: number): void {
	for (const [id, entry] of userByIdCache) {
		if (now - entry.at >= USER_CACHE_TTL_MS) {
			userByIdCache.delete(id);
		}
	}
	while (userByIdCache.size > USER_CACHE_MAX) {
		const oldest = userByIdCache.keys().next().value;
		if (oldest === undefined) {
			break;
		}
		userByIdCache.delete(oldest);
	}
}

export async function getUserCachedById(id: number): Promise<User> {
	const cached = userByIdCache.get(id);
	if (cached && Date.now() - cached.at < USER_CACHE_TTL_MS) {
		return cached.user;
	}
	userByIdCache.delete(id);
	const user = await getUser({ id });
	userByIdCache.set(id, { user, at: Date.now() });
	pruneUserByIdCache(Date.now());
	return user;
}

function onUserLogIn(user: User, token: AuthToken) {
	log.info(`${user.username} (id: ${user.id}) has logged in.`);
	onUserModified(token, user.id);
	bus.emit("login", user, token);
}

function onUserLogOut(user: User, token: AuthToken) {
	log.info(`${user.username} (id: ${user.id}) has logged out.`);
	onUserModified(token, user.id);
	bus.emit("logout", user, token);
}

function onUserModified(token: AuthToken, userId?: number | null) {
	if (typeof userId === "number") {
		userByIdCache.delete(userId);
	} else if (userId === undefined) {
		userByIdCache.clear();
	}
	bus.emit("userModified", token);
}

/** Clear cached profile data and tell connected rooms to refresh this account. */
export function notifyUserModified(token: AuthToken, userId?: number | null): void {
	onUserModified(token, userId);
}

async function isUsernameTaken(username: string): Promise<boolean> {
	const existing = await UserModel.findOne({
		where: Sequelize.where(
			Sequelize.fn("lower", Sequelize.col("username")),
			username.toLowerCase(),
		),
	});
	return existing !== null;
}

async function isEmailTaken(email: string): Promise<boolean> {
	const existing = await UserModel.findOne({ where: { email } });
	return existing !== null;
}

function isEmailRequest(request: OttApiRequestAccountRecoveryStart): request is { email: string } {
	return "email" in request;
}

const accountRecoveryStart: RequestHandler<
	unknown,
	OttResponseBody<{ success: boolean }>,
	OttApiRequestAccountRecoveryStart
> = async (req, res) => {
	const body = OttApiRequestAccountRecoveryStartSchema.parse(req.body);
	if (conf.get("rate_limit.enabled")) {
		if (!(await consumeRateLimitPoints(res, req.ip, 100))) {
			return;
		}
	}

	const query = {
		user: isEmailRequest(body) ? body.email : body.username,
	};

	const user = await getUser(query);

	if (!user.email) {
		throw new NoEmail();
	}

	(await sendPasswordResetEmail(user.email)).unwrap();

	res.json({
		success: true,
	});
};

const accountRecoveryVerify: RequestHandler<
	unknown,
	OttResponseBody<{ success: boolean }>,
	OttApiRequestAccountRecoveryVerify
> = async (req, res) => {
	const body = OttApiRequestAccountRecoveryVerifySchema.parse(req.body);

	if (conf.get("rate_limit.enabled")) {
		if (!(await consumeRateLimitPoints(res, req.ip, 10))) {
			return;
		}
	}

	if (!isPasswordValid(body.newPassword)) {
		throw new BadPasswordError();
	}

	const recoveryKey = `accountrecovery:${body.verifyKey}`;
	const accountEmail =
		typeof redisClient.getDel === "function"
			? await redisClient.getDel(recoveryKey)
			: await (async () => {
					const value = await redisClient.get(recoveryKey);
					if (value) {
						await redisClient.del(recoveryKey);
					}
					return value;
				})();
	if (!accountEmail) {
		throw new InvalidVerifyKey();
	}

	const user = await UserModel.findOne({ where: { email: accountEmail } });
	if (!user) {
		throw new UserNotFound();
	}

	await changeUserPassword(user, body.newPassword, {
		// we already validated the password above
		validatePassword: false,
	});

	let rotatedToken: AuthToken | undefined;
	if (req.token) {
		// Rotate the token on privilege change, exactly like /login: a password reset must not
		// elevate a token that was planted in the browser before it (session fixation).
		rotatedToken = await tokens.mint();
		await tokens.setSessionInfo(rotatedToken, { isLoggedIn: true, user_id: user.id });
		await tokens.revoke(req.token);
		req.token = rotatedToken;
		res.cookie(conf.get("auth_cookie_name"), rotatedToken, {
			httpOnly: true,
			sameSite: "lax",
			secure: !conf.get("force_insecure_cookies"),
		});
	}

	if (typeof req.login === "function") {
		await loginAsync(req, user);
	}

	if (rotatedToken) {
		try {
			onUserLogIn(user, rotatedToken);
		} catch (err) {
			log.error(
				`An unknown error occurred when running onUserLogIn: ${err} ${(err as Error)?.message}`,
			);
		}
	}

	if (conf.get("rate_limit.enabled")) {
		if (limiterConsecutiveFailsByUsernameAndIP) {
			const keys = new Set<string>();
			if (user.username) {
				keys.add(`${user.username.toLowerCase()}_${req.ip}`);
			}
			if (user.email) {
				keys.add(`${user.email.toLowerCase()}_${req.ip}`);
			}
			await Promise.all(
				[...keys].map(key =>
					limiterConsecutiveFailsByUsernameAndIP.delete(key).catch(e => {
						log.warn(`Failed to clear login failures after recovery: ${String(e)}`);
					}),
				),
			);
		}
		// give the points back we took when they started the recovery process
		await rateLimiter.reward(req.ip, 100);
	}

	res.json({
		success: true,
		// The old token no longer works, so the client has to adopt this one.
		...(rotatedToken ? { token: rotatedToken } : {}),
	});
};

router.post("/recover/start", async (req, res, next) => {
	try {
		await accountRecoveryStart(req, res, next);
	} catch (err) {
		errorHandler(err, req, res, next);
	}
});

router.post("/recover/verify", async (req, res, next) => {
	try {
		await accountRecoveryVerify(req, res, next);
	} catch (err) {
		errorHandler(err, req, res, next);
	}
});

async function sendPasswordResetEmail(email: string): Promise<Result<void, MailerError>> {
	if (!conf.get("mail.enabled")) {
		return err(new FeatureDisabledException("This instance does not have email enabled."));
	}

	const verificationKey = crypto.randomBytes(32).toString("hex");

	await redisClient.setEx(`accountrecovery:${verificationKey}`, 60 * 10, email);

	const proto = conf.get("hostname").includes("localhost") ? "http" : "https";
	const resetLink = `${proto}://${conf.get("hostname")}${conf.get(
		"base_url",
	)}/passwordreset?verifyKey=${verificationKey}`;

	const mail: Email = {
		to: email,
		subject: "OpenTogetherTube - Password Reset",
		body: `Click this link to reset your password for OpenTogetherTube: <a href="${resetLink}">${resetLink}</a>`,
	};

	if (conf.get("mail.mailjet_sandbox")) {
		log.info(`Sandbox mode enabled, verifyKey is ${verificationKey}`);
	}

	return await mailer.send(mail);
}

/**
 * Changes a user's password.
 */
async function changeUserPassword(
	user: User,
	newPassword: string,
	opts: { validatePassword?: boolean } = {},
) {
	const options = _.defaults(opts, { validatePassword: true });
	if (options?.validatePassword && !isPasswordValid(newPassword)) {
		throw new BadPasswordError();
	}
	const newSalt = crypto.randomBytes(128);
	const hash = Buffer.from(
		await withPasswordHashSlot(() =>
			passwordHasher.hash(
				Buffer.concat([newSalt, Buffer.from(newPassword)]),
				getArgon2HashOptions(),
			),
		),
	);
	user.hash = hash;
	user.salt = newSalt;
	await user.save();
}

const errorHandler: ErrorRequestHandler = (err: Error, req, res) => {
	counterHttpErrors.labels({ error: err.name }).inc();
	if (err instanceof OttException) {
		log.debug(`OttException: path=${req.path} name=${err.name}`);
		res.status(400).json({
			success: false,
			error: err,
		});
	} else if (err instanceof ZodError) {
		err = fromZodError(err);
		res.status(400).json({
			success: false,
			error: {
				name: err.name,
			},
		});
	} else {
		log.error(`Unhandled exception: path=${req.path} ${err.name} ${err.message} ${err.stack}`);
		res.status(500).json({
			success: false,
			error: {
				name: "Unknown",
				message: "An unknown error occurred. Try again later.",
			},
		});
	}
};

/**
 * Clears all user manager rate limiters. Intended only to be used during development and automated testing.
 */
async function clearAllRateLimiting() {
	await delPattern(
		redisClient,
		"login_fail_ip_per_day:*",
		"login_fail_consecutive_username_and_ip:*",
	);
}

if (conf.get("env") === "test") {
	router.get(
		"/test/forceLogin",
		asyncHandler(async (req, res) => {
			const user = await getUser({
				user: req.query.user?.toString() ?? "forced@localhost",
			});
			await loginAsync(req, user);
			req.ottsession = { isLoggedIn: true, user_id: user.id };
			await tokens.setSessionInfo(req.token!, req.ottsession);
			res.json({
				success: true,
			});
		}),
	);
}

export default {
	router,
	mailer,
	setup,
	on,
	off,
	isPasswordValid,
	authCallback,
	authCallbackDiscord,
	serializeUser,
	deserializeUser,
	passportErrorHandler,
	registerUser,
	registerUserSocial,
	connectSocial,
	changeUserPassword,
	verifyUserPassword,
	getUser,
	getUserCachedById,
	isUsernameTaken,
	isEmailTaken,
	notifyUserModified,
	clearAllRateLimiting,
};
