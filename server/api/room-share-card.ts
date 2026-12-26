import express from "express";
import { consumeRateLimitPoints } from "../rate-limit.js";
import { getRoomShareCardPng, getRoomShareCardSvg, resolveShareCardLocale } from "../share-card.js";

const router = express.Router();

const SHARE_IMAGE_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

function requestLocale(req: express.Request) {
	const lang = typeof req.query.lang === "string" ? req.query.lang : undefined;
	const accept =
		typeof req.headers["accept-language"] === "string"
			? req.headers["accept-language"]
			: undefined;
	return resolveShareCardLocale(accept, lang);
}

// Public share card endpoints must stay reachable without an auth token so link
// preview crawlers can fetch them. Keep this router mounted before authTokenMiddleware.
router.get("/:name/og-image.png", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, `share-card:${req.ip}`, 5))) {
			return;
		}
		const png = await getRoomShareCardPng(req.params.name, requestLocale(req));
		res.set("Cache-Control", SHARE_IMAGE_CACHE_CONTROL);
		res.set("Vary", "Accept-Language");
		res.set("Content-Type", "image/png");
		res.send(png);
	} catch (e) {
		next(e);
	}
});

router.get("/:name/og-image.svg", async (req, res, next) => {
	try {
		if (!(await consumeRateLimitPoints(res, `share-card:${req.ip}`, 5))) {
			return;
		}
		const svg = await getRoomShareCardSvg(req.params.name, requestLocale(req));
		res.set("Cache-Control", SHARE_IMAGE_CACHE_CONTROL);
		res.set("Vary", "Accept-Language");
		res.set("Content-Type", "image/svg+xml; charset=utf-8");
		res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
		res.send(svg);
	} catch (e) {
		next(e);
	}
});

export default router;
