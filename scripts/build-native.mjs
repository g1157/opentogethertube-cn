#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const debug = process.argv.includes("--debug");
const profile = debug ? "debug" : "release";
const cargoArgs = ["build", "-p", "ott-native"];
if (!debug) {
	cargoArgs.push("--release");
}

execFileSync("cargo", cargoArgs, { cwd: root, stdio: "inherit" });

const cargoTargetRoot = process.env.CARGO_TARGET_DIR
	? path.resolve(root, process.env.CARGO_TARGET_DIR)
	: path.join(root, "target");
const targetDir = path.join(cargoTargetRoot, profile);
const libName =
	process.platform === "darwin"
		? "libott_native.dylib"
		: process.platform === "win32"
			? "ott_native.dll"
			: "libott_native.so";
const src = path.join(targetDir, libName);
if (!fs.existsSync(src)) {
	throw new Error(`Expected built native library at ${src}`);
}

const outDir = path.join(root, "server", "native");
fs.mkdirSync(outDir, { recursive: true });
const dest = path.join(outDir, "ott-native.node");
fs.copyFileSync(src, dest);
console.log(
	`Installed native addon: ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MiB)`,
);
