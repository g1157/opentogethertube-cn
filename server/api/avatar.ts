import express from "express";
import storage from "../storage.js";

const router = express.Router();
const USER_ID_RE = /^[1-9][0-9]*$/;

router.get("/:userId", async (req, res, next) => {
	try {
		if (!USER_ID_RE.test(req.params.userId)) {
			res.status(404).json({
				success: false,
				error: { name: "NotFound", message: "Avatar not found" },
			});
			return;
		}
		const userId = Number(req.params.userId);
		const avatar = Number.isSafeInteger(userId) ? await storage.getAvatar(userId) : null;
		if (!avatar) {
			res.status(404).json({
				success: false,
				error: { name: "NotFound", message: "Avatar not found" },
			});
			return;
		}
		const etag = `"${avatar.version}"`;
		const version = typeof req.query.v === "string" ? req.query.v : "";
		res.setHeader(
			"Cache-Control",
			version === avatar.version
				? "public, max-age=31536000, immutable"
				: "public, max-age=60",
		);
		res.setHeader("ETag", etag);
		res.setHeader("X-Content-Type-Options", "nosniff");
		if (req.headers["if-none-match"] === etag) {
			res.status(304).end();
			return;
		}
		res.setHeader("Content-Type", avatar.contentType);
		res.send(avatar.data);
	} catch (error) {
		next(error);
	}
});

export default router;
