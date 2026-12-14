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
					<v-icon :icon="mdiBookmark" size="19" />
					<strong>{{
						$t("room-notes.saved", { time: stamp(bookmark.position) })
					}}</strong>
					<span v-if="diverged">{{
						$t("room-notes.current", { time: stamp(position) })
					}}</span>
				</div>
				<div v-if="upcoming?.moment?.startsAt" class="moment-row">
					<v-icon :icon="mdiCalendarClock" size="19" />
					<strong>{{
						$t("room-notes.next", {
							time: screeningTime(upcoming.moment.startsAt, locale),
						})
					}}</strong>
					<span v-if="upcoming.text" class="screening-note">{{ upcoming.text }}</span>
				</div>
				<span v-if="!bookmark && !upcoming">{{
					$t(canSave ? "room-notes.shared-hint" : "room-notes.plan-hint")
				}}</span>
			</div>
			<div class="moment-actions">
				<v-btn
					v-if="canResume"
					variant="tonal"
					color="primary"
					data-cy="moment-resume"
					@click="resume"
				>
					{{ $t("room-notes.return") }}
				</v-btn>
				<v-btn
					v-if="canSave"
					variant="text"
					:prepend-icon="mdiBookmarkPlusOutline"
					data-cy="moment-save"
					:disabled="full || atBookmark || !!pending"
					@click="save"
				>
					{{ $t("room-notes.mark") }}
				</v-btn>
				<v-btn
					v-if="canWrite"
					variant="text"
					:prepend-icon="mdiCalendarPlus"
					data-cy="moment-plan"
					:aria-expanded="planning"
					:disabled="full || !!pending"
					@click="planning = !planning"
				>
					{{ $t("room-notes.plan") }}
				</v-btn>
			</div>
		</div>
		<p v-if="full && canWrite" class="moment-hint">{{ $t("room-notes.full") }}</p>
		<p v-if="pending || timedOut" class="moment-hint" role="status">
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
					:maxlength="store.state.notes.maxLength"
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
			<v-btn
				type="submit"
				color="primary"
				variant="flat"
				:disabled="!start || !!pending"
				data-cy="moment-submit"
				>{{ $t("room-notes.confirm") }}</v-btn
			>
			<p v-if="localTime && !start" class="moment-hint" role="alert">
				{{ $t("room-notes.future") }}
			</p>
		</form>
	</section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useNow } from "@vueuse/core";
import { mdiBookmark, mdiBookmarkPlusOutline, mdiCalendarClock, mdiCalendarPlus } from "@mdi/js";
import type { RoomMomentRequest } from "ott-common/models/messages";
import { useStore } from "@/store";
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

const props = defineProps<{ position: number }>();
const store = useStore();
const api = useRoomApi(useConnection());
const { locale } = useI18n();
const granted = useGrants();
const room = computed(() => store.state.room);
const notes = computed(() => store.state.notes.notes);
const now = useNow({ interval: 30_000 });
const upcoming = computed(() => nextScreening(notes.value, now.value.getTime()));
const bookmark = computed(() => latestBookmark(notes.value, room.value.bookmarkSource));
const canWrite = computed(() => granted("configure-room.set-notes"));
const canSave = computed(
	() =>
		canWrite.value &&
		!!room.value.bookmarkSource &&
		canBookmark(room.value.currentSource, props.position),
);
const full = computed(() => notes.value.length >= store.state.notes.maxNotes);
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
const start = computed(() => parseScreeningTime(localTime.value, now.value.getTime()));

const pending = ref<{ lastId: number; text: string; moment: RoomMomentRequest }>();
const timedOut = ref(false);
let timeout: ReturnType<typeof setTimeout> | undefined;

function send(text: string, moment: RoomMomentRequest) {
	if (pending.value) {
		return;
	}
	timedOut.value = false;
	pending.value = { lastId: notes.value.at(-1)?.id ?? 0, text, moment };
	timeout = setTimeout(() => {
		pending.value = undefined;
		timedOut.value = true;
	}, 8000);
	api.addNote(text, moment);
}

// The notes broadcast is the acknowledgement. Unrelated edits must not clear a draft.
watch(notes, list => {
	const sent = pending.value;
	if (
		!sent ||
		!list.some(
			note =>
				note.id > sent.lastId &&
				note.text === sent.text &&
				note.moment?.startsAt === sent.moment.startsAt &&
				note.moment?.bookmark?.source === sent.moment.source,
		)
	) {
		return;
	}
	clearTimeout(timeout);
	pending.value = undefined;
	if (sent.moment.startsAt) {
		reset();
	}
});
onBeforeUnmount(() => clearTimeout(timeout));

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
	clearTimeout(timeout);
	pending.value = undefined;
	timedOut.value = false;
	planning.value = false;
	localTime.value = "";
	draft.value = "";
	includePosition.value = false;
}

function schedule() {
	const startsAt = parseScreeningTime(localTime.value, Date.now());
	if (!canWrite.value || !startsAt || full.value) {
		return;
	}
	const source = includePosition.value && canSave.value && room.value.bookmarkSource;
	send(draft.value.trim(), { startsAt, ...(source && { source }) });
}

watch(() => room.value.name, reset);
watch(
	() => room.value.bookmarkSource,
	() => {
		includePosition.value = false;
		if (pending.value?.moment.source) {
			clearTimeout(timeout);
			pending.value = undefined;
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
	.v-icon {
		color: var(--primary);
	}
	strong {
		color: var(--foreground);
		font-weight: 600;
	}
}

.screening-note {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.moment-actions {
	gap: 2px;
	.v-btn {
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
	.v-btn {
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
