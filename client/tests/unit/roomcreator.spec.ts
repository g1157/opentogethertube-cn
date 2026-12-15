import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildNewStore } from "@/store";
import { createRoomHelper } from "@/util/roomcreator";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/common-http", () => ({ API: { post } }));

type PendingEnqueue = ReturnType<typeof Promise.withResolvers<unknown>>;

describe("room creation requests", () => {
	beforeEach(() => {
		post.mockReset();
	});

	it.each([
		["success", () => post.mockResolvedValueOnce({ data: { success: true, room: "old" } })],
		["failure", () => post.mockRejectedValueOnce(new Error("offline"))],
	])("ignores a cancelled %s after a new attempt", async (_label, queueFirstResult) => {
		const store = buildNewStore();
		const mutations: string[] = [];
		store.subscribe(mutation => mutations.push(mutation.type));
		queueFirstResult();
		post.mockResolvedValueOnce({ data: { success: true, room: "new" } });
		const first = createRoomHelper(store);
		store.commit("misc/CANCELLED_ROOM_CREATION");
		const second = createRoomHelper(store);
		await expect(first).resolves.toBeUndefined();
		await expect(second).resolves.toBe("new");
		expect(mutations).toEqual([
			"misc/CREATING_ROOM",
			"misc/CANCELLED_ROOM_CREATION",
			"misc/CREATING_ROOM",
			"misc/ROOM_CREATED",
		]);
		expect(store.state.misc.isLoadingCreateRoom).toBe(false);
	});

	it.each([
		["success", (queued: PendingEnqueue) => queued.resolve({ data: { success: true } })],
		["failure", (queued: PendingEnqueue) => queued.reject(new Error("offline"))],
	])("ignores a cancelled initial enqueue on %s", async (_label, finish) => {
		const store = buildNewStore();
		const mutations: string[] = [];
		store.subscribe(mutation => mutations.push(mutation.type));
		const queued = Promise.withResolvers<unknown>();
		post.mockResolvedValueOnce({ data: { success: true, room: "old" } }).mockImplementationOnce(
			() => queued.promise,
		);
		const first = createRoomHelper(store, undefined, {
			firstVideoUrl: "https://example.org/v.mp4",
		});
		await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
		store.commit("misc/CANCELLED_ROOM_CREATION");
		finish(queued);
		await expect(first).resolves.toBeUndefined();
		expect(mutations).toEqual(["misc/CREATING_ROOM", "misc/CANCELLED_ROOM_CREATION"]);
	});

	it("sends a single request for a double click", async () => {
		const store = buildNewStore();
		post.mockResolvedValue({ data: { success: true, room: "new" } });
		const first = createRoomHelper(store);
		const duplicate = createRoomHelper(store);
		await expect(duplicate).resolves.toBeUndefined();
		await expect(first).resolves.toBe("new");
		expect(post).toHaveBeenCalledOnce();
	});
});
