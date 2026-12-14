import childProcess from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vue from "@vitejs/plugin-vue";
import { defineConfig, searchForWorkspaceRoot } from "vite";
import vuetify from "vite-plugin-vuetify";

const require = createRequire(import.meta.url);

/**
 * vite-plugin-vuetify rewrites components in SFC templates into imports such as
 * `vuetify/components/VBtn`, which Vite's initial dependency scan cannot see. Left to
 * discovery, the first render of each new component triggers a re-optimization and a full
 * page reload — several of them per cold start, which reads as an extremely slow page load.
 * Listing the subpaths up front moves that work to server start and keeps the session
 * reload-free.
 */
function vuetifyComponentEntries() {
	try {
		const componentsDir = path.dirname(require.resolve("vuetify/components"));
		return (
			fs
				.readdirSync(componentsDir, { withFileTypes: true })
				.filter(entry => entry.isDirectory())
				.map(entry => entry.name)
				// VOverflowBtn (deprecated) imports a CSS file that no longer ships; pre-bundling
				// it would fail the whole optimizer run.
				.filter(name => name !== "VOverflowBtn")
				.map(name => `vuetify/components/${name}`)
		);
	} catch {
		// Vuetify is not resolvable (e.g. an install is in progress): fall back to discovery.
		return [];
	}
}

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
	plugins: [
		vue(),
		dropConsoleLogs(),
		vuetify({
			autoImport: true,
			// Component JS imports its own CSS and the plugin compiles that import through this
			// settings file, so only the components actually rendered reach the bundle (PF10).
			// `import "vuetify/styles"` contributes just the shared reset/base sheet; with
			// $utilities and $color-pack off it is small. scripts/check-bundle-css.mjs keeps
			// the per-component behaviour honest.
			styles: {
				configFile: path.resolve(
					searchForWorkspaceRoot(process.cwd()),
					"client/src/vuetify-settings.scss",
				),
			},
		}),
	],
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
	// Vitest loads this config too and handles vuetify through its own deps pipeline (see
	// test.server.deps.inline below); forcing the dev pre-bundle there breaks its module
	// runner with raw .css imports, so keep the include list dev-only.
	optimizeDeps: process.env.VITEST
		? undefined
		: {
				include: [
					"vuetify",
					"vuetify/components",
					"vuetify/directives",
					...vuetifyComponentEntries(),
				],
			},
	test: {
		environment: "jsdom",
		setupFiles: ["tests/setup.ts"],
		server: {
			deps: {
				inline: ["vuetify"],
			},
		},
	},
});
