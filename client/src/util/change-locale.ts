import { loadLanguageAsync, selectedLanguage } from "@/i18n";
import { useSettingsStore } from "@/store";

/**
 * Switch the active i18n language pack and only then persist the locale setting. Both the
 * navbar selector and the room command palette use this path so the UI changes immediately.
 */
export async function changeLocale(language: string): Promise<string> {
	const active = await loadLanguageAsync(language);
	if (selectedLanguage.value === active) {
		useSettingsStore().update({ locale: active });
	}
	return active;
}
