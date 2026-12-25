import { ref } from "vue";
import palettes from "@/styles/theme-palettes.json";

export interface ThemePalette {
	dark: boolean;
	colors: Record<string, string>;
}

const themeMap = palettes as Record<string, ThemePalette>;

/** Background of the default theme (`obsidian`), also written into `index.html`. */
export const DEFAULT_THEME_COLOR = "#0b0c0f";

/** Reactive active theme name, kept in sync by `applyTheme()`. */
export const activeTheme = ref<string>("obsidian");

export function getThemePalette(theme: string): ThemePalette | undefined {
	return themeMap[theme];
}

/** Background colour of a theme, or the default when the name is not a known theme. */
export function themeBackgroundColor(theme: string): string {
	const background = themeMap[theme]?.colors?.background;
	return typeof background === "string" ? background : DEFAULT_THEME_COLOR;
}

/** Rewrites `<meta name="theme-color">` for the given theme. A no-op outside the DOM. */
export function applyThemeColor(theme: string): void {
	if (typeof document === "undefined") {
		return;
	}
	const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
	if (!meta) {
		return;
	}
	meta.content = themeBackgroundColor(theme);
}

/** Applies the active theme attribute on `<html>`, reactive state, and browser chrome colour. */
export function applyTheme(theme: string): void {
	const resolved = theme in themeMap ? theme : "obsidian";
	activeTheme.value = resolved;
	if (typeof document !== "undefined") {
		document.documentElement.dataset.theme = resolved;
	}
	applyThemeColor(resolved);
}
