import { defineAsyncComponent } from "vue";

// Both the transport menu and the compact preferences use the same optional panel.
export const DanmakuSettingsPanel = defineAsyncComponent(
	() => import("./DanmakuSettingsPanel.vue"),
);
