import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const assets = new URL("../dist/assets/", import.meta.url);
let count = 0;
for (const name of readdirSync(assets)) {
	if (!/-[A-Za-z0-9_-]{8}\.(js|css)$/.test(name)) {
		continue;
	}
	const raw = readFileSync(new URL(name, assets));
	if (raw.length < 1024) {
		continue;
	}
	const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
	const gzip = gzipSync(raw);
	if (br.length < raw.length) {
		writeFileSync(new URL(name + ".br", assets), br);
	}
	if (gzip.length < raw.length) {
		writeFileSync(new URL(name + ".gz", assets), gzip);
	}
	count++;
}
console.log("Checked %d JS/CSS assets for precompression", count);
