<template>
	<div v-if="!isEdgePreview" class="room-notes">
		<div v-if="canWrite" class="notes-compose" data-player-shortcuts="off">
			<UiTextarea
				v-model="draft"
				:label="$t('room-notes.input-label')"
				:placeholder="$t('room-notes.placeholder')"
				:hint="composeHint"
				:maxlength="maxLength"
				:counter="maxLength"
				:rows="2"
				auto-grow
				variant="outlined"
				density="compact"
				persistent-hint
				:disabled="isFull"
				data-cy="note-input"
			/>
			<div class="notes-compose-actions">
				<span class="notes-count">{{
					$t("room-notes.counter", { count: notes.length, max: maxNotes })
				}}</span>
				<UiButton
					color="primary"
					:disabled="!canSubmit"
					variant="tonal"
					data-cy="note-add"
					@click="submit"
					>{{ $t("room-notes.add") }}</UiButton
				>
			</div>
			<p v-if="pending || unconfirmed" class="notes-status" role="status">
				{{ $t(pending ? "room-notes.saving" : "room-notes.unconfirmed") }}
			</p>
		</div>

		<p v-if="visibleNotes.length === 0" class="notes-empty" data-cy="notes-empty">
			{{ $t("room-notes.empty") }}
		</p>
		<ul v-else class="notes-list">
			<li
				v-for="note in orderedNotes"
				:key="note.id"
				class="note"
				:data-cy="`note-${note.id}`"
			>
				<strong v-if="note.moment?.startsAt" class="note-plan">
					{{
						$t("room-notes.screening", {
							time: screeningTime(note.moment.startsAt, locale),
						})
					}}
				</strong>
				<div v-if="note.moment?.bookmark" class="note-bookmark">
					<strong class="note-media">{{
						labelFor(note.moment.bookmark) || $t("room-notes.unknown-title")
					}}</strong>
					<div class="note-progress">
						<span>{{
							$t("room-notes.saved", {
								time: secondsToTimestamp(note.moment.bookmark.position),
							})
						}}</span>
						<UiButton
							v-if="canReturn(note)"
							variant="text"
							color="primary"
							:data-cy="`note-bookmark-${note.id}`"
							@click="returnTo(note)"
						>
							{{ $t("room-notes.return") }}
						</UiButton>
					</div>
					<span
						v-if="note.moment.bookmark.source !== roomStore.bookmarkSource"
						class="note-other"
						>{{ $t("room-notes.other") }}</span
					>
				</div>
				<p v-if="note.text" class="note-text">{{ note.text }}</p>
				<div class="note-meta">
					<span class="note-author">{{ note.authorName }}</span>
					<span class="note-time">{{ noteTime(note.createdAt) }}</span>
					<UiButton
						v-if="canWrite"
						icon
						size="44"
						variant="text"
						:aria-label="$t('room-notes.delete-label')"
						:data-cy="`note-delete-${note.id}`"
						@click="remove(note.id)"
					>
						<UiIcon :icon="mdiTrashCanOutline" size="18" />
					</UiButton>
				</div>
			</li>
		</ul>
	</div>
</template>

<script lang="ts" setup>
import { computed, inject } from "vue";
import { useI18n } from "vue-i18n";
import { mdiTrashCanOutline } from "@mdi/js";
import { useBlocksStore, useRoomStore, useNotesStore } from "@/store";
import { useConnection } from "@/plugins/connection";
import { useRoomApi } from "@/util/roomapi";
import type { RoomMoment, RoomNote } from "ott-common/models/messages";
import { mediaLabel } from "ott-common/media-label";
import { useMediaLabel } from "@/util/now-playing";
import { useScreeningClock } from "./composables/screening-clock";
import { canBookmark, nextScreening, screeningTime } from "@/util/room-moments";
import { secondsToTimestamp } from "@/util/timestamp";
import { useGrants } from "./composables/grants";
import { NoteComposerKey, useNoteComposer } from "./composables/note-submission";
import { isEdgePreview } from "@/edge-preview";

const roomStore = useRoomStore();
const notesStore = useNotesStore();
const blocksStore = useBlocksStore();
const { t, locale } = useI18n();
const granted = useGrants();
const canWrite = computed(() => granted("configure-room.set-notes"));
const roomapi = useRoomApi(useConnection());

const { draft, send, pending, unconfirmed } = inject(NoteComposerKey, useNoteComposer, true);
const notes = computed(() => notesStore.notes);
const visibleNotes = computed(() => notes.value.filter(note => !blocksStore.isBlockedNote(note)));
const now = useScreeningClock();
const orderedNotes = computed(() => {
	const next = nextScreening(visibleNotes.value, now.value);
	return next ? [next, ...visibleNotes.value.filter(note => note !== next)] : visibleNotes.value;
});
const maxNotes = computed(() => notesStore.maxNotes);
const maxLength = computed(() => notesStore.maxLength);
const isFull = computed(() => notes.value.length >= maxNotes.value);
const canSubmit = computed(
	() => canWrite.value && !pending.value && !isFull.value && draft.value.trim().length > 0,
);
const composeHint = computed(() =>
	isFull.value ? t("room-notes.full") : t("room-notes.input-hint"),
);

const formatLabel = useMediaLabel();
function labelFor(mark: NonNullable<RoomMoment["bookmark"]>) {
	const room = roomStore;
	return formatLabel(
		mark.media ??
			(mark.source === room.bookmarkSource ? mediaLabel(room.currentSource) : undefined),
	);
}

function canReturn(note: RoomNote) {
	const mark = note.moment?.bookmark;
	const room = roomStore;
	return (
		!!mark &&
		granted("playback.seek") &&
		mark.source === room.bookmarkSource &&
		canBookmark(room.currentSource, mark.position)
	);
}

function returnTo(note: RoomNote) {
	const mark = note.moment?.bookmark;
	if (mark && canReturn(note)) {
		roomapi.seek(mark.position, mark.source);
	}
}

function submit() {
	if (!canSubmit.value) {
		return;
	}
	send(draft.value.trim());
}

function remove(noteId: number) {
	roomapi.deleteNote(noteId);
}

const noteFormatter = computed(
	() =>
		new Intl.DateTimeFormat(locale.value, {
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
		}),
);
function noteTime(createdAt: string): string {
	const date = Date.parse(createdAt);
	return Number.isNaN(date) ? "" : noteFormatter.value.format(date);
}
</script>

<style lang="scss" scoped>
.room-notes {
	padding: 16px;
	@container room-tools (min-width: 0px) {
		padding: 20px 0;
	}
	min-width: 0;
}

.notes-compose-actions {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
	margin-top: 8px;
}

.notes-compose-actions .ott-btn,
.note-progress .ott-btn {
	min-height: 44px;
}

.notes-status {
	margin-top: 8px;
	color: var(--muted-foreground);
	font-size: 0.875rem;
}

.notes-count {
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.75rem;
}

.notes-empty {
	padding: 24px 0;
	color: var(--muted-foreground);
	text-align: center;
}

.notes-list {
	display: flex;
	flex-direction: column;
	margin: 8px 0 0;
	padding: 0;
	list-style: none;
}

.note {
	display: flex;
	flex-direction: column;
	gap: 6px;
	border-top: 1px solid var(--line);
	padding-block: 14px 6px;
}

.note-media {
	display: block;
	overflow-wrap: anywhere;
	font-size: 0.9375rem;
	color: var(--foreground);
}
.note-progress {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 4px;
	font-variant-numeric: tabular-nums;
	font-size: 0.875rem;
	color: var(--primary);
}
.note-other {
	font-size: 0.8125rem;
	color: var(--muted-foreground);
}
.note-text {
	margin: 0;
	white-space: pre-wrap;
	overflow-wrap: anywhere;
	line-height: 1.55;
	color: var(--foreground);
}

.note-meta {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	justify-content: flex-start;
	gap: 8px;
	color: var(--muted-foreground);
	font-family: var(--font-mono);
	font-size: 0.7rem;
	letter-spacing: 0.02em;
}

.note-author {
	max-width: 60%;

	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
}

.note-time {
	font-variant-numeric: tabular-nums;
}

.note-meta .ott-btn {
	margin-inline-start: auto;
}
</style>
