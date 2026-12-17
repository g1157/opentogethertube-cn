import { existsSync, readdirSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { relative, resolve, sep } from "node:path";
import express, { type RequestHandler } from "express";

// Vite's default output names contain an eight-character content hash.
const HASHED_ASSET_PATH = /^assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9.]+$/;

const COMPRESSIBLE = /\.(js|css)$/;
const ENCODED_ASSET = /\.(js|css)\.(br|gz)$/;

export function setNoStoreHeaders(response: Pick<ServerResponse, "setHeader">): void {
	response.setHeader("Cache-Control", "no-store, max-age=0");
	response.setHeader("Pragma", "no-cache");
	response.setHeader("Expires", "0");
}

export function clientStaticFiles(directory: string): RequestHandler {
	const root = resolve(directory);
	// Vite replaces dist on each build. Index available variants once per application start.
	const assets = resolve(root, "assets");
	const files = new Set(existsSync(assets) ? readdirSync(assets) : []);
	const variants = new Map<string, string[]>();
	for (const file of files) {
		if (!HASHED_ASSET_PATH.test("assets/" + file) || !COMPRESSIBLE.test(file)) {
			continue;
		}
		const encodings: string[] = [];
		if (files.has(file + ".br")) {
			encodings.push("br");
		}
		if (files.has(file + ".gz")) {
			encodings.push("gzip");
		}
		if (encodings.length) {
			variants.set("/assets/" + file, [...encodings, "identity"]);
		}
	}

	const serve = express.static(root, {
		redirect: false,
		index: false,
		cacheControl: false,
		setHeaders(response, filePath) {
			const assetPath = relative(root, filePath).split(sep).join("/");
			const compressed = ENCODED_ASSET.exec(assetPath);
			if (compressed && variants.has("/" + assetPath.slice(0, -3))) {
				response.setHeader("Content-Encoding", compressed[2] === "br" ? "br" : "gzip");
				response.setHeader(
					"Content-Type",
					compressed[1] === "js"
						? "application/javascript; charset=UTF-8"
						: "text/css; charset=UTF-8",
				);
			}
			if (HASHED_ASSET_PATH.test(assetPath)) {
				response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
			} else {
				setNoStoreHeaders(response);
			}
		},
	});
	return (req, res, next) => {
		const path = req.path;
		const available = variants.get(path);
		if (!available || (req.method !== "GET" && req.method !== "HEAD")) {
			return serve(req, res, next);
		}
		res.vary("Accept-Encoding");
		const encoding = req.acceptsEncodings(req.headers.range ? ["identity"] : available);
		if (!encoding) {
			res.status(406).end();
			return;
		}
		if (encoding === "identity") {
			return serve(req, res, next);
		}
		const url = req.url;
		req.url = path + (encoding === "br" ? ".br" : ".gz") + url.slice(path.length);
		serve(req, res, (err?: unknown) => {
			req.url = url;
			if (err) {
				return next(err);
			}
			if (!req.acceptsEncodings("identity")) {
				return res.status(406).end();
			}
			serve(req, res, next);
		});
	};
}
