import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useEventListener } from "@vueuse/core";
import { useScreeningClock } from "./screening-clock";
import { listRecentRooms, RECENT_ROOMS_KEY } from "@/util/recent-rooms";
import { screeningTime } from "@/util/room-moments";
import { secondsToTimestamp } from "@/util/timestamp";

/** Last seen on this browser, not a live room query or a command to seek. */
export function useRecentRooms(onExternalChange?: () => void) {
	const { t, locale } = useI18n();
	const now = useScreeningClock();
	const rooms = ref(listRecentRooms());
	function refresh() {
		rooms.value = listRecentRooms();
	}
	useEventListener(window, "storage", event => {
		if (event.key === RECENT_ROOMS_KEY || event.key === null) {
			refresh();
			onExternalChange?.();
		}
	});

	function seenLabel(timestamp: number) {
		const minutes = Math.floor((now.value - timestamp) / 60_000);
		if (minutes < 1) {
			return t("landing.recent.just-now");
		}
		if (minutes < 60) {
			return t("landing.recent.minutes", { n: minutes });
		}
		const hours = Math.floor(minutes / 60);
		if (hours < 24) {
			return t("landing.recent.hours", { n: hours });
		}
		return t("landing.recent.days", { n: Math.floor(hours / 24) });
	}

	const visits = computed(() =>
		rooms.value.map(room => {
			const points: string[] = [];
			if (room.position !== undefined) {
				points.push(t("room-notes.saved", { time: secondsToTimestamp(room.position) }));
			}
			if (room.startsAt && room.startsAt > now.value) {
				points.push(
					t("room-notes.next", { time: screeningTime(room.startsAt, locale.value) }),
				);
			}
			return { room, points, seen: seenLabel(room.lastSeen) };
		}),
	);
	return { visits, refresh };
}
