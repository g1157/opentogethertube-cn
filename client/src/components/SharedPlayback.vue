<template>
	<section
		v-if="visible"
		class="shared-playback"
		data-cy="shared-playback"
		:aria-label="$t('room-notes.shared')"
	>
		<div class="moment-line">
			<div class="moment-summary">
				<div v-if="bookmark" class="moment-row">
					<UiIcon :icon="mdiBookmark" size="19" />
					<span v-if="bookmarkTitle" class="screening-note">{{ bookmarkTitle }}</span>
					<strong>{{
						$t("room-notes.saved", { time: stamp(bookmark.position) })
					}}</strong>
					<span v-if="diverged">{{
						$t("room-notes.current", { time: stamp(position) })
					}}</span>
				</div>
				<div v-if="upcoming && upcomingTime" class="moment-row">
					<UiIcon :icon="mdiCalendarClock" size="19" />
					<strong>{{
						$t("room-notes.next", {
							time: upcomingTime,
						})
					}}</strong>
					<span v-if="upcoming.moment?.bookmark?.media" class="screening-note">{{
						formatLabel(upcoming.moment.bookmark.media)
					}}</span>
					<span v-if="upcoming.text" class="screening-note">{{ upcoming.text }}</span>
				</div>
				<span v-if="!bookmark && !upcoming">{{
					$t(canSave ? "room-notes.shared-hint" : "room-notes.plan-hint")
				}}</span>
			</div>
			<div class="moment-actions">
				<UiButton
					v-if="canResume"
					variant="tonal"
					color="primary"
					data-cy="moment-resume"
					@click="resume"
				>
					{{ $t("room-notes.return") }}
				</UiButton>
				<UiButton
					v-if="canSave"
					variant="text"
					:prepend-icon="mdiBookmarkPlusOutline"
					data-cy="moment-save"
					:disabled="full || atBookmark || !!pending"
					@click="save"
				>
					{{ $t("room-notes.mark") }}
				</UiButton>
				<UiButton
					v-if="canWrite"
					variant="text"
					:prepend-icon="mdiCalendarPlus"
					data-cy="moment-plan"
					:aria-expanded="planning"
					:disabled="full || !!pending"
					@click="planning = !planning"
				>
					{{ $t("room-notes.plan") }}
				</UiButton>
			</div>
		</div>
		<p v-if="full && canWrite" class="moment-hint">{{ $t("room-notes.full") }}</p>
		<p v-if="pending || unconfirmed" class="moment-hint" role="status">
			{{ $t(pending ? "room-notes.saving" : "room-notes.unconfirmed") }}
		</p>
		<form
			v-if="planning && canWrite && !full"
			class="plan"
			data-player-shortcuts="off"
			@submit.prevent="schedule"
		>
			<label
				>{{ $t("room-notes.time") }}
				<input
					v-model="localTime"
					:disabled="!!pending"
					type="datetime-local"
					required
					data-cy="moment-time"
				/>
			</label>
			<label class="plan-caption"
				>{{ $t("room-notes.message") }}
				<input
					v-model="draft"
					:disabled="!!pending"
					type="text"
					:maxlength="notesStore.maxLength"
					:placeholder="$t('room-notes.example')"
					data-cy="moment-text"
				/>
			</label>
			<label v-if="canSave" class="plan-check">
				<input
					v-model="includePosition"
					:disabled="!!pending"
					type="checkbox"
					data-cy="moment-include"
				/>
				{{ $t("room-notes.include") }}
			</label>
			<label v-if="loggedIn" class="plan-check">
				<input
					v-model="remindMe"
					:disabled="!!pending"
					type="checkbox"
					data-cy="moment-remind"
				/>
				{{ $t("room-notes.remind") }}
			</label>
			<p v-else class="moment-hint">{{ $t("room-notes.remind-login") }}</p>
			<UiButton
				type="submit"
				color="primary"
				variant="flat"
				:disabled="!start || !!pending"
				data-cy="moment-submit"
				>{{ $t("room-notes.confirm") }}</UiButton
			>
			<p v-if="localTime && !start" class="moment-hint" role="alert">
				{{ $t("room-notes.future") }}
			</p>
		</form>
	</section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { API } from "@/common-http";
import { ToastStyle } from "@/models/toast";
import { useScreeningClock } from "./composables/screening-clock";
import { mdiBookmark, mdiBookmarkPlusOutline, mdiCalendarClock, mdiCalendarPlus } from "@mdi/js";
import { useRoomStore, useToastStore, useNotesStore, useAppStore } from "@/store";
import { mediaLabel } from "ott-common/media-label";
import { useMediaLabel } from "@/util/now-playing";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import { secondsToTimestamp as stamp } from "@/util/timestamp";
import {
	canBookmark,
	latestBookmark,
	nextScreening,
	parseScreeningTime,
	screeningTime,
} from "@/util/room-moments";
import { useGrants } from "./composables/grants";
import { useNoteSubmission } from "./composables/note-submission";

const props = defineProps<{ position: number }>();
const roomStore = useRoomStore();
const toastStore = useToastStore();
const notesStore = useNotesStore();
const appStore = useAppStore();
const api = useRoomApi(useConnection());
const { t, locale } = useI18n();
const granted = useGrants();
const room = computed(() => roomStore);
const notes = computed(() => notesStore.notes);
const now = useScreeningClock();
const upcoming = computed(() => nextScreening(notes.value, now.value));
// Position updates at 4 Hz; the localized appointment time usually does not change.
const upcomingTime = computed(() => {
	const start = upcoming.value?.moment?.startsAt;
	return start ? screeningTime(start, locale.value) : "";
});
const bookmark = computed(() => latestBookmark(notes.value, room.value.bookmarkSource));
const formatLabel = useMediaLabel();
const bookmarkTitle = computed(() =>
	formatLabel(bookmark.value?.media ?? mediaLabel(room.value.currentSource)),
);
const canWrite = computed(() => granted("configure-room.set-notes"));
const canSave = computed(
	() =>
		canWrite.value &&
		!!room.value.bookmarkSource &&
		canBookmark(room.value.currentSource, props.position),
);
const full = computed(() => notes.value.length >= notesStore.maxNotes);
const visible = computed(
	() =>
		!room.value.isTemporary &&
		room.value.bookmarkSource !== undefined &&
		(bookmark.value || upcoming.value || canWrite.value),
);
const atBookmark = computed(() => bookmark.value?.position === Math.floor(props.position));
const diverged = computed(
	() => bookmark.value && Math.abs(bookmark.value.position - props.position) >= 2,
);
const canResume = computed(
	() =>
		diverged.value &&
		bookmark.value &&
		canBookmark(room.value.currentSource, bookmark.value.position) &&
		granted("playback.seek"),
);
const planning = ref(false);
const draft = ref("");
const localTime = ref("");
const includePosition = ref(false);
const remindMe = ref(true);
const loggedIn = computed(() => !!appStore.user);
const start = computed(() => parseScreeningTime(localTime.value, now.value));

const { pending, unconfirmed, send, cancel } = useNoteSubmission(sent => {
	if (sent.moment?.startsAt) {
		reset();
	}
});

function resume() {
	const mark = bookmark.value;
	if (mark && canResume.value) {
		api.seek(mark.position, mark.source);
	}
}

function save() {
	const source = room.value.bookmarkSource;
	if (!canSave.value || !source || full.value || atBookmark.value) {
		return;
	}
	send("", { source });
}

function reset() {
	cancel();
	planning.value = false;
	localTime.value = "";
	draft.value = "";
	includePosition.value = false;
	remindMe.value = true;
}

async function ensureRoomFollow() {
	try {
		await API.put(`/room/${encodeURIComponent(room.value.name)}/follow`);
	} catch {
		toastStore.addToast({
			style: ToastStyle.Error,
			content: t("room-notes.remind-failed"),
			duration: 4000,
		});
	}
}

function schedule() {
	// The shared calendar tick may still be up to 30 seconds behind the submit event.
	now.value = Date.now();
	const startsAt = start.value;
	if (!canWrite.value || !startsAt || full.value) {
		return;
	}
	const source = includePosition.value && canSave.value && room.value.bookmarkSource;
	send(draft.value.trim(), { startsAt, ...(source && { source }) });
	if (remindMe.value && loggedIn.value) {
		void ensureRoomFollow();
	}
}

watch(() => room.value.name, reset);
watch(
	() => room.value.bookmarkSource,
	() => {
		includePosition.value = false;
		if (pending.value?.moment?.source) {
			cancel();
		}
	},
);
</script>

<style scoped lang="scss">
.shared-playback {
	padding: 8px 12px;
	border-block: 1px solid var(--line);
	font-size: 0.875rem;
	color: var(--muted-foreground);
	font-variant-numeric: tabular-nums;
}

.moment-line,
.moment-row,
.moment-actions,
.plan,
.plan-check {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 6px 12px;
}

.moment-summary {
	flex: 1 1 270px;
	min-width: 0;
}

.moment-row {
	min-height: 30px;
	.ott-icon {
		color: var(--primary);
	}
	strong {
		color: var(--foreground);
		font-weight: 600;
	}
}

.screening-note {
	max-width: 100%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.moment-actions {
	gap: 2px;
	.ott-btn {
		min-height: 44px;
		padding-inline: 10px;
	}
}

.plan {
	margin-top: 10px;
	align-items: end;
	label {
		min-width: 0;
		max-width: 100%;
	}
	input:not([type="checkbox"]) {
		display: block;
		margin-top: 4px;
		padding-inline: 10px;
		width: 100%;
		height: 42px;
		border-radius: 6px;
		border: 1px solid var(--line);
		color: var(--foreground);
		background: var(--card);
		font-size: 1rem;
	}
	.plan-caption {
		flex: 1 1 230px;
	}
	.plan-check,
	.ott-btn {
		min-height: 44px;
	}
	input[type="checkbox"] {
		width: 18px;
		height: 18px;
		accent-color: var(--primary);
	}
}
.moment-hint {
	width: 100%;
	margin: 4px 0;
}
</style>
