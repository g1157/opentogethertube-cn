import { getLogger } from "../logger.js";
import express from "express";
import tokens, { type SessionInfo } from "./tokens.js";
import { generateGuestNickname } from "../nicknames.js";
import passport from "passport";
import type { AuthToken, MySession } from "ott-common/models/types.js";
import nocache from "nocache";
import usermanager from "../usermanager.js";
import { requireApiKey } from "../admin.js";
import { conf } from "../ott-config.js";
import { consumeRateLimitPoints } from "../rate-limit.js";
import { asyncHandler } from "../util/async-handler.js";

export type { SessionInfo } from "./tokens.js";

const router = express.Router();
router.use(nocache());
const log = getLogger("api/auth");

function createSession(acceptLanguage?: string | null): SessionInfo {
	return {
		isLoggedIn: false,
		username: generateGuestNickname(acceptLanguage),
	};
}

export async function authTokenMiddleware(
	req: express.Request,
	res: express.Response,
	next: express.NextFunction,
): Promise<void> {
	const apikey = req.get("apikey");
	if (apikey) {
		log.silly("API key was provided for auth");
		try {
			requireApiKey(apikey);
		} catch (err) {
			if (err instanceof Error) {
				res.status(400).json({
					success: false,
					error: {
						name: err.name,
						message: err.message,
					},
				});
			} else {
				res.status(400).json({
					success: false,
				});
			}
			return;
		}
		next();
		return;
	}
	log.silly("validating auth token");
	if (req.headers.authorization?.startsWith("Bearer")) {
		const token: AuthToken = req.headers.authorization.split(" ")[1];
		req.token = token;
	} else if (req.cookies?.[conf.get("auth_cookie_name")]) {
		req.token = req.cookies[conf.get("auth_cookie_name")];
	}

	if (!req.token) {
		res.status(400).json({
			success: false,
			error: {
				name: "MissingToken",
				message: "Missing auth token. Get a token from /api/auth/grant first.",
			},
		});
		return;
	}

	try {
		req.ottsession = await tokens.getSessionInfo(req.token);
	} catch (err) {
		log.warn(`Error getting session info in auth middleware: ${err}`);
	}
	if (!req.ottsession) {
		res.status(401).json({
			success: false,
			error: {
				name: "MissingToken",
				message: "Missing valid auth token. Get a token from /api/auth/grant first.",
			},
		});
		return;
	}
	if (req.ottsession?.isLoggedIn) {
		try {
			req.user = await usermanager.getUser({ id: req.ottsession.user_id });
		} catch (err) {
			log.warn(`Error getting user in auth middleware, logging out: ${err}`);
			const guestSession = createSession(req.get("accept-language"));
			req.ottsession = guestSession;
			await tokens.setSessionInfo(req.token, guestSession);
		}
	}
	next();
}

router.get(
	"/grant",
	asyncHandler(async (req, res) => {
		// Minting a 512-byte token plus a multi-day Redis session is not free, and this
		// is the only token endpoint that accepted unlimited anonymous traffic.
		if (!(await consumeRateLimitPoints(res, req.ip, 20))) {
			return;
		}
		if (req.headers.authorization) {
			log.debug("authorization header found");
			if (req.headers.authorization.startsWith("Bearer")) {
				const token: AuthToken = req.headers.authorization.split(" ")[1];
				if (await tokens.validate(token)) {
					log.debug("token is already valid");
					res.cookie(conf.get("auth_cookie_name"), token, {
						httpOnly: true,
						sameSite: "lax",
						secure: !conf.get("force_insecure_cookies"),
					}).json({
						token,
					});
					return;
				} else {
					log.debug("token invalid");
				}
			} else {
				log.debug(`authorization header incorrect format: ${req.headers.authorization}`);
			}
		}
		log.debug("minting new auth token...");
		const token: AuthToken = await tokens.mint();
		await tokens.setSessionInfo(token, createSession(req.get("accept-language")));
		res.cookie(conf.get("auth_cookie_name"), token, {
			httpOnly: true,
			sameSite: "lax",
			secure: !conf.get("force_insecure_cookies"),
		}).json({
			token,
		});
	}),
);

router.get(
	"/discord",
	asyncHandler(async (req, res, next) => {
		// A repeated query parameter (?redirect=a&redirect=b) arrives as an array; only a
		// plain string can be a redirect target.
		const requestedRedirect: unknown = req.query.redirect;
		(req.session as MySession).postLoginRedirect =
			typeof requestedRedirect === "string" ? requestedRedirect : "/";
		next();
	}),
	passport.authenticate("discord", { keepSessionInfo: true }),
);
router.get(
	"/discord/callback",
	passport.authenticate("discord", {
		failureRedirect: "/",
		keepSessionInfo: true,
	}),
	asyncHandler(async (_req, res) => {
		const req = _req as express.Request;
		if (!req.user) {
			res.status(400).json({
				success: false,
				error: {
					message: "no user found on request",
				},
			});
			return;
		}
		const oldToken = req.cookies?.[conf.get("auth_cookie_name")];
		if (!oldToken) {
			res.status(400).json({
				success: false,
				error: {
					message: "no token found on request",
				},
			});
			return;
		}

		// Rotate the token on privilege change so a planted pre-auth token cannot
		// be used to take over the account after login (session fixation).
		const newToken: AuthToken = await tokens.mint();
		await tokens.setSessionInfo(newToken, {
			isLoggedIn: true,
			user_id: req.user.id,
		});
		await tokens.revoke(oldToken);
		req.token = newToken;
		res.cookie(conf.get("auth_cookie_name"), newToken, {
			httpOnly: true,
			sameSite: "lax",
			secure: !conf.get("force_insecure_cookies"),
		});
		log.info(`${req.user.username} logged in via social login.`);
		// Only follow same-site relative redirects; anything else is a fishing hop. Checking
		// for a leading backslash matters too: browsers normalize "\" to "/", so "/\evil.com"
		// would leave the site, and a repeated query parameter arrives as an array.
		const requestedRedirect = (req.session as MySession).postLoginRedirect;
		let redirect = typeof requestedRedirect === "string" ? requestedRedirect : "/";
		if (!redirect.startsWith("/") || redirect.startsWith("//") || redirect.includes("\\")) {
			redirect = "/";
		}
		log.debug(`redirecting to ${redirect}`);
		res.redirect(redirect); // Successful auth
		delete (req.session as MySession).postLoginRedirect;
	}),
);

export default {
	router,
	authTokenMiddleware,
};
