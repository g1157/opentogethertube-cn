import _ from "lodash";
import type { ServerMessageEvent } from "ott-common/models/messages.js";

/**
 * Match a client-echoed undo event against the recent events this room published.
 * Only the fields undo applies are compared; an echo that adds or alters fields
 * misses every candidate rather than slipping through, because the recorded copy
 * (not the echo) is what a matching undo applies.
 */
export function findMatchingRecentEvent(
	recentEvents: readonly ServerMessageEvent[],
	echo: ServerMessageEvent,
): ServerMessageEvent | undefined {
	const fields = (event: ServerMessageEvent) => ({
		type: event.request.type,
		additional: _.pick(event.additional, ["video", "videos", "prevPosition", "queueIdx"]),
		video: (event.request as { video?: unknown }).video,
	});
	const wanted = fields(echo);
	return recentEvents.find(candidate => _.isEqual(fields(candidate), wanted));
}
