import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";
import express from "express";
import request from "supertest";
import { clientStaticFiles, setNoStoreHeaders } from "../../client-assets.js";

describe("client asset cache policy", () => {
	let directory: string;
	let app: express.Express;
	beforeAll(async () => {
		directory = await mkdtemp(join(tmpdir(), "ott-client-cache-"));
		await mkdir(join(directory, "assets"));
		await Promise.all(
			[
				"index.html",
				"source-code.tar.gz",
				"favicon.ico",
				"assets/runtime.js",
				"outside-Ab12_cD3.js",
				"assets/player-Ab12_cD3.js",
				"assets/styles-ABc123_4.css",
			].map(file => writeFile(join(directory, file), "original test content")),
		);
		for (const file of ["assets/player-Ab12_cD3.js", "assets/styles-ABc123_4.css"]) {
			const content = Buffer.from("original test content");
			await writeFile(join(directory, file + ".br"), brotliCompressSync(content));
			await writeFile(join(directory, file + ".gz"), gzipSync(content));
		}
		await writeFile(join(directory, "assets/video-Ab12_cD3.mp4"), "0123456789");
		app = express();
		app.use("/watch", clientStaticFiles(directory));
		app.get("/watch/*", (_req, res) => {
			setNoStoreHeaders(res);
			res.type("html").send("<html>SPA entry</html>");
		});
	});
	afterAll(async () => {
		await rm(directory, { recursive: true, force: true });
	});

	it.each(["assets/player-Ab12_cD3.js", "assets/styles-ABc123_4.css"])(
		"allows immutable caching for hashed asset %s even under a base URL",
		async file => {
			const response = await request(app).get(`/watch/${file}`).expect(200);
			expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
			expect(response.headers.pragma).toBeUndefined();
		},
	);

	it.each([
		"index.html",
		"source-code.tar.gz",
		"favicon.ico",
		"assets/runtime.js",
		"outside-Ab12_cD3.js",
		"room/test-room",
		"",
	])("prevents stale caching for entry, unversioned file, or SPA route %s", async file => {
		const response = await request(app).get(`/watch/${file}`).expect(200);
		expect(response.headers["cache-control"]).toBe("no-store, max-age=0");
		expect(response.headers.pragma).toBe("no-cache");
		expect(response.headers.expires).toBe("0");
	});

	it.each([
		["br, gzip", "br"],
		["gzip", "gzip"],
		["br;q=0.3, gzip;q=0.8", "gzip"],
		["br;q=0, gzip;q=0", undefined],
		["identity", undefined],
	])("negotiates %s without changing script bytes", async (accepted, encoding) => {
		const response = await request(app)
			.get("/watch/assets/player-Ab12_cD3.js?v=1")
			.set("Accept-Encoding", accepted as string)
			.expect(200);
		expect(response.headers["content-encoding"]).toBe(encoding);
		expect(response.headers.vary).toContain("Accept-Encoding");
		expect(response.headers["content-type"]).toContain("javascript");
		expect(response.text).toBe("original test content");
	});

	it("serves HEAD with the correct CSS type and validates the selected representation", async () => {
		const url = "/watch/assets/styles-ABc123_4.css";
		const br = await request(app).head(url).set("Accept-Encoding", "br").expect(200);
		expect(br.headers["content-encoding"]).toBe("br");
		expect(br.headers["content-type"]).toContain("text/css");
		await request(app)
			.get(url)
			.set("Accept-Encoding", "br")
			.set("If-None-Match", br.headers.etag)
			.expect(304);
		await request(app)
			.get(url)
			.set("Accept-Encoding", "identity")
			.set("If-None-Match", br.headers.etag)
			.expect(200);
		await request(app).get(url).set("Accept-Encoding", "*;q=0").expect(406);
	});

	it.each(["player-Ab12_cD3.js", "video-Ab12_cD3.mp4"])(
		"preserves byte ranges for %s",
		async file => {
			const result = await request(app)
				.get("/watch/assets/" + file)
				.set("Accept-Encoding", "br")
				.set("Range", "bytes=1-3")
				.expect(206);
			expect(result.headers["content-encoding"]).toBeUndefined();
			expect(result.headers["content-range"]).toContain("bytes 1-3/");
			expect(result.headers["content-length"]).toBe("3");
		},
	);

	it("returns changed entry HTML to a client that presents the previous validator", async () => {
		const previous = await request(app).get("/watch/index.html").expect(200);
		await writeFile(
			join(directory, "index.html"),
			"<html>new deployment and fresh assets</html>",
		);
		const current = await request(app)
			.get("/watch/index.html")
			.set("If-None-Match", previous.headers.etag)
			.expect(200);
		expect(current.text).toContain("new deployment and fresh assets");
		expect(current.headers["cache-control"]).toBe("no-store, max-age=0");
	});
});
