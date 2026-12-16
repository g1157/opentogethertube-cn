import { type InjectionKey, onScopeDispose, ref, shallowRef, watch } from "vue";
import type { RoomMomentRequest, ServerMessageNotes } from "ott-common/models/messages";
import { useConnection } from "@/plugins/connection";
import { useRoomStore, useNotesStore } from "@/store";
import { useRoomApi } from "@/util/roomapi";

interface Submission {
	id: string;
	lastId: number;
	text: string;
	moment?: RoomMomentRequest;
}

/** Only a confirmed append may clear the editor. A timeout is not permission to resend. */
export function useNoteSubmission(confirmed: (sent: Submission) => void) {
	const notesStore = useNotesStore();
	const api = useRoomApi(useConnection());
	const pending = shallowRef<Submission>();
	const unconfirmed = ref(false);
	let timeout: ReturnType<typeof setTimeout> | undefined;
	let unsubscribe: (() => void) | undefined;

	function cancel() {
		clearTimeout(timeout);
		unsubscribe?.();
		unsubscribe = undefined;
		pending.value = undefined;
		unconfirmed.value = false;
	}

	function failed() {
		cancel();
		unconfirmed.value = true;
	}

	function send(text: string, moment?: RoomMomentRequest) {
		if (pending.value) {
			return;
		}
		const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), value =>
			value.toString(16).padStart(8, "0"),
		).join("");
		unconfirmed.value = false;
		pending.value = { id, lastId: notesStore.notes.at(-1)?.id ?? 0, text, moment };
		unsubscribe = notesStore.$onAction(({ name, args }) => {
			if (name === "setNotes") {
				checkConfirmation(args[0]);
			}
		});
		timeout = setTimeout(failed, 8000);
		try {
			api.addNote(text, moment, id);
		} catch {
			// The socket can close between enabling the submit button and clicking it.
			failed();
		}
	}

	// Observe every broadcast, even if another edit arrives before Vue's next render.
	function checkConfirmation({ submissionId, notes }: ServerMessageNotes) {
		const sent = pending.value;
		if (!sent) {
			return;
		}
		// Older servers have no correlation id. Keep their previous best-effort match.
		const matches =
			submissionId === undefined
				? notes.some(
						note =>
							note.id > sent.lastId &&
							note.text === sent.text &&
							note.moment?.startsAt === sent.moment?.startsAt &&
							note.moment?.bookmark?.source === sent.moment?.source,
					)
				: submissionId === sent.id;
		if (matches) {
			cancel();
			confirmed(sent);
		}
	}
	onScopeDispose(cancel);
	return { pending, unconfirmed, send, cancel };
}

/** The sidebar and the narrow-screen tab can unmount while a draft is being sent. */
export function useNoteComposer() {
	const roomStore = useRoomStore();
	const draft = ref("");
	const submission = useNoteSubmission(sent => {
		if (draft.value.trim() === sent.text) {
			draft.value = "";
		}
	});
	watch(
		() => roomStore.name,
		() => {
			submission.cancel();
			draft.value = "";
		},
	);
	return { draft, ...submission };
}

export const NoteComposerKey: InjectionKey<ReturnType<typeof useNoteComposer>> =
	Symbol("note-composer");
