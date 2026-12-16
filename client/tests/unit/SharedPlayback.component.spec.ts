import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { PlayerStatus, Role } from "ott-common/models/types";
import { RoomRequestType, type RoomNote } from "ott-common/models/messages";
import SharedPlayback from "@/components/SharedPlayback.vue";
import { mountComponent } from "./component-test-utils";

const currentSource = { service: "direct" as const, id: "test", length: 3000 };
const source = "a".repeat(64);
const mark = {
	id: 2,
	text: "",
	authorName: "Guest",
	createdAt: "2026-12-14T13:00:00Z",
	moment: { bookmark: { position: 1458, source } },
};
const cy = (id: string) => `[data-cy="moment-${id}"]`;

async function mount(notes: RoomNote[] = []) {
	const page = mountComponent(SharedPlayback, { props: { position: 1758 } });
	const { notesStore, roomStore, usersStore } = page;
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
	roomStore.grants.setRoleGrants(Role.UnregisteredUser, [
		"configure-room.set-notes",
		"playback.seek",
	]);
	roomStore.applySync({
		name: "club",
		currentSource,
		bookmarkSource: source,
		isTemporary: false,
	});
	const sync = (list: RoomNote[], maxNotes = 200) =>
		notesStore.setNotes({ action: "notes", notes: list, maxNotes, maxLength: 1000 });
	sync(notes);
	await nextTick();
	return { ...page, sync };
}

describe("shared playback", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("shows both clocks and waits for an explicit seek with the matching source", async () => {
		const { wrapper, connection } = await mount([mark]);
		expect(wrapper.text()).toContain("24:18");
		expect(wrapper.text()).toContain("29:18");
		expect(connection.sent).toEqual([]);
		await wrapper.get(cy("resume")).trigger("click");
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: { type: RoomRequestType.SeekRequest, value: 1458, bookmarkSource: source },
			},
		]);
		await wrapper.setProps({ position: 1458.3 });
		expect(wrapper.find(cy("resume")).exists()).toBe(false);
		expect(wrapper.get(cy("save")).attributes("disabled")).toBeDefined();
	});

	it("keeps read-only marks visible without write or seek controls", async () => {
		const { wrapper, roomStore } = await mount([mark]);
		roomStore.grants.setRoleGrants(Role.UnregisteredUser, []);
		await nextTick();
		expect(wrapper.text()).toContain("24:18");
		expect(wrapper.find("button").exists()).toBe(false);
	});

	it("cannot restore another film or inherit the capability on legacy or temporary rooms", async () => {
		const { wrapper, roomStore } = await mount([mark]);
		roomStore.applySync({
			bookmarkSource: "b",
			currentSource: { ...currentSource, id: "b" },
		});
		await nextTick();
		expect(wrapper.find(cy("resume")).exists()).toBe(false);
		await roomStore.sync({ action: "sync", currentSource });
		expect(wrapper.find("section").exists()).toBe(false);
		roomStore.applySync({ bookmarkSource: source, isTemporary: true });
		await nextTick();
		expect(wrapper.find("section").exists()).toBe(false);
	});

	it("asks the server for its position once and respects the room's note limit", async () => {
		const { wrapper, connection, sync } = await mount();
		await wrapper.get(cy("save")).trigger("click");
		await wrapper.get(cy("save")).trigger("click");
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.AddNoteRequest,
					text: "",
					moment: { source },
					submissionId: expect.any(String),
				},
			},
		]);
		sync([mark], 1);
		await nextTick();
		expect(wrapper.get(cy("plan")).attributes("disabled")).toBeDefined();
		expect(wrapper.get(cy("save")).attributes("disabled")).toBeDefined();
	});

	it("rejects an expired time between clock ticks and preserves the draft", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date(2030, 0, 1, 19, 29, 49));
		const { wrapper, connection } = await mount();
		await wrapper.get(cy("plan")).trigger("click");
		await wrapper.get(cy("time")).setValue("2030-01-01T19:30");
		await wrapper.get(cy("text")).setValue("finale");
		expect(wrapper.get(cy("submit")).attributes("disabled")).toBeUndefined();
		vi.setSystemTime(new Date(2030, 0, 1, 19, 30, 1));
		await wrapper.get("form").trigger("submit");
		expect(connection.sent).toHaveLength(0);
		expect(wrapper.find('[role="alert"]').exists()).toBe(true);
		expect(wrapper.get(cy("submit")).attributes("disabled")).toBeDefined();
		expect((wrapper.get(cy("text")).element as HTMLInputElement).value).toBe("finale");
		await wrapper.get(cy("time")).setValue("2030-01-01T19:31");
		expect(wrapper.find('[role="alert"]').exists()).toBe(false);
		await wrapper.get("form").trigger("submit");
		expect(connection.sent).toHaveLength(1);
	});

	it("keeps the plan open until a matching new note arrives", async () => {
		const { wrapper, connection, sync } = await mount();
		await wrapper.get(cy("plan")).trigger("click");
		await wrapper.get(cy("time")).setValue("2000-01-01T10:00");
		expect(wrapper.get(cy("submit")).attributes("disabled")).toBeDefined();
		await wrapper.get(cy("time")).setValue("2099-12-24T19:30");
		await wrapper.get(cy("text")).setValue("  finale  ");
		await wrapper.get(cy("include")).setValue(true);
		await wrapper.get("form").trigger("submit");
		const startsAt = new Date(2099, 11, 24, 19, 30).getTime();
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.AddNoteRequest,
					submissionId: expect.any(String),
					text: "finale",
					moment: { source, startsAt },
				},
			},
		]);
		sync([mark]);
		await nextTick();
		expect(wrapper.find("form").exists()).toBe(true);
		sync([mark, { ...mark, id: 3, text: "finale", moment: { ...mark.moment, startsAt } }]);
		await nextTick();
		expect(wrapper.find("form").exists()).toBe(false);
		expect(wrapper.text()).toContain("finale");
	});

	it("allows scheduling in an empty room and retains drafts if no confirmation arrives", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const { wrapper, connection, roomStore } = await mount();
		roomStore.applySync({ currentSource: null, bookmarkSource: null });
		await nextTick();
		expect(wrapper.find(cy("save")).exists()).toBe(false);
		await wrapper.get(cy("plan")).trigger("click");
		await wrapper.get(cy("time")).setValue("2099-12-24T19:30");
		await wrapper.get(cy("text")).setValue("finale");
		await wrapper.get("form").trigger("submit");
		expect(connection.sent).toEqual([
			{
				action: "req",
				request: {
					type: RoomRequestType.AddNoteRequest,
					submissionId: expect.any(String),
					text: "finale",
					moment: { startsAt: new Date(2099, 11, 24, 19, 30).getTime() },
				},
			},
		]);
		await vi.advanceTimersByTimeAsync(8100);
		expect((wrapper.get(cy("text")).element as HTMLInputElement).value).toBe("finale");
		expect(wrapper.get(cy("submit")).attributes("disabled")).toBeUndefined();
	});
});
