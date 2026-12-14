import { createSharedComposable, useEventListener, useIntervalFn } from "@vueuse/core";
import { ref } from "vue";

/** Calendar hints need wall time, never a frame subscription or the room playback clock. */
export const useScreeningClock = createSharedComposable(() => {
	const now = ref(Date.now());
	const update = () => {
		now.value = Date.now();
	};
	const { pause, resume } = useIntervalFn(update, 30_000, { immediate: !document.hidden });
	useEventListener(document, "visibilitychange", () => {
		if (document.hidden) {
			pause();
		} else {
			update();
			resume();
		}
	});
	return now;
});
