import type { Category } from "sponsorblock-api";

export const ANNOUNCEMENT_CHANNEL = "announcement";
export const ROOM_NAME_REGEX = /^[\p{L}\p{N}_-]+$/u;
export const USERNAME_LENGTH_MAX = 48;
export const TEMPORARY_PLAYBACK_SPEED = 2;
export const TEMPORARY_PLAYBACK_SPEED_LEASE_MS = 5000;
export const TEMPORARY_PLAYBACK_SPEED_RENEW_MS = 1000;
export const BUFFER_GATE_MAX_WAIT_MS = 15000;
export const BUFFER_GATE_START_GRACE_MS = 2000;
export const BUFFER_GATE_COOLDOWN_MS = 30000;

/**
 * How long a room waits for its foreground viewers to render the first frame and build a
 * small buffer runway before starting the new source. A room never waits indefinitely.
 */
export const PLAYBACK_READY_WAIT_MS = 8000;
/** When nobody is ready, show an explicit start button before this hard fallback fires. */
export const PLAYBACK_HARD_FALLBACK_MS = 20000;
/** A scheduled start gives clients a moment to apply the play command at the same time. */
export const PLAYBACK_START_LEAD_MS = 1000;
/**
 * How often a playing room writes its Redis snapshot. Nothing dirties a storable field while
 * a room merely plays, so without a scheduled checkpoint a crash restores the position from
 * the last pause or seek instead. 30 s bounds what an OOM kill can lose without turning the
 * whole storable state into a 1 Hz write.
 */
export const POSITION_CHECKPOINT_MS = 30000;
/**
 * Buffer runway required before a native player counts as ready. Segmented sources need a
 * little more because the next segment fetch is not instantaneous.
 */
export const PLAYBACK_READY_BUFFER_DIRECT_SECONDS = 3;
export const PLAYBACK_READY_BUFFER_STREAM_SECONDS = 6;
/** A late joiner gets this long to settle before normal hard-seek rules apply. */
export const PLAYBACK_INITIAL_SYNC_COOLDOWN_MS = 8000;
/** During the initial cooldown only a drift this large may force a seek. */
export const PLAYBACK_INITIAL_MAX_DRIFT_SECONDS = 10;
/** Do not hard-seek while a native player has less than this much buffer ahead. */
export const PLAYBACK_MIN_SEEK_BUFFER_SECONDS = 1.5;
/**
 * Upper bounds of the |drift| buckets the sync engine measures seconds in. One maximum cannot
 * tell "20 ms off all session" from "280 ms off all session"; the last bucket is open-ended.
 * Shared with the server so its metric labels and the client's indices cannot drift apart.
 */
export const PLAYBACK_DRIFT_BUCKET_SECONDS: readonly number[] = [
	0.04,
	0.08,
	0.15,
	0.3,
	1,
	Number.POSITIVE_INFINITY,
];

export function playbackReadyBufferSeconds(
	service: string | undefined,
	position = 0,
	duration?: number | null,
	endAt?: number,
): number {
	let required =
		service === "hls" || service === "dash"
			? PLAYBACK_READY_BUFFER_STREAM_SECONDS
			: PLAYBACK_READY_BUFFER_DIRECT_SECONDS;
	for (const end of [duration, endAt]) {
		if (typeof end === "number" && Number.isFinite(end) && end > 0) {
			const remaining = Math.max(0, end - position);
			required = Math.min(required, Math.round(remaining * 1000) / 1000);
		}
	}
	return required;
}
export const ALL_VIDEO_SERVICES = [
	"youtube",
	"vimeo",
	"direct",
	"hls",
	"dash",
	"tubi",
	"reddit",
	"googledrive",
	"peertube",
	"pluto",
	"invidious",
	"odysee",
	"bilibili",
] as const;
/** Notes are append-only; the per-room cap is the only growth gate. */
export const MAX_NOTES_PER_ROOM = 200;
export const MAX_NOTE_LENGTH = 1000;
/** Chat is a line at a time; the client input already caps at this length. */
export const MAX_CHAT_MESSAGE_LENGTH = 300;
/** Hard upper bound for the in-memory chat history replayed to joining viewers. */
export const MAX_CHAT_HISTORY = 200;
/** Longest room-list search query accepted by the API, after trimming. */
export const MAX_ROOM_LIST_QUERY_LENGTH = 64;
/** A room queue is a session playlist, not a library. This is the default room cap. */
export const DEFAULT_MAX_QUEUE_ITEMS = 200;
/** Hard upper bound accepted by configuration and request validation. */
export const HARD_MAX_QUEUE_ITEMS = 1000;
/** Kept as an alias for callers that assume the default cap (including the edge preview). */
export const MAX_QUEUE_ITEMS = DEFAULT_MAX_QUEUE_ITEMS;
/** REST and WebSocket queue adds share one per-request batch bound. */
export const MAX_QUEUE_ADD_BATCH = 50;
/** Default cap on non-empty lines accepted by one multi-line import. */
export const DEFAULT_MAX_QUEUE_IMPORT_LINES = 200;
/** Hard upper bound for the import line configuration. */
export const HARD_MAX_QUEUE_IMPORT_LINES = 1000;
/** Multi-line adds are a convenience for a series; they must not become a probe fan-out. */
export const MAX_PREVIEW_LINES = 50;
/**
 * Every adapter that calls an upstream during an add preview must carry this. Without it a
 * request on a flaky route hangs until the browser gives up, which reads as "adding a link
 * froze"; the value matches what Invidious already used.
 */
export const ADD_PREVIEW_HTTP_TIMEOUT_MS = 15000;
/** Direct links are URLs; every service id fits comfortably below this. */
export const MAX_VIDEO_ID_LENGTH = 2048;
/** Upper bound for a room-clock seek; longer sources can still seek within this. */
export const MAX_SEEK_SECONDS = 24 * 60 * 60;
/** Uploaded subtitle files are small text assets; cap them before parsing or storing. */
export const MAX_SUBTITLE_UPLOAD_BYTES = 2 * 1024 * 1024;
/**
 * Metadata a browser learned from a source only it can reach (a LAN Emby server, a
 * short-lived signed URL). It is display and planning data, never a reason to fetch the
 * source from the server, so it is bounded here and validated again in the room.
 */
export const MAX_CLIENT_METADATA_TITLE_LENGTH = 200;
export const MAX_CLIENT_METADATA_DESCRIPTION_LENGTH = 2000;
export const MAX_CLIENT_METADATA_THUMBNAIL_LENGTH = 2048;
export const MAX_CLIENT_METADATA_LENGTH_SECONDS = 7 * 24 * 60 * 60;

export const ALL_SKIP_CATEGORIES: Category[] = [
	"sponsor",
	"intro",
	"outro",
	"interaction",
	"selfpromo",
	"music_offtopic",
	"preview",
] as const;
