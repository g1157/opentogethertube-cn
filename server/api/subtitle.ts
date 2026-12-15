import express from "express";
import { getLogger } from "../logger.js";
import storage from "../storage.js";

const log = getLogger("api/subtitle");
const router = express.Router();
const UPLOAD_FILE_RE = /^([a-f0-9]{32})\.(vtt|ass)$/;

router.get("/:file", async (req, res, next) => {
	try {
		const match = UPLOAD_FILE_RE.exec(req.params.file);
		if (!match) {
			res.status(404).json({
				success: false,
				error: { name: "NotFound", message: "Subtitle not found" },
			});
			return;
		}
		const [, id, extension] = match;
		const upload = await storage.getSubtitleUpload(id);
		if (!upload || upload.format !== extension) {
			res.status(404).json({
				success: false,
				error: { name: "NotFound", message: "Subtitle not found" },
			});
			return;
		}
		res.setHeader(
			"Content-Type",
			upload.format === "vtt" ? "text/vtt; charset=utf-8" : "text/x-ssa; charset=utf-8",
		);
		// The id is random and immutable, so clients may cache the file aggressively.
		res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
		res.setHeader("X-Content-Type-Options", "nosniff");
		res.send(upload.content);
	} catch (error) {
		log.error(`Failed to serve uploaded subtitle: ${String(error)}`);
		next(error);
	}
});

export default router;
