import type { App, Plugin } from "vue";
import "@/styles/tailwind.css";
import { displayState, useDisplay } from "@/composables/use-display";
import * as uiComponents from "@/components/ui";

declare module "vue" {
	interface ComponentCustomProperties {
		$display: typeof displayState;
	}
}

export const OttUiPlugin: Plugin = {
	install(app: App) {
		// Initialize resize listener once and expose $display on template instances.
		useDisplay();
		app.config.globalProperties.$display = displayState;

		for (const [name, component] of Object.entries(uiComponents)) {
			if (name.startsWith("Ui")) {
				app.component(name, component as any);
			}
		}
	},
};

export default OttUiPlugin;
