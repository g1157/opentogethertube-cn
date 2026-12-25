/* global __COMMIT_HASH__:readonly */
import { measureLatest } from "./util/performance";
import { createApp } from "vue";
import App from "./App.vue";
import OttUiPlugin from "./plugins/ui";
import { applyTheme } from "./util/theme-color";
import { pinia, useSettingsStore, useToastStore, useUsersStore } from "./store";
import { router } from "./router";
import { i18n, loadLanguageAsync } from "./i18n";
import { OttRoomConnectionPlugin } from "./plugins/connection";
import { OttSfxPlugin } from "./plugins/sfx";
import { installClientUpdateCheck } from "./util/client-update";
import { installServiceWorker } from "./util/service-worker";
import { installPwaInstallPrompt } from "./util/pwa-install";
import { setSessionExpiredHandler } from "./common-http";
import { ToastStyle } from "./models/toast";

async function start() {
	installPwaInstallPrompt();
	const settingsStore = useSettingsStore();
	const toastStore = useToastStore();
	const usersStore = useUsersStore();

	setSessionExpiredHandler(() => {
		toastStore.addToast({
			style: ToastStyle.Error,
			content: i18n.global.t("errors.session-expired"),
			duration: 6000,
		});
	});

	// The saved preference has to be in place before the first paint, otherwise a returning
	// visitor briefly sees the defaults (theme, volume, and which language to load).
	try {
		await settingsStore.load();
	} catch (e) {
		console.warn("Could not load the saved settings, using this release's defaults", e);
	}

	// Keep the completed bootstrap available even if the locale chunk loads more slowly.
	const startTime = performance.now();
	const grant = usersStore.getNewToken();
	void grant.then(
		() => measureLatest("ott:initial-grant", startTime),
		() => undefined,
	);
	// Installing the router starts only the current route's imports, in parallel with i18n.
	const app = createApp(App).provide("initialGrant", grant).use(pinia).use(router);

	// Only English is bundled with the entry chunk; the active language pack is fetched here,
	// before mounting, so the first paint is already in the visitor's language (PF4) instead
	// of English waiting for a switch. A failed download falls back to English inside
	// `loadLanguageAsync`.
	void router.isReady().then(
		() => measureLatest("ott:initial-route", startTime),
		() => undefined,
	);
	applyTheme(settingsStore.theme);
	await loadLanguageAsync(settingsStore.locale);
	measureLatest("ott:initial-locale", startTime);

	app.use(i18n).use(OttUiPlugin).use(OttRoomConnectionPlugin).use(OttSfxPlugin).mount("#app");

	if (import.meta.env.PROD) {
		installServiceWorker();
		installClientUpdateCheck({
			// biome-ignore lint/correctness/noUndeclaredVariables: Injected by Vite during the build.
			revision: __COMMIT_HASH__,
			versionUrl: `${import.meta.env.OTT_BASE_URL ?? ""}/api/status/version`,
		});
	}
}

void start();
