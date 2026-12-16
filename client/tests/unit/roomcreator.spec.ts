import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestPinia, useMiscStore } from "@/store";
import { createRoomHelper } from "@/util/roomcreator";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/common-http", () => ({ API: { post } }));

type PendingEnqueue = ReturnType<typeof Promise.withResolvers<unknown>>;

describe("room creation requests", () => {
	beforeEach(() => {
		post.mockReset();
	});

	function setupStores() {
		createTestPinia();
		const miscStore = useMiscStore();
		const actions: string[] = [];
		miscStore.$onAction(({ name }) => actions.push(name));
		return { miscStore, actions };
	}

	it.each([
		["success", () => post.mockResolvedValueOnce({ data: { success: true, room: "old" } })],
		["failure", () => post.mockRejectedValueOnce(new Error("offline"))],
	])("ignores a cancelled %s after a new attempt", async (_label, queueFirstResult) => {
		const { miscStore, actions } = setupStores();
		queueFirstResult();
		post.mockResolvedValueOnce({ data: { success: true, room: "new" } });
		const first = createRoomHelper();
		miscStore.cancelledRoomCreation();
		const second = createRoomHelper();
		await expect(first).resolves.toBeUndefined();
		await expect(second).resolves.toBe("new");
		expect(actions).toEqual([
			"creatingRoom",
			"cancelledRoomCreation",
			"creatingRoom",
			"roomCreated",
		]);
		expect(miscStore.isLoadingCreateRoom).toBe(false);
	});

	it.each([
		["success", (queued: PendingEnqueue) => queued.resolve({ data: { success: true } })],
		["failure", (queued: PendingEnqueue) => queued.reject(new Error("offline"))],
	])("ignores a cancelled initial enqueue on %s", async (_label, finish) => {
		const { miscStore, actions } = setupStores();
		const queued = Promise.withResolvers<unknown>();
		post.mockResolvedValueOnce({ data: { success: true, room: "old" } }).mockImplementationOnce(
			() => queued.promise,
		);
		const first = createRoomHelper(undefined, {
			firstVideoUrl: "https://example.org/v.mp4",
		});
		await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
		miscStore.cancelledRoomCreation();
		finish(queued);
		await expect(first).resolves.toBeUndefined();
		expect(actions).toEqual(["creatingRoom", "cancelledRoomCreation"]);
	});

	it("sends a single request for a double click", async () => {
		setupStores();
		post.mockResolvedValue({ data: { success: true, room: "new" } });
		const first = createRoomHelper();
		const duplicate = createRoomHelper();
		await expect(duplicate).resolves.toBeUndefined();
		await expect(first).resolves.toBe("new");
		expect(post).toHaveBeenCalledOnce();
	});
});
