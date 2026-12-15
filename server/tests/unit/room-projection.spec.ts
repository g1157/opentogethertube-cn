import { describe, expect, it } from "vitest";
import { Grants } from "ott-common/permissions.js";
import { Visibility } from "ott-common/models/types.js";
import { Room } from "../../room.js";
import { computeBookmarkFingerprint, storableProps, syncableProps } from "../../room-projection.js";

describe("room projection boundaries", () => {
	it("never includes passwordHash in syncable or storable projection lists", () => {
		expect(syncableProps).not.toContain("passwordHash");
		expect(storableProps).not.toContain("passwordHash");
	});

	it("strips owner credentials and passwordHash from serialized Redis snapshots", () => {
		const room = new Room({
			name: "proj-test",
			isTemporary: false,
			visibility: Visibility.Private,
			owner: {
				id: 42,
				username: "host",
				password: "argon2-secret-hash",
				salt: "secret-salt",
			} as never,
			grants: new Grants(),
		});
		room.setPasswordHash("$argon2id$secret-room-password-hash");
		try {
			const raw = room.serializeState();
			expect(raw).not.toContain("argon2-secret-hash");
			expect(raw).not.toContain("secret-salt");
			expect(raw).not.toContain("secret-room-password-hash");
			const parsed = JSON.parse(raw);
			expect(parsed.owner).toEqual({ id: 42 });
			expect(parsed.hasPassword).toBe(true);
			expect(parsed.passwordHash).toBeUndefined();

			const syncable = room.syncableState();
			expect(syncable.hasPassword).toBe(true);
			expect("passwordHash" in syncable).toBe(false);
			expect("owner" in syncable).toBe(false);
		} finally {
			room.cancelPendingPersistence();
		}
	});

	it("computes stable bookmark fingerprints only for non-live permanent rooms", () => {
		const item = {
			service: "direct" as const,
			id: "https://example.test/ep1.mp4",
			startAt: 10,
		};
		const same = {
			service: "direct" as const,
			id: "https://example.test/ep1.mp4",
			startAt: 95,
		};
		const live = {
			service: "hls" as const,
			id: "https://example.test/live.m3u8",
			isLive: true,
		};

		expect(computeBookmarkFingerprint("MyRoom", true, item)).toBeNull();
		expect(computeBookmarkFingerprint("MyRoom", false, live)).toBeNull();
		expect(computeBookmarkFingerprint("MyRoom", false, item)).toBe(
			computeBookmarkFingerprint("myroom", false, same),
		);
	});
});
