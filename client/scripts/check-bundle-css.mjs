import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const dist = new URL("../dist/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", dist), "utf8"));
const files = new Set();
const errors = [];

function includeChunk(key) {
	const chunk = manifest[key];
	assert(chunk, `Missing client build manifest entry: ${key}`);
	if (files.has(chunk.file)) {
		return;
	}
	files.add(chunk.file);
	for (const sheet of chunk.css ?? []) {
		files.add(sheet);
	}
	for (const dependency of chunk.imports ?? []) {
		includeChunk(dependency);
	}
}

function checkBudget(label, extension, maxBytes, maxGzip) {
	let count = 0;
	let bytes = 0;
	let gzip = 0;
	for (const file of files) {
		if (!file.endsWith(extension)) {
			continue;
		}
		const content = readFileSync(new URL(file, dist));
		count++;
		bytes += content.length;
		gzip += gzipSync(content).length;
	}
	assert(count > 0, `No ${extension} assets found for ${label}`);
	process.stdout.write(`${label} (${count} ${extension}) ${bytes} bytes, ${gzip} bytes gzip\n`);
	if (bytes > maxBytes || gzip > maxGzip) {
		errors.push(`${label} ${extension} exceeds budget of ${maxBytes} bytes / ${maxGzip} gzip`);
	}
}

includeChunk("index.html");
includeChunk("src/locales/zh-CN.ts");
includeChunk("src/views/Home.vue");
checkBudget("zh-CN home", ".js", 810_000, 285_000);
checkBudget("zh-CN home", ".css", 160_000, 25_000);
includeChunk("src/views/Room.vue");
checkBudget("zh-CN home + room", ".js", 1_250_000, 420_000);
// 265 KB raw / 49 KB gzip leaves room for the member profile cards, queue/subtitle controls, Cinema Glass presence/dimmer UI, chat mute and voice cap states, ownership transfer dialog, and shared dialog header polish.
checkBudget("zh-CN home + room", ".css", 265_000, 49_000);

for (const [player, maxScript] of Object.entries({
	Room: 410000,
	Direct: 435000,
	Hls: 620000,
	Dash: 680000,
})) {
	files.clear();
	includeChunk("index.html");
	includeChunk("src/locales/zh-CN.ts");
	includeChunk("src/views/Room.vue");
	if (player !== "Room") {
		includeChunk("src/components/players/" + player + "Player.vue");
	}
	checkBudget("cold zh-CN " + player, ".js", maxScript * 4, maxScript);
	checkBudget("cold zh-CN " + player, ".css", 260000, 48000);
}

const assets = new URL("assets/", dist);
const css = readdirSync(assets)
	.filter(file => file.endsWith(".css"))
	.map(file => readFileSync(new URL(file, assets), "utf8"))
	.join("\n");
const unusedSelectors = [
	".v-data-table",
	".v-color-picker",
	".v-date-picker",
	".v-carousel",
	".v-timeline",
	".v-stepper",
	".bg-red",
	".text-red",
	".d-flex",
	":export",
];
for (const selector of unusedSelectors) {
	if (css.includes(selector)) {
		errors.push(`Client CSS contains unused selector ${selector}`);
	}
}
for (const selector of [".v-btn", ".v-overlay", ".v-app-bar", ".v-alert"]) {
	if (!css.includes(selector)) {
		errors.push(`Client CSS is missing required selector ${selector}`);
	}
}
if (errors.length) {
	process.stderr.write(`${errors.join("\n")}\n`);
	process.exitCode = 1;
}
