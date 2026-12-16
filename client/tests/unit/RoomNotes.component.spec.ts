import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { PlayerStatus, Role } from "ott-common/models/types";
import { RoomRequestType, type RoomNote } from "ott-common/models/messages";
import { MAX_NOTE_LENGTH, MAX_NOTES_PER_ROOM } from "ott-common/constants";
import RoomNotes from "@/components/RoomNotes.vue";
import { mountComponent } from "./component-test-utils";

function note(id: number, text: string): RoomNote {
	return {
		id,
		authorName: "Alice",
		text,
		createdAt: "2026-09-13T12:00:00.000Z",
	};
}

function setNotes(
	notesStore: {
		setNotes: (message: {
			action: "notes";
			notes: ReturnType<typeof note>[];
			maxNotes: number;
			maxLength: number;
		}) => void;
	},
	notes: ReturnType<typeof note>[],
	maxNotes = MAX_NOTES_PER_ROOM,
	maxLength = MAX_NOTE_LENGTH,
) {
	notesStore.setNotes({ action: "notes", notes, maxNotes, maxLength });
}

describe("RoomNotes component", () => {
	afterEach(() => vi.useRealTimers());

	it("shows the empty state and appends a trimmed note", async () => {
		const { wrapper, notesStore, connection } = mountComponent(RoomNotes);
		setNotes(notesStore, []);
		await wrapper.vm.$nextTick();

		expect(wrapper.find('[data-cy="notes-empty"]').exists()).toBe(true);

		await wrapper.get('[data-cy="note-input"] textarea').setValue("  今晚看什么  ");
		await wrapper.get('[data-cy="note-add"]').trigger("click");

		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.AddNoteRequest,
					text: "今晚看什么",
					submissionId: expect.stringMatching("^[a-f0-9]{32}$"),
				},
			},
		]);
		const draft = wrapper.get('[data-cy="note-input"] textarea').element as HTMLTextAreaElement;
		expect(draft.value.trim()).toBe("今晚看什么");
		setNotes(notesStore, [note(1, "今晚看什么")]); // legacy server
		await nextTick();
		expect(draft.value).toBe("");
	});

	it("does not confuse another viewer's identical note or a join snapshot with our acknowledgement", async () => {
		const { wrapper, notesStore, connection } = mountComponent(RoomNotes);
		setNotes(notesStore, []);
		const input = wrapper.get('[data-cy="note-input"] textarea');
		const button = wrapper.get('[data-cy="note-add"]');
		await input.setValue("Friday");
		await button.trigger("click");
		await button.trigger("click");
		expect(connection.sent).toHaveLength(1);
		const sent = connection.sent[0] as { request: { submissionId: string } };
		const ack = (submissionId: string | null) =>
			notesStore.setNotes({
				action: "notes",
				submissionId,
				notes: [note(1, "Friday")],
				maxNotes: 200,
				maxLength: 1000,
			});
		ack(null);
		ack("f".repeat(32));
		await nextTick();
		expect((input.element as HTMLTextAreaElement).value).toBe("Friday");
		expect(button.attributes("disabled")).toBeDefined();
		await input.setValue("Saturday");
		ack(sent.request.submissionId);
		await nextTick();
		expect((input.element as HTMLTextAreaElement).value).toBe("Saturday");
		expect(button.attributes("disabled")).toBeUndefined();
	});

	it("keeps the draft on socket failure or timeout, never retries automatically, and resets on room change", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const { wrapper, notesStore, roomStore, connection } = mountComponent(RoomNotes);
		setNotes(notesStore, []);
		const input = wrapper.get('[data-cy="note-input"] textarea');
		const button = wrapper.get('[data-cy="note-add"]');
		await input.setValue("Friday");
		vi.spyOn(connection, "send").mockImplementationOnce(() => {
			throw new Error("closed");
		});
		await button.trigger("click");
		expect(wrapper.text()).toContain("尚未收到确认");
		await button.trigger("click");
		await vi.advanceTimersByTimeAsync(8100);
		expect(connection.sent).toHaveLength(1);
		expect(wrapper.text()).toContain("尚未收到确认");
		expect((input.element as HTMLTextAreaElement).value).toBe("Friday");
		roomStore.applySync({ name: "another" });
		await nextTick();
		expect((input.element as HTMLTextAreaElement).value).toBe("");
		expect(wrapper.find(".notes-status").exists()).toBe(false);
	});

	it("renders note text as plain text and deletes a note", async () => {
		const { wrapper, notesStore, connection } = mountComponent(RoomNotes);
		setNotes(notesStore, [note(1, "<b>hello</b>")]);
		await wrapper.vm.$nextTick();

		expect(wrapper.get('[data-cy="note-1"]').text()).toContain("<b>hello</b>");
		// A note is the project's first free-text surface; it must never render as markup.
		expect(wrapper.find('[data-cy="note-1"] b').exists()).toBe(false);

		await wrapper.get('[data-cy="note-delete-1"]').trigger("click");
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.DeleteNoteRequest, noteId: 1 },
			},
		]);
	});

	it("keeps a different episode readable and only infers labels for the matching fingerprint", async () => {
		const { wrapper, notesStore, roomStore, connection } = mountComponent(RoomNotes);
		roomStore.applySync({
			currentSource: {
				service: "direct",
				id: "https://media.example/08.mp4?token=secret",
				title: "08",
				length: 500,
			},
			bookmarkSource: "active",
		});
		setNotes(notesStore, [
			{
				...note(1, ""),
				moment: {
					bookmark: {
						source: "old",
						position: 9,
						media: { title: "长夜", season: "2", episode: "7" },
					},
				},
			},
			{ ...note(2, ""), moment: { bookmark: { source: "active", position: 39 } } },
			{ ...note(3, ""), moment: { bookmark: { source: "unknown", position: 5 } } },
		]);
		await nextTick();
		const old = wrapper.get('[data-cy="note-1"]');
		expect(old.text()).toContain("第 2 季 · 第 7 集 · 长夜");
		expect(old.text()).toContain("00:09");
		expect(old.text()).toContain("切回该片源");
		expect(wrapper.get('[data-cy="note-2"] .note-media').text()).toBe("第 8 集");
		expect(wrapper.get('[data-cy="note-3"]').text()).toContain("未记录片名");
		expect(wrapper.text()).not.toContain("secret");
		await old.get(".note-progress").trigger("click");
		expect(connection.sent).toEqual([]);
	});

	it("pins the next plan and only seeks valid bookmarks for the active film", async () => {
		const { wrapper, notesStore, roomStore, usersStore, connection } =
			mountComponent(RoomNotes);
		roomStore.applySync({
			currentSource: { service: "direct", id: "one", length: 500 },
			bookmarkSource: "first",
		});
		setNotes(notesStore, [
			{ ...note(1, "elsewhere"), moment: { bookmark: { source: "other", position: 5 } } },
			{
				...note(2, "soon"),
				moment: {
					startsAt: Date.now() + 3600_000,
					bookmark: { source: "first", position: 31 },
				},
			},
			{ ...note(3, "end"), moment: { bookmark: { source: "first", position: 500 } } },
		]);
		await wrapper.vm.$nextTick();
		expect(wrapper.findAll("li")[0].text()).toContain("soon");
		expect(wrapper.find('[data-cy="note-bookmark-1"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="note-bookmark-3"]').exists()).toBe(false);
		await wrapper.get('[data-cy="note-bookmark-2"]').trigger("click");
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.SeekRequest,
					value: 31,
					bookmarkSource: "first",
				},
			},
		]);
		usersStore.setYou({ action: "you", info: { id: "guest" } });
		usersStore.initUsers([
			{
				id: "guest",
				name: "Guest",
				isLoggedIn: false,
				role: Role.UnregisteredUser,
				status: PlayerStatus.ready,
			},
		]);
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await wrapper.vm.$nextTick();
		expect(wrapper.find('[data-cy="note-bookmark-2"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="note-delete-1"]').exists()).toBe(false);
		expect(wrapper.find('[data-cy="note-add"]').exists()).toBe(false);
		usersStore.initUsers([]);
	});

	it("refuses to add another note once the room is full", async () => {
		const { wrapper, notesStore } = mountComponent(RoomNotes);
		setNotes(notesStore, [note(1, "first"), note(2, "second")], 2);
		await wrapper.vm.$nextTick();

		await wrapper.get('[data-cy="note-input"] textarea').setValue("more");
		const button = wrapper.get('[data-cy="note-add"]').element as HTMLButtonElement;

		expect(button.disabled).toBe(true);
		expect(wrapper.text()).toContain("便签数量已达上限");
	});
});
