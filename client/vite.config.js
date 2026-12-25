import childProcess from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig, searchForWorkspaceRoot } from "vite";

const require = createRequire(import.meta.url);

function gitCommit() {
	if (process.env.GIT_COMMIT) {
		return process.env.GIT_COMMIT.trim();
	}
	try {
		return childProcess.execSync("git rev-parse --short HEAD").toString().trim();
		// biome-ignore lint/correctness/noUnusedVariables: biome migration
	} catch (e) {
		// eslint-disable-next-line no-console
		console.warn("Failed to get git commit hash");
		return "unknown";
	}
}
/**
 * Drops `console.log`/`console.info` calls from the production bundle using Rollup/Rolldown's
 * AST parser so strings, template literals, regexes and nested call arguments are never
 * corrupted by regex matching. Keeps console.debug/warn/error intact.
 */
const CONSOLE_LOG_OR_INFO_RE = /\bconsole\.(log|info)\s*\(/;

function dropConsoleLogs() {
	return {
		name: "ott-drop-console-logs",
		apply: "build",
		enforce: "post",
		transform(code, id) {
			// Run per-module so vendor code bundled into mixed app chunks (dash.js, hls.js,
			// jassub, Vuetify) is never rewritten.
			const cleanId = id.split("?")[0];
			if (!cleanId.includes("/src/") || cleanId.includes("/node_modules/")) {
				return null;
			}
			if (!CONSOLE_LOG_OR_INFO_RE.test(code)) {
				return null;
			}
			let ast;
			try {
				ast = this.parse(code);
			} catch {
				return null;
			}
			/** @type {Array<{ start: number; end: number }>} */
			const ranges = [];
			const walk = node => {
				if (!node || typeof node !== "object") {
					return;
				}
				if (
					node.type === "CallExpression" &&
					node.callee?.type === "MemberExpression" &&
					!node.callee.computed &&
					node.callee.object?.type === "Identifier" &&
					node.callee.object.name === "console" &&
					node.callee.property?.type === "Identifier" &&
					(node.callee.property.name === "log" || node.callee.property.name === "info") &&
					typeof node.start === "number" &&
					typeof node.end === "number"
				) {
					ranges.push({ start: node.start, end: node.end });
					// Do not recurse inside the dropped call expression; the entire call becomes `void 0`.
					return;
				}
				for (const key of Object.keys(node)) {
					if (key === "start" || key === "end" || key === "type") {
						continue;
					}
					const child = node[key];
					if (Array.isArray(child)) {
						for (const item of child) {
							walk(item);
						}
					} else if (child && typeof child === "object" && "type" in child) {
						walk(child);
					}
				}
			};
			walk(ast);
			if (ranges.length === 0) {
				return null;
			}
			ranges.sort((a, b) => b.start - a.start);
			let stripped = code;
			for (const range of ranges) {
				stripped = `${stripped.slice(0, range.start)}(void 0)${stripped.slice(range.end)}`;
			}
			return { code: stripped, map: null };
		},
	};
}

// https://vitejs.dev/config/
export default defineConfig({
	define: {
		__COMMIT_HASH__: JSON.stringify(gitCommit()),
	},
	base: process.env.OTT_BASE_URL || "/",
	plugins: [vue(), tailwindcss(), dropConsoleLogs()],
	css: {
		preprocessorOptions: {
			scss: {
				api: "modern-compiler",
			},
		},
	},
	resolve: {
		alias: [
			{
				find: "@",
				replacement: path.resolve(searchForWorkspaceRoot(process.cwd()), "client/src"),
			},
			...(!process.env.VITEST
				? [
						{
							find: /^vue$/,
							replacement: require.resolve("vue/dist/vue.runtime.esm-bundler.js"),
						},
					]
				: []),
		],
	},
	server: {
		port: 8080,
		proxy: {
			"^/api": {
				target: process.env.DEV_API_TARGET || "http://localhost:3000",
				ws: true,
			},
		},
	},
	envDir: path.resolve(searchForWorkspaceRoot(process.cwd()), "env"),
	envPrefix: ["VITE_", "VUE_APP_", "OTT_"],
	build: {
		manifest: true,
	},
	test: {
		environment: "jsdom",
		setupFiles: ["tests/setup.ts"],
	},
});
