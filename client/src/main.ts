/* global __COMMIT_HASH__:readonly */
import { createApp } from "vue";
import App from "./App.vue";
import vuetify from "./plugins/vuetify";
import { pinia, useSettingsStore, useToastStore, useUsersStore } from "./store";
import { router } from "./router";
import { i18n, loadLanguageAsync } from "./i18n";
import { OttRoomConnectionPlugin } from "./plugins/connection";
import { OttSfxPlugin } from "./plugins/sfx";
import { installClientUpdateCheck } from "./util/client-update";
import { installServiceWorker } from "./util/service-worker";
import { setSessionExpiredHandler } from "./common-http";
import { ToastStyle } from "./models/toast";

async function start() {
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

	// Start guest/session token acquisition in parallel with the active language pack so
	// direct room visits do not wait for app mount before requesting a token. `users/getNewToken`
	// deduplicates concurrent calls via `pendingGrant`, so App.vue's `loadIdentity()` shares
	// this in-flight request (and keeps its own retry/error banner if it fails).
	void usersStore.getNewToken().catch(() => undefined);

	// Only English is bundled with the entry chunk; the active language pack is fetched here,
	// before mounting, so the first paint is already in the visitor's language (PF4) instead
	// of English waiting for a switch. A failed download falls back to English inside
	// `loadLanguageAsync`.
	await loadLanguageAsync(settingsStore.locale);

	createApp(App)
		.use(pinia)
		.use(router)
		.use(i18n)
		.use(vuetify)
		.use(OttRoomConnectionPlugin)
		.use(OttSfxPlugin)
		.mount("#app");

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
