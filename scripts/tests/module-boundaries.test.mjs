import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { posix as path } from "node:path";
import { it } from "node:test";
import ts from "typescript";

const root = new URL("../../", import.meta.url);
const { parse } = createRequire(new URL("client/package.json", root))("vue/compiler-sfc");
const ignored = new Set([
	"tests",
	"migrations",
	"node_modules",
	"ts-out",
	"dist",
	"coverage",
	"db",
]);
const sourceFile = /\.(?:ts|tsx|js|vue)$/;
const testOrDeclaration = /\.(?:spec|test|d)\.[^.]+$/;
const jsExtension = /\.js$/;

function sources(dir) {
	return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap(entry => {
		const name = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			return ignored.has(entry.name) ? [] : sources(name);
		}
		return sourceFile.test(name) && !testOrDeclaration.test(name) ? [name] : [];
	});
}

function imports(file, source) {
	if (file.endsWith(".vue")) {
		const { descriptor, errors } = parse(source, { filename: file });
		assert.deepEqual(errors, [], file);
		source = [descriptor.script, descriptor.scriptSetup].map(s => s?.content).join("\n");
	}
	const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
	const names = [];
	for (const statement of ast.statements) {
		if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) {
			continue;
		}
		if (
			!statement.moduleSpecifier ||
			statement.isTypeOnly ||
			statement.importClause?.isTypeOnly
		) {
			continue;
		}
		const clause = statement.importClause;
		const bindings = clause?.namedBindings ?? statement.exportClause;
		if (
			!clause?.name &&
			bindings?.elements?.length &&
			bindings.elements.every(e => e.isTypeOnly)
		) {
			continue;
		}
		names.push(statement.moduleSpecifier.text);
	}
	return names;
}

function resolve(file, specifier, files) {
	let base;
	if (specifier.startsWith(".")) {
		base = path.join(path.dirname(file), specifier);
	} else if (specifier.startsWith("@/")) {
		base = "client/src/" + specifier.slice(2);
	} else if (specifier === "ott-common" || specifier.startsWith("ott-common/")) {
		base = "common" + specifier.slice("ott-common".length);
	} else {
		return;
	}
	const stem = base.replace(jsExtension, "");
	return [
		base,
		stem + ".ts",
		stem + ".tsx",
		stem + ".js",
		stem + ".vue",
		stem + "/index.ts",
		stem + "/index.js",
	].find(f => files.has(f));
}

function cycles(graph) {
	const active = new Set();
	const visited = new Set();
	const found = [];
	function visit(file) {
		if (active.has(file)) {
			const stack = [...active];
			found.push([...stack.slice(stack.indexOf(file)), file].join(" -> "));
			return;
		}
		if (visited.has(file)) {
			return;
		}
		visited.add(file);
		active.add(file);
		for (const target of graph.get(file)) {
			visit(target);
		}
		active.delete(file);
	}
	for (const file of graph.keys()) {
		visit(file);
	}
	return found;
}

it("distinguishes eager Vue imports and re-exports from type and lazy dependencies", () => {
	const src =
		'<script setup lang="ts">import type { A } from "./a"; import { type B } from "./b"; import "@/effect"; const lazy = () => import("./lazy")</script>';
	assert.deepEqual(imports("test.vue", src), ["@/effect"]);
	assert.deepEqual(imports("test.ts", 'export { type A } from "./a"; export * from "./b"'), [
		"./b",
	]);
	assert.deepEqual(
		cycles(
			new Map([
				["a", ["b"]],
				["b", ["a"]],
			]),
		),
		["a -> b -> a"],
	);
});

it("keeps application imports acyclic and the shared workspace independent", () => {
	const files = new Set(["client/src", "server", "common"].flatMap(sources));
	const graph = new Map();
	for (const file of files) {
		const edges = imports(file, readFileSync(new URL(file, root), "utf8"))
			.map(name => resolve(file, name, files))
			.filter(Boolean);
		for (const target of edges) {
			assert.ok(
				target.startsWith("common/") || target.split("/")[0] === file.split("/")[0],
				file + " -> " + target,
			);
		}
		graph.set(file, edges);
	}
	assert.deepEqual(cycles(graph), []);
});
