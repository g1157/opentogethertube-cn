import { getLogger } from "../logger.js";
import express from "express";
import { register } from "prom-client";
import InfoExtractor from "../infoextractor.js";
import { setNoStoreHeaders } from "../client-assets.js";
import { getVoiceUsageSnapshot } from "../voice-budget.js";
import { safeCompareApiKey } from "../admin.js";
import { conf } from "../ott-config.js";
import { asyncHandler } from "../util/async-handler.js";

const router = express.Router();
// biome-ignore lint/correctness/noUnusedVariables: biome migration
const log = getLogger("api/status");

router.get("/", (req, res) => {
	res.json({
		status: "ok",
		searchEnabled: InfoExtractor.isSearchAvailable(),
		discordEnabled: Boolean(conf.get("discord.client_id") && conf.get("discord.client_secret")),
	});
});

router.get("/version", (_req, res) => {
	setNoStoreHeaders(res);
	res.json({ revision: process.env.OTT_CLIENT_REVISION ?? null });
});

function isLocalOrAdmin(req: express.Request): boolean {
	// req.ip respects the trust proxy setting. Behind a local reverse proxy every
	// request's socket address is 127.0.0.1, but req.ip is the real client address,
	// so socket-based "local" checks would expose metrics to everyone.
	const local = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
	return local || safeCompareApiKey(req.get("apikey"));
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
