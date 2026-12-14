import { defineAsyncComponent } from "vue";

// Both menu entry points share a single download on the first subtitle menu open.
export const SubtitleMenuPanel = defineAsyncComponent(() => import("./SubtitleMenuPanel.vue"));
