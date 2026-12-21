import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/locales/en";
import zhCN from "@/locales/zh-CN";

const CLIENT_SRC = resolve(__dirname, "../../src");
const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;
const STATIC_T_CALL_RE = /(?<![\w$.])\$?t\(\s*(["'])([a-zA-Z0-9][a-zA-Z0-9_.-]*)\1\s*[,)]/g;

function flattenMessages(
	node: Record<string, unknown>,
	prefix = "",
	out: Record<string, string> = {},
): Record<string, string> {
	for (const [key, value] of Object.entries(node)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (typeof value === "string") {
			out[path] = value;
		} else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
			flattenMessages(value as Record<string, unknown>, path, out);
		}
	}
	return out;
}

function extractPlaceholders(value: string): string[] {
	const found = new Set<string>();
	for (const match of value.matchAll(PLACEHOLDER_RE)) {
		found.add(match[1]);
	}
	return [...found].sort();
}

function listSourceFiles(dir: string, files: string[] = []): string[] {
	for (const entry of readdirSync(dir)) {
		const fullPath = join(dir, entry);
		const stat = statSync(fullPath);
		if (stat.isDirectory()) {
			if (fullPath.endsWith(join("src", "locales"))) {
				continue;
			}
			listSourceFiles(fullPath, files);
		} else if (entry.endsWith(".vue") || entry.endsWith(".ts")) {
			files.push(fullPath);
		}
	}
	return files;
}

function collectStaticTranslationKeys(): Map<string, string[]> {
	const keys = new Map<string, string[]>();
	for (const file of listSourceFiles(CLIENT_SRC)) {
		const content = readFileSync(file, "utf8");
		// Strip line and block comments to avoid matching commented examples.
		const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?<!:)\/\/.*$/gm, "");
		for (const match of stripped.matchAll(STATIC_T_CALL_RE)) {
			const key = match[2];
			if (key.endsWith(".") || !key.includes(".")) {
				continue;
			}
			const list = keys.get(key) ?? [];
			list.push(file.slice(CLIENT_SRC.length + 1));
			keys.set(key, list);
		}
	}
	return keys;
}

describe("i18n message parity and key coverage", () => {
	const enFlat = flattenMessages(en as Record<string, unknown>);
	const zhFlat = flattenMessages(zhCN as Record<string, unknown>);

	it("keeps identical flattened key sets in en and zh-CN", () => {
		const missingInZh = Object.keys(enFlat)
			.filter(key => !(key in zhFlat))
			.sort();
		const missingInEn = Object.keys(zhFlat)
			.filter(key => !(key in enFlat))
			.sort();
		expect({ missingInZh, missingInEn }).toEqual({ missingInZh: [], missingInEn: [] });
	});

	it("keeps matching interpolation placeholders between en and zh-CN", () => {
		const mismatches: Array<{ key: string; en: string[]; zh: string[] }> = [];
		for (const key of Object.keys(enFlat)) {
			if (!(key in zhFlat)) {
				continue;
			}
			const enParams = extractPlaceholders(enFlat[key]);
			const zhParams = extractPlaceholders(zhFlat[key]);
			if (enParams.join(",") !== zhParams.join(",")) {
				mismatches.push({ key, en: enParams, zh: zhParams });
			}
		}
		expect(mismatches).toEqual([]);
	});

	it("defines every static t() / $t() key used in client/src in both en and zh-CN", () => {
		const usedKeys = collectStaticTranslationKeys();
		const missing: Array<{ key: string; missingIn: string[]; files: string[] }> = [];
		for (const [key, files] of [...usedKeys.entries()].sort(([a], [b]) => a.localeCompare(b))) {
			const missingIn: string[] = [];
			if (!(key in enFlat)) {
				missingIn.push("en");
			}
			if (!(key in zhFlat)) {
				missingIn.push("zh-CN");
			}
			if (missingIn.length > 0) {
				missing.push({ key, missingIn, files: [...new Set(files)] });
			}
		}
		expect(missing).toEqual([]);
	});
});
