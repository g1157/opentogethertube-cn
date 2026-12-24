import type { RequestHandler } from "express";
import { getLogger } from "./logger.js";

const log = getLogger("app");

/**
 * Warn once when a deployment appears to sit behind a reverse proxy without setting
 * TRUST_PROXY. Never include request headers or addresses in the warning.
 */
export function createTrustProxyWarningMiddleware(
	trustProxy: number,
	onWarn: () => void = () =>
		log.warn(
			"Received X-Forwarded-For/X-Real-IP while TRUST_PROXY is 0. Rate limits and client IP checks will see the proxy address. Set TRUST_PROXY to the number of trusted proxy layers (see docs/deployment.zh-CN.md).",
		),
): RequestHandler {
	let warned = false;
	return (req, _res, next) => {
		if (
			!warned &&
			trustProxy === 0 &&
			(req.headers["x-forwarded-for"] !== undefined || req.headers["x-real-ip"] !== undefined)
		) {
			warned = true;
			onWarn();
		}
		next();
	};
}
